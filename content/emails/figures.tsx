import { CaseImage, CaseVideo } from "@/content/shared/figures";
import { SegmentedContent } from "@/components/content/segmentedContent";
import { ActiveWorkChart, FreedTimeLedger, HoursSavedClock, QaTallyChart } from "./resultsFigures";
import { ErrorsSavedEstimate, ErrorsSavedSnippet, HoursSavedSnippet, IncidentsSavedSnippet, TimeSavedEstimate } from "./clientFigures";

function captioned(media: React.ReactNode) {
    return function withCaption(caption: string) {
        return (
            <>
                {media}
                <figcaption className="case-caption">{caption}</figcaption>
            </>
        );
    };
}

const figures = {
    "Heavy email calendar in Notion": captioned(
        <CaseImage src="/case/emails/email-calendar.png" width={2159} height={1527} alt="The Notion email calendar for a week in April" />
    ),
    "Course schedule sheet vs schedule documentation": (caption: string, mobileCaption?: string) => (
        <>
            <div className="case-schedule">
                <CaseImage src="/case/emails/calendar-sot-sheet-win.png" width={1944} height={1798} alt="Course session calendar spreadsheet" />
                <CaseImage src="/case/emails/email-scheduling-checklist.png" width={2085} height={2419} alt="Email scheduling rules and checklist" />
            </div>
            <figcaption className="case-caption">
                <span className="hidden lg:block">{caption}</span>
                <span className="lg:hidden">{mobileCaption || caption}</span>
            </figcaption>
        </>
    ),
    "Image of content doc template with highlighted placeholders": captioned(
        <CaseImage src="/case/emails/highlighted-template-doc.png" width={1078} height={2984} alt="Email template with highlighted placeholders" />
    ),
    "Image of Stripo editor": captioned(
        <CaseImage src="/case/emails/stripo-editor.png" width={2580} height={1742} alt="Email design and text controls in Stripo" />
    ),
    "Image of ActiveCampaign campaign": captioned(
        <CaseImage src="/case/emails/ac-campaign.png" width={1496} height={1928} alt="Campaign settings in ActiveCampaign" />
    ),
    "Image of ActiveCampaign automations": captioned(
        <CaseImage src="/case/emails/ac-automation.png" width={2113} height={1912} alt="Automation delivery settings in ActiveCampaign" />
    ),
    "Comparison of two instances of the same email type": captioned(
        <div className="case-pair">
            <CaseImage src="/case/emails/metrics-example1.png" width={1076} height={2076} alt="First example of the recurring course email" />
            <CaseImage src="/case/emails/metrics-example2.png" width={1078} height={2078} alt="Second example of the recurring course email" />
        </div>
    ),
    "Airtable with only website fields": captioned(
        <CaseImage src="/case/emails/airtable.png" width={2488} height={1488} alt="Airtable course calendar fields" />
    ),
    "Notion or screenshot of schedule configuration": captioned(
        <SegmentedContent labels={["Documentation", "Code"]} segments={[
            <CaseImage key="documentation" src="/case/emails/schedule-config-example.png" width={1256} height={785} alt="Scheduling configuration documentation" />,
            <CaseImage key="code" src="/case/emails/schedule-config.png" width={1347} height={1516} alt="Email scheduling configuration code" dark />,
        ]} />
    ),
    "Video of schedule page of app": captioned(
        <CaseVideo src="/case/emails/eta-schedule.mp4" width={2004} height={2298} />
    ),
    "Simple Stripo template, variable documentation page": (caption: string) => (
        <SegmentedContent labels={["Template-ized Design", "Variable System Documentation"]} segments={[
            <div key="dynamic-template-simple">
                <CaseImage src="/case/emails/dynamic-template-simple.png" width={1290} height={2244} alt="Stripo design with template variables" />
                <p className="case-caption">{caption.split("_")[0]}</p>
            </div>,
            <div key="eta-variables-doc">
                <CaseImage src="/case/emails/eta-variables-doc.png" width={1847} height={5359} alt="Variable system reference" />
                <p className="case-caption">{caption.split("_")[1]}</p>
            </div>,
        ]} />
    ),
    "Transformation Stripo templates": (caption: string) => (
        <SegmentedContent labels={["Transactional Template", "Marketing Template"]} segments={[
            <div key="dynamic-template-transactional">
                <CaseImage src="/case/emails/dynamic-template-transactional.png" width={931} height={1659} alt="Transactional email template" />
                <p className="case-caption">{caption.split("_")[0]}</p>
            </div>,
            <div key="dynamic-template-marketing">
                <CaseImage src="/case/emails/dynamic-template-marketing.png" width={1900} height={650} alt="Marketing email template" />
                <p className="case-caption">{caption.split("_")[1]}</p>
            </div>,
        ]} />
    ),
    "Transformation documentation": (caption: string) => (
        <>
            <CaseImage src="/case/emails/eta-transformation-doc.png" width={1588} height={2419} alt="Template transformation reference" />
            <figcaption className="case-caption">{caption.split("_")[0]}</figcaption>
        </>
    ),
    "Variable fill demonstration": captioned(
        <CaseVideo src="/case/emails/eta-template-population.mp4" width={2012} height={2302} />
    ),
    "Settings code, settings Notion page": (caption: string) => (
        <SegmentedContent labels={["Settings Config", "Settings Documentation"]} segments={[
            <div key="eta-value-config">
                <CaseImage src="/case/emails/eta-value-config.png" width={2292} height={1464} alt="Program settings configuration code" dark />
                <p className="case-caption">{caption.split("_")[0]}</p>
            </div>,
            <div key="eta-value-config-docs">
                <CaseImage src="/case/emails/eta-value-config-docs.png" width={1663} height={3598} alt="Program settings documentation" />
                <p className="case-caption">{caption.split("_")[1]}</p>
            </div>,
        ]} />
    ),
    "Marketing email publishing stage in app": captioned(
        <CaseImage src="/case/emails/eta-publisher.png" width={1044} height={1839} alt="Email publishing controls and progress" />
    ),
    "Video of automation assistant": captioned(
        <CaseVideo src="/case/emails/eta-automation-assistant.mp4" width={1268} height={930} />
    ),

    // Scripted figures
    // Results graphics
    "Active work per email": captioned(<ActiveWorkChart />),
    "Hours saved counter": captioned(<HoursSavedClock />),
    "QA issues tally": captioned(<QaTallyChart />),
    "Freed time ledger": () => <FreedTimeLedger />,

    "Time saved estimate": () => (
        <TimeSavedEstimate />
    ),

    "Hours saved header": () => (
        <h2 className="block w-fit -mt-2! -mb-3! ">
            a. <span className=" text-2xl! relative -top-0.5 inline-block h-0! "><HoursSavedSnippet /></span> Hours Saved (so Far)
        </h2>
    ),

    "Errors saved estimate": () => (
        <span className="sans opacity-100 font-[350]! text-lg bg-gray-100 px-2 -mt-3! -mb-5! block w-fit">
            <ErrorsSavedEstimate />
        </span>
    ),
    "Errors saved header": () => (
        <h2 className="block w-fit -mt-2! -mb-3! ">
            b. <span className=" text-2xl! relative -top-0.5 inline-block h-0! "><ErrorsSavedSnippet /></span> Mistakes Prevented (<span className=" text-2xl! relative -top-0.5 inline-block h-0! "><IncidentsSavedSnippet /></span> in production)
        </h2>
    ),

    "Gallery of email tool": () => (
        <div className="case-gallery">
            <div className="case-pair case-tool-primary">
                <div className="case-stack">
                    <figure>
                        <CaseImage src="/case/emails/eta-demo-edit-popup.png" width={1560} height={520} alt="Warning about conflicting local and exported versions" />
                        <figcaption className="case-caption">A warning system to prevent local & exported versions from conflicting.</figcaption>
                    </figure>
                    <figure>
                        <CaseVideo src="/case/emails/eta-demo-publisher.mp4" width={1326} height={1106} />
                        <figcaption className="case-caption">Features of the publishing process: undo, smart links, and polling.</figcaption>
                    </figure>
                </div>
                <figure>
                    <CaseVideo src="/case/emails/eta-demo-dynamic-form.mp4" width={884} height={1944} />
                    <figcaption className="case-caption">Dynamically-generated template form.</figcaption>
                </figure>
            </div>
            <figure>
                <CaseVideo src="/case/emails/eta-demo-html-editor.mp4" width={3260} height={2052} />
                <figcaption className="case-caption">Built-in HTML editor for one-time adjustments to template styles or layout.</figcaption>
            </figure>
            <div className="case-pair case-tool-secondary">
                <figure>
                    <CaseVideo src="/case/emails/eta-demo-email-saves.mp4" width={598} height={1138} />
                    <figcaption className="case-caption">In-progress emails in sidebar.</figcaption>
                </figure>
                <div className="case-stack">
                    <figure>
                        <CaseVideo src="/case/emails/eta-demo-email-card.mp4" width={1298} height={760} />
                        <figcaption className="case-caption">Quick-access card for manual fallbacks during publishing.</figcaption>
                    </figure>
                    <figure>
                        <CaseVideo src="/case/emails/eta-demo-schedule-entry.mp4" width={1198} height={250} />
                        <figcaption className="case-caption">Email-session entry in schedule, with calendar and participant notes integration.</figcaption>
                    </figure>
                </div>
            </div>
        </div>
    ),
    "Gallery of side projects": () => (
        <div className="case-pair">
            <figure>
                <CaseVideo src="/case/emails/backlog-bundle-navigation.mp4" width={2484} height={2142} />
                <figcaption className="case-caption">A bundled-course product, launched with a brand-new data driven website and navigation design.</figcaption>
            </figure>
            <figure>
                <CaseImage src="/case/emails/backlog-redesign.png" width={2482} height={2240} alt="Leadership course landing page" />
                <figcaption className="case-caption">A re-designed landing page with new branding for our flagship 16-week leadership course.</figcaption>
            </figure>
            <figure>
                <CaseImage src="/case/emails/backlog-footer.png" width={2066} height={1768} alt="Center Centre program navigation in the site footer" />
                <figcaption className="case-caption">An new universal footer, providing a newly succinct map of Center Centre programs.</figcaption>
            </figure>
            <figure>
                <CaseVideo src="/case/emails/backlog-speaking.mp4" width={2138} height={1392} />
                <figcaption className="case-caption">Call to actions on a new website that explores corporate-oriented services in detail, a key profit driver.</figcaption>
            </figure>
        </div>
    ),
    "Map of final email process": () => (
        <></>
    ),
    "Chart of one-off email speed": () => (
        <>
            <div dangerouslySetInnerHTML={{ __html: '<iframe title="Urgent Email Turnaround Time" aria-label="Scatter Plot" id="datawrapper-chart-Asfta" src="/case/emails/charts/Asfta/11/" scrolling="no" frameborder="0" style="width: 0; min-width: 100% !important; border: none;" height="480" data-external="1"></iframe><script type="text/javascript">window.addEventListener("message",function(a){if(void 0!==a.data["datawrapper-height"]){var e=document.querySelectorAll("iframe");for(var t in a.data["datawrapper-height"])for(var r,i=0;r=e[i];i++)if(r.contentWindow===a.source){var d=a.data["datawrapper-height"][t]+"px";r.style.height=d}}});</script>' }} />
        </>
    ),

    "Chart of email QA speed": () => (
        <>
            <div dangerouslySetInnerHTML={{ __html: '<iframe title="Email QA Review Timelines" aria-label="Scatter Plot" id="datawrapper-chart-OYtBw" src="/case/emails/charts/OYtBw/9/" scrolling="no" frameborder="0" style="width: 0; min-width: 100% !important; border: none;" height="480" data-external="1"></iframe><script type="text/javascript">window.addEventListener("message",function(a){if(void 0!==a.data["datawrapper-height"]){var e=document.querySelectorAll("iframe");for(var t in a.data["datawrapper-height"])for(var r,i=0;r=e[i];i++)if(r.contentWindow===a.source){var d=a.data["datawrapper-height"][t]+"px";r.style.height=d}}});</script>' }} />
        </>
    ),

    "Chart of email error rate": () => (
        <>
            <div dangerouslySetInnerHTML={{ __html: '<iframe title="Email Error Rate by Month" aria-label="Stacked Bars" id="datawrapper-chart-PzUBC" src="/case/emails/charts/PzUBC/11/" scrolling="no" frameborder="0" style="width: 0; min-width: 100% !important; border: none;" height="356" data-external="1"></iframe><script type="text/javascript">window.addEventListener("message",function(a){if(void 0!==a.data["datawrapper-height"]){var e=document.querySelectorAll("iframe");for(var t in a.data["datawrapper-height"])for(var r,i=0;r=e[i];i++)if(r.contentWindow===a.source){var d=a.data["datawrapper-height"][t]+"px";r.style.height=d}}});</script>' }} />
        </>
    ),
};

export default figures;
