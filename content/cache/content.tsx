export default `In 2025, I was building and maintaining the Center Centre websites where prospective students compared upcoming cohorts and enrolled. The issue was that the cohort list often appeared 5–10 seconds after the rest of the page.

The sites were statically-hosted and stateless, no internal caching or pre-baking would be feasible. I built a simple, 270-line Next.js cache service in two phases. A traditional warm proxy cut the wait to 1–2 seconds, then a rolling snapshot of cached requests from earlier loads let cached data render with no round trip. The sites stayed statically hosted, and any miss could still fall back to Airtable.

# The most important button showed up last

The course sites had recently moved from vanilla HTML, CSS, and JavaScript to React and Vite, while still statically hosted—cheap to run and easy for a small team to review.

The embedded course schedules couldn't be static. Dates, topics, and enrollment links changed constantly, so each page fetched current records from our Airtable source-of-truth in the browser.

FIGURE (Image of Cohort Selector | This selector exposed upcoming cohort dates and enrollment links as the page's main call to action.)

However, the browser couldn't request schedule data until the application code finished loading, and some pages needed to make several Airtable requests in sequence. And, Airtable’s API was not designed to be a CDN, so it would frequently give even slower responses to the elevated traffic.

FIGURE (Flowchart of Initial Solution)

FIGURE (Videos of initial loading time - home & cohort pages | Before the cache, enrollment content appeared 5–10 seconds after the page shell. Cohort-heavy pages also waited on several dependent Airtable requests.)

This delay was at odds with the websites’ core value to both the users and business. Until the Airtable data loaded, the list of available cohorts—and the enrollment buttons tied to them—were completely out-of-order.

# Phase 1: A lightweight proxy

We already had a DigitalOcean droplet that could host a small persistent service. I conveniently got a Next.js proof of concept running on it.

It accepted any requests formatted for Airtable’s API, checked a local cache for a matching response, and either returned the cached response or forwarded the request to Airtable and saved the response for next time. Background revalidation kept active entries fresh; eviction dropped requests no site used anymore.

FIGURE (Flow chart of runtime middleman cache)

After warm-up, dynamic content appeared in only 1–2 seconds. The proxy used the request URL as its cache key and never needed to know a site's schema—no set up or maintenance.

FIGURE (Videos of runtime cache loading time - home & cohort pages | Phase 1 reduced the wait to 1–2 seconds after warm-up. Data-heavy pages still shifted when the responses arrived.)

FIGURE (Pros Cons chart of initial solutions)

## An Airtable pagination edge case

Testing surfaced one exception: on the site for our longest course, two cohorts loaded quickly while a third consistently missed the cache.

Past 100 records, Airtable supplies an opaque \`offset\` token for the next request—and the token changed between runs, so second-page URLs never reliably matched earlier cache keys.

I changed the proxy to follow the pagination itself and cache one merged response under the original request. That gave up provider independence, but the sites already depended on Airtable, and reliable revalidation mattered more.

# Phase 2: How to remove the round trip?

The proxy had put out the fire, but a 1-2 second delay was still subpar compared to industry standard. Server-side rendering would insert the data before the page is shown. The API calls were finishing faster, but were still only starting after page load.

The cache held both halves of the problem: it not only knew the answers to all the websites questions, but it also knew all the questions the websites were probably going to ask.

With this information, we could create a bundle of request-response pairs as a script file at a stable URL, load that file in parallel to all application code/fonts/etc, and then check all outgoing API requests against it.

FIGURE (Flowchart of preload solution)

I serialized each site's active cache into a public JavaScript file. A snapshot hit resolved locally, no API request at all; a miss fell through to the proxy and, if needed, to Airtable directly.

FIGURE (Videos of preload solution loading time - home & cohort pages | After phase 2, cached course data rendered with the rest of the page instead of appearing seconds later.)

This worked so well, it was a bit jarring. The live data appeared instantly, at the same time as all other text on the screen. It looked like SSR but on a free static website.

FIGURE (Pros Cons chart of final solutions)

1. I didn't change the response format or how the sites parsed it, so the worst case was simply the old behavior. The only tradeoff was negligible freshness: a snapshot could lag behind Airtable for a few minutes.

# What the cache enabled

Whenever the websites logic changed, the schedule schema changed, or new websites were developed, the service only needed to proxy it once, and with no intervention the data would appear instantly in the next page load.

The handoff got tested for real: during the December 2025 Next.js vulnerability response, the droplet froze, and developers new to the service used the deployment notes to diagnose and redeploy it within a few hours without me.

The cache went on to power a number of new features that wouldn't have been feasible without it: aggregated course schedule, dynamic resource links, and data-driven forms. All seamlessly plug-and-play with our Airtable library.

FIGURE (Videos of aggregated schedules on one page | The cache later supported a unified schedule and other Airtable-backed content spanning Center Centre's courses, programs, and events.)

# What I'd repeat

Not this exact cache—the sequence. The first proxy took an hour to test and solved most of the latency. Running it exposed the remaining client-side wait, and it produced the request inventory that made the snapshot possible. Learning the existing system closely beat replacing it.
`;
