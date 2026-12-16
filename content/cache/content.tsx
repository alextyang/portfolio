export default `In 2025, Center Centre's course sites were mine to build and maintain—the pages where prospective students compare upcoming cohorts and enroll. That cohort list often appeared 5–10 seconds after the rest of the page.

I built a 270-line Next.js cache service in two phases. A warm proxy cut the wait to 1–2 seconds; a periodically generated snapshot then let cached data render with the page itself. The sites stayed statically hosted, and any miss could still fall back to Airtable.

# The problem: the enroll button showed up last

The course sites had recently moved from vanilla HTML, CSS, and JavaScript to React and Vite, still statically hosted—cheap to run and easy for a small team to review.

Course schedules couldn't be static, though. Dates, topics, and enrollment links changed constantly, so each page fetched current records from Airtable in the browser. Simple to operate—slow for the people trying to enroll.

FIGURE (Image of Cohort Selector | This selector exposed upcoming cohort dates and enrollment links—the page's main call to action.)

The browser couldn't request schedule data until the application finished loading, and some pages then made several dependent Airtable requests in sequence. The shell appeared first; the reason the page existed trailed it by 5–10 seconds.

FIGURE (Flowchart of Initial Solution)

FIGURE (Videos of initial loading time - home & cohort pages | Before the cache, enrollment content appeared 5–10 seconds after the page shell. Cohort-heavy pages also waited on several dependent Airtable requests.)

# Why I didn't move the sites to SSR

Server-side rendering would've put schedule data in the first response, but adopting it for one latency problem meant new hosting, new deployment, and new QA routines. The narrower target: keep Airtable, keep static hosting, and don't duplicate each site's schedule-query logic in a second system.

My first idea was a periodic static export. I put a pin in it: the queries varied by course, month, and cohort, and every change would have to be mirrored in the exporter. A proxy keyed by the requests the sites already made could cache the responses without ever learning a site's data model.

# Phase 1: cache requests at runtime

We already had a DigitalOcean droplet that could host a small persistent service. Within an hour, I had a Next.js proof of concept running on it.

The proxy accepted the same requests as Airtable, checked an in-memory cache, and returned a match when it had one. On a miss, it forwarded the request and stored the response for the next visitor—much faster than waiting on Airtable's reluctant servers. Background revalidation kept active entries fresh; eviction dropped requests no site used anymore.

FIGURE (Flow chart of runtime middleman cache)

After warm-up, dynamic content appeared in 1–2 seconds instead of 5–10. Except for one pagination case, the proxy used the request URL as its cache key and never needed to know a site's schema—new courses and query shapes just worked after their first miss.

FIGURE (Videos of runtime cache loading time - home & cohort pages | Phase 1 reduced the wait to 1–2 seconds after warm-up. Data-heavy pages still shifted when the responses arrived.)

FIGURE (Pros Cons chart of initial solutions)

## An Airtable pagination edge case

Testing surfaced one exception: on the site for our longest course, two cohorts loaded quickly while a third consistently missed the cache.

Past 100 records, Airtable supplies an opaque \`offset\` token for the next request—and the token changed between runs, so second-page URLs never reliably matched earlier cache keys.

I changed the proxy to follow the pagination itself and cache one merged response under the original request. That gave up provider independence, but the sites already depended on Airtable, and reliable revalidation mattered more.

# Phase 2: make cached data available before the request

The proxy removed most of the delay, but the browser still couldn't ask for data until the application loaded. Removing that last round trip brought me back to the pinned static-file idea—with a new observation: the proxy had already built an automatically maintained inventory of every response each site used.

The cache held both halves of the problem: the current request URLs and their complete responses, kept fresh by revalidation and pruned by eviction. A static snapshot no longer required rebuilding the sites' schedule logic anywhere else.

FIGURE (Flowchart of preload solution)

I periodically serialized each site's active cache into a public JavaScript file. The browser loaded it alongside the application's other assets and checked it before making any network request. A snapshot hit resolved locally, no API request at all; a miss fell through to the proxy and, if needed, to Airtable directly.

FIGURE (Videos of preload solution loading time - home & cohort pages | After phase 2, cached course data rendered with the rest of the page instead of appearing seconds later.)

It worked so well it was hard to believe: a cohort-heavy page that used to assemble itself over several seconds now appeared complete, all at once—finding active cohorts, retrieving schedules, and populating components, all against local data at the speed of the CPU.

FIGURE (Pros Cons chart of final solutions)

# Every miss still had a path to Airtable

Two cache layers sat in front of the original path:

1. The browser checked the preloaded snapshot.
2. A miss went to the runtime proxy.
3. If the proxy was down, the request fell through to Airtable.

I didn't change the response format or how the sites parsed it, so the worst case was simply the old behavior. The tradeoff was freshness: a snapshot could lag Airtable by the revalidation and file-generation intervals—fine for schedule data. A new query shape entered the proxy after one miss and appeared in the next snapshot.

# What the cache enabled

The service totaled 270 lines. Once a site routed its Airtable requests through it, new query shapes needed no cache-specific setup.

The handoff got tested for real: during the December 2025 Next.js vulnerability response, the droplet froze, and developers new to the service used the deployment notes to diagnose and redeploy it within a few hours—without me.

The cache went on to power an aggregated course schedule, dynamic resource links, and data-driven forms, used across several programs' marketing and the launch of a bundled-course product.

FIGURE (Videos of aggregated schedules on one page | The cache later supported a unified schedule and other Airtable-backed content spanning Center Centre's courses, programs, and events.)

# What I'd repeat

Not this exact cache—the sequence. The first proxy took an hour to test and solved most of the latency. Running it exposed the remaining client-side wait, and it produced the request inventory that made the snapshot possible. Learning the existing system closely beat replacing it.

## Changed comparison-table copy

### Options considered
**Caption:** Comparison of the approaches considered before building the proxy
**Columns:** Direct Airtable / Static export / Runtime proxy
- Client integration: Existing request path / Load exported data / Route requests through proxy
- Observed data wait: 5–10 sec / None / 1–2 sec after warm-up
- Freshness: Request-time / Export interval / Revalidation interval
- Miss or failure path: Airtable is the only path / Last exported data / Direct Airtable
- New query shapes: Works on next request / Exporter must change / Cached after first request

### Final approaches
**Caption:** Observed behavior of the direct, proxy, and snapshot request paths
**Columns:** Direct Airtable / Runtime proxy / Preloaded snapshot
- Client integration: Existing request path / Route requests through proxy / Load and check snapshot
- Observed data wait: 5–10 sec / 1–2 sec after warm-up / None on hit
- Freshness: Request-time / Revalidation interval / Revalidation + snapshot interval
- Miss or failure path: Airtable is the only path / Direct Airtable / Proxy, then Airtable
- New query shape: Works on next request / Cached after first request / Added after first request and next snapshot
`;
