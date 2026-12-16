export default `In 2025, I was one of the developers responsible for Center Centre's emails.

As the primary form of communication, the organization needed **15–25** unique course, event, and marketing messages per week, roughly **5 million** sends a month.



When I arrived, each took 1-2 hours of active work: drafting the content, constructing the design, and setting up the delivery. Each step using a different combination of platforms, with input/transfers done by hand.



Transferring all that content manually between platforms came with unavoidable occasional mistakes. Most small, but some critical, like an incorrect send date or a missing zoom link. 

Developers felt like they were treading water. The turnover was close to unsustainable, and it forced us to defer other priorities.

FIGURE (Heavy email calendar in Notion | A typical week of emails, each 1-2 hours of active work. Tracked manually in Notion.)



Everyone trusted this process, though. QA reviews on each step kept most mistakes from production. Each platform had a mature library of content and the organization was well-integrated into many of their features.



Talking with the team and leadership, everyone was behind emails schedulable "at the push of a button," as long as the workflow could be inspected and learned by everyone.

For those reasons, I set out to create a drop-in application that could take over the hands-on aspects of the work. By the end, it had become the most robust and most impactful piece of software I had created.

# The Scenic Route



<!-- columns -->

## Build the schedule - 45 minutes

Once a week, the developer cross-referenced program calendars against a separate rules document to decide which emails each session needed. About 45 minutes—and one missed row meant a paying cohort, or thousands of subscribers, not getting a critical message. Roughly once a month, someone caught an email missing or misclassified.

FIGURE (Course schedule sheet vs schedule documentation | Before the app, a developer manually cross-referenced the session calendar with a separate rules document to build the email schedule.| On mobile, the calendar appears above the rules document. Every session had to be checked against both.)

## Assemble content - 15-30 minutes + QA

For routine course emails, the developer copied dates, times, topics, and links from several sources of truth into a Google Doc. The copy itself rarely changed; the dates, links, and topics did. Then an accuracy checklist, then a second reviewer.

FIGURE (Image of content doc template with highlighted placeholders | Each highlighted placeholder came from a different source of truth. The transfer took about 20 minutes, followed by roughly 45 minutes of checking and review.)

## Assemble in editor - 25-45 minutes + QA

Approved copy was pasted into Stripo, the team's visual HTML-email editor. Normal pasting could turn links bright green, add margins, or corrupt the markup, so we stripped formatting and inserted the text line by line. Then another checklist, another review.

FIGURE (Image of Stripo editor | Copy moved from the approved Google Doc into Stripo one line at a time. This handoff introduced formatting problems several times a week.)

## Import & configure - 25-35 minutes + QA

Finally, the developer exported the design and re-entered its audience, timing, and sender details in ActiveCampaign or Postmark. A small mistake here could trigger an immediate send, so two more people reviewed every test.

FIGURE (Image of ActiveCampaign automations | Delivery settings were entered manually in ActiveCampaign. The interface was slow, and a wrong date or audience could have immediate consequences.)

<!-- /columns -->



A routine email: about 1 hour 45 minutes of active work, plus 1 hour 50 minutes of review. One-offs ran slightly faster. Across the mix, active production averaged 1 hour 40 minutes per email—at 15–25 emails a week, nearly a developer's entire schedule.

Every developer I talked to had the same reaction: this felt like work a machine could be doing.

FIGURE (Comparison of two instances of the same email type | The changes between two instances of the same email were small and systematic. These were effectively programmatic templates, operated by hand.)

FIGURE (Gallery of email tool)

# Turning Manual to Automagically

I went step-by-step through the process. For each stage, I identified opportunities for automation that would keep the overall process and role of the developer intact.



<!-- carousel -->

# Page 1: the schedule

I had recently migrated us to an Airtable (machine readable!) database with all the course dates, session types, topics, and links. During the migration, I had kept an eye out for information that would need to appear on emails. The missing piece was a mapping between each kind of session and the emails it required.

FIGURE (Airtable with only website fields | The existing calendar database already held most of the information needed to schedule and populate an email.)

I wrote the scheduling rules as readable configuration instead of hard-coding them. A rule could say: *for a Research course, schedule a Today's Session email at 8 a.m. on the session date.* Each session ran through the rule set to produce its complete list of emails.

FIGURE (Notion or screenshot of schedule configuration | The scheduling format kept business rules visible and editable. New courses and email types could be added without changing the app's core logic.)

Now a schedule page could enumerate emails months in advance. I made it support one-off entries, tracked progress, and an automatic sync with Notion entry and Google Doc. Coordinating with this tool, we eliminated scheduling misses during my time or my successors'.

FIGURE (Video of schedule page of app | The generated schedule made future email work visible in one place. Each entry tracked its progress and connected to the team's existing Notion and Google Docs records.)

# Page 2: the templates

I wanted to keep Stripo as the editor, so I needed a way to declare dynamic values in the HTML templates that would somehow still work in a visual email editor. 

I designed an easy plaintext variable system, that could plug straight into our existing designs' text content, HTML attributes, and CSS rules, and the Stripo editor could handle just like any other text value. 

\`{Session Date}\` would resolve straight from the calendar entry.

FIGURE (Simple Stripo template, variable documentation page | Variables turned an existing Stripo design into a reusable template without changing how the team edited or reviewed it. _The documentation gave future developers a reference for authoring and debugging variables.)

Some values—a footer, Zoom link, brand color, delivery category—could be derived from values like the program ID. I reused the JSON rule-based config format for those, so for some emails, a single design template could serve every program.

FIGURE (Settings code, settings Notion page | Program-level settings supplied links, colors, footers, and delivery metadata to reusable templates. _The documented format mirrored the scheduling rules, so future developers only had one configuration model to learn.)



After selecting an email, the developer reviewed the resolved values, broken down and in the rendered email. And live edits could be made to the template and variables. Most routine emails no longer required any typing at all.

With these programmatic templates, we could set up the formatting, body copy, and styles once and use them reliably. Completely eliminating many common quirks of manual assembly.

FIGURE (Variable fill demonstration | The app showed the resolved data and rendered email together. Missing or malformed values were flagged before anything reached the publishing stage.)



# Page 3: publishing

I built a modular system for publishing automation and semi-automated steps. Where an API, internal API, or webhook was available, it progressed the email through the existing stages automatically.

Once run, the most critical configuration, like audience and send date, went directly from the source of truth to the email's settings page. Without compromising any of the transparency that allowed us to triple-check it.

FIGURE (Marketing email publishing stage in app | The publishing view coordinated export, delivery configuration, testing, and Slack approval while keeping each step visible to the developer.)

Where automatic integration was completely impossible or something failed, a step cleaned up its work, and provided perfectly formatted, instant-copy values that mirrored the required forms inputs. Even just this fallback eliminated the risk and fatigue of data entry.

FIGURE (Video of automation assistant | For the parts of ActiveCampaign that couldn't be automated safely, the app presented each required value in the exact accepted format.)



<!-- /carousel -->

# Results

## 75% less active work

<div className="opacity-100 font-[350]! text-lg bg-gray-100 px-2 py-1 block w-full">
<b>Manual process</b>
<br/>
<span className="sans opacity-90 font-normal!">
    0–30 min content + 40–55 min design + 35–40 min delivery setup = <b className="bg-yellow-100 px-1">1 hr 40 min</b>
<br/>
    (+1–2 hours of review = <b>2 hr 40 min–3 hr 40 min</b> estimated turnaround)
</span>
</div>
<br/>
<div className="opacity-100 font-[350]! text-lg bg-blue-100 px-2 py-1 block w-full">
<b>Tool-assisted process</b>
<br/>
<span className="sans opacity-90 font-normal!">
    10 min content/design + 15 min publishing = <b className="bg-yellow-100 px-1">25 min</b>
<br/>
    (+35 min average review = <b>about 1 hr</b> average turnaround)
</span>
</div>

Active production fell from 1 hour 40 minutes to 25 minutes per email; end-to-end turnaround from roughly three hours to about one.

FIGURE (Time saved estimate)

Urgent requests showed it most clearly—their turnaround wasn't hidden inside a batch. Emails that took hours came back in a fraction of the time, and the team spent the difference revising the message instead of moving it between tools.

FIGURE (Chart of one-off email speed)

## Fewer serious QA issues

By the team's QA records, serious issues caught before send fell from 2–5 a day to 1–2 a week. Volume and mix affect that count too, so I'll call it a strong signal rather than proof. What clearly changed: missing data and invalid values now threw visible warnings instead of hiding inside copied text.

FIGURE (Chart of email error rate)

## What we did with the time

The app didn't cause these launches, but it changed who had time for them. Once email production stopped filling the assigned developer's week, that time went to three product launches, five site redesigns, a community onboarding flow, topic-based unsubscribe controls, and a steady stream of maintenance and migration work.

FIGURE (Gallery of side projects)

# What made the app last

Partway through, I understood why nobody had built this already. The parser and integrations were half the problem; the other half was changing a process people trusted without taking away the places where they wrote, designed, and checked the work.

Google Docs stayed the home for copy, Stripo for design, ActiveCampaign for delivery, Slack for review. The manual workflow stayed too, as a fallback and part of training.

Two later developers learned that manual process first, moved to the app, and maintained its templates and configuration without me. That handoff—not the first successful send—is the result I care most about.
`;
