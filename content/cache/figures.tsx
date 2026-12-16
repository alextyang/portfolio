import { CaseImage, CaseVideo } from "@/content/shared/figures";
import { SegmentedContent } from "@/components/content/segmentedContent";
import { VideoSync } from "@/components/media/videoSync";
import { QualityTag } from "@/components/ui/qualityTag";
import { Table } from "@mantine/core";

// Reserve both aspect ratios before metadata arrives. The two recordings
// stay synchronized, whether side by side or stacked on a narrow screen.
function recordings(stage: 1 | 2 | 3) {
    const pair = (page: "home" | "cohort") => {
        const prefix = `/case/cache/${page}-stage${stage}`;
        const id = `vid-${page[0]}s${stage}p`;
        return (
            <div className="case-pair case-recordings" key={page}>
                <CaseVideo src={`${prefix}-page1.mp4`} width={1760} height={2130} id={id + 1} />
                <CaseVideo src={`${prefix}-page2.mp4`} width={1868} height={1228} id={id + 2} />
                <VideoSync leaderID={id + 1} followerIDs={[id + 2]} />
            </div>
        );
    };
    return function recordingPair(caption: string) {
        return (
            <>
                <SegmentedContent labels={["Landing page", "Cohort-specific pages"]} segments={[pair("home"), pair("cohort")]} />
                <figcaption className="case-caption">{caption}</figcaption>
            </>
        );
    };
}

const figures = {
    "Image of Cohort Selector": (caption: string) => (
        <>
            <CaseImage src="/case/cache/metrics-homepage.png" width={2422} height={1740} alt="Upcoming cohort dates and enrollment links on the course homepage" />
            <figcaption className="case-caption">{caption}</figcaption>
        </>
    ),
    "Videos of initial loading time - home & cohort pages": recordings(1),
    "Videos of runtime cache loading time - home & cohort pages": recordings(2),
    "Videos of preload solution loading time - home & cohort pages": recordings(3),
    "Videos of aggregated schedules on one page": (caption: string) => (
        <>
            <CaseVideo src="/case/cache/combined-schedules.mp4" width={1800} height={2184} />
            <figcaption className="case-caption">{caption}</figcaption>
        </>
    ),
    "Flowchart of Initial Solution": () => (
        <CaseImage src="/case/cache/initial-flow.png" width={1412} height={316} alt="The browser requests the schedule directly from Airtable" />
    ),
    "Flow chart of runtime middleman cache": () => (
        <CaseImage src="/case/cache/runtime-flow.png" width={1412} height={476} alt="The browser requests data through the runtime cache" />
    ),
    "Flowchart of preload solution": () => (
        <CaseImage src="/case/cache/static-flow.png" width={1932} height={504} alt="The browser checks the local snapshot before requesting cached or live data" />
    ),
    "Pros Cons chart of initial solutions": () => (
        <>
            <Table data={{
                caption: "",
                head: [" ", "Airtable API calls", "Pre-downloaded data file", "Middleware server cache"],
                body: [
                    [
                        'Implementation',
                        <QualityTag key="quality-1" quality="green">
                            Simple
                        </QualityTag>,
                        <QualityTag key="quality-2" quality="orange">
                            Moderate
                        </QualityTag>,
                        <QualityTag key="quality-3" quality="green">
                            Simple
                        </QualityTag>
                    ],
                    [
                        'Added Latency',
                        <QualityTag key="quality-4" quality="red">
                            High (5-10s)
                        </QualityTag>,
                        <QualityTag key="quality-5" quality="green">
                            None
                        </QualityTag>,
                        <QualityTag key="quality-6" quality="yellow">
                            Low (1-3s)
                        </QualityTag>
                    ],
                    [
                        'Reliability',
                        <QualityTag key="quality-7" quality="green">
                            Extremely reliable
                        </QualityTag>,
                        <QualityTag key="quality-8" quality="yellow">
                            Risk of out-of-date data
                        </QualityTag>,
                        <QualityTag key="quality-9" quality="green">
                            Falls back to direct API calls if downtime
                        </QualityTag>,
                    ],
                    [
                        'Regular Maintenance',
                        <QualityTag key="quality-10" quality="green">
                            None
                        </QualityTag>,
                        <QualityTag key="quality-11" quality="yellow">
                            Risk of regular update needs
                        </QualityTag>,
                        <QualityTag key="quality-12" quality="green">
                            Low risk
                        </QualityTag>,
                    ],
                    [
                        'Long-term Maintenance',
                        <QualityTag key="quality-13" quality="green">
                            None
                        </QualityTag>,
                        <QualityTag key="quality-14" quality="orange">
                            High risk of long term change
                        </QualityTag>,
                        <QualityTag key="quality-15" quality="green">
                            Low risk
                        </QualityTag>,
                    ],
                ]
            }} classNames={{ 'td': 'sans' }} />
        </>
    ),
    "Pros Cons chart of final solutions": () => (
        <>
            <Table data={{
                caption: "",
                head: [" ", "Airtable API calls", "Middleware server cache", "Middleware prehydrated cache"],
                body: [
                    [
                        'Implementation',
                        <QualityTag key="quality-16" quality="green">
                            Simple
                        </QualityTag>,
                        <QualityTag key="quality-17" quality="green">
                            Simple
                        </QualityTag>,
                        <QualityTag key="quality-18" quality="green">
                            Simple
                        </QualityTag>,
                    ],
                    [
                        'Added Latency',
                        <QualityTag key="quality-19" quality="red">
                            High (5-10s)
                        </QualityTag>,
                        <QualityTag key="quality-20" quality="yellow">
                            Low (1-3s)
                        </QualityTag>,
                        <QualityTag key="quality-21" quality="green">
                            None
                        </QualityTag>,
                    ],
                    [
                        'Reliability',
                        <QualityTag key="quality-22" quality="green">
                            Extremely reliable
                        </QualityTag>,
                        <QualityTag key="quality-23" quality="green">
                            Falls back to direct API calls if downtime
                        </QualityTag>,
                        <QualityTag key="quality-24" quality="green">
                            Same fallback system
                        </QualityTag>,
                    ],
                    [
                        'Regular Maintenance',
                        <QualityTag key="quality-25" quality="green">
                            None
                        </QualityTag>,
                        <QualityTag key="quality-26" quality="green">
                            Low risk
                        </QualityTag>,
                        <QualityTag key="quality-27" quality="green">
                            Low risk
                        </QualityTag>,
                    ],
                    [
                        'Long-term Maintenance',
                        <QualityTag key="quality-28" quality="green">
                            None
                        </QualityTag>,
                        <QualityTag key="quality-29" quality="green">
                            Low risk
                        </QualityTag>,
                        <QualityTag key="quality-30" quality="green">
                            Low risk
                        </QualityTag>,
                    ],
                ]
            }} />
        </>
    ),
};

export default figures;
