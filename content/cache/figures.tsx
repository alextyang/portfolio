import { SegmentedContent } from "@/components/content/segmentedContent";
import { VideoSync } from "@/components/media/videoSync";
import { QualityTag } from "@/components/ui/qualityTag";
import { Table } from "@mantine/core";
import Image from "next/image";

export default {
    // Images
    "Image of Cohort Selector": (caption: string, mobileCaption?: string) => (
        <div className="relative w-full">
            <Image src={'/case/cache/metrics-homepage.png'} width={625} height={300} alt='' className="rounded-2xl"></Image>
            <p className="sans small opacity-60 mt-5!">{caption}</p>
        </div>
    ),


    // Videos
    "Videos of initial loading time - home & cohort pages": (caption: string, mobileCaption?: string) => (
        <>
            <SegmentedContent labels={['Landing page', 'Cohort-specific pages']} segments={[
                (
                    <div key="video-segment-1" className="relative w-full mt-6">
                        <video
                            src={'/case/cache/home-stage1-page1.mp4'}
                            className="relative left-0 lg:-left-30 rounded-xl w-full sm:max-w-132 lg:max-w-124 shadow-md"
                            muted={true}
                            autoPlay
                            loop
                            id="vid-hs1p1"
                        />
                        <video
                            src={'/case/cache/home-stage1-page2.mp4'}
                            className="relative lg:absolute sm:-mb-23 lg:mb-0 sm:bottom-24 mt-8 sm:mt-0 sm:ml-auto lg:bottom-14 right-0 lg:-right-32 rounded-md w-full sm:max-w-112 lg:max-w-106 shadow-md"
                            muted={true}
                            autoPlay
                            loop
                            id="vid-hs1p2"
                        />
                        <VideoSync leaderID="vid-hs1p1" followerIDs={["vid-hs1p2"]} />
                    </div>
                ),
                (
                    <div key="video-segment-2" className="relative w-full mt-6">
                        <video
                            src={'/case/cache/cohort-stage1-page1.mp4'}
                            className="relative left-0 lg:-left-30 rounded-xl w-full sm:max-w-132 lg:max-w-124 shadow-md"
                            muted={true}
                            autoPlay

                            loop
                            id="vid-cs1p1"
                        />
                        <video
                            src={'/case/cache/cohort-stage1-page2.mp4'}
                            className="relative lg:absolute sm:-mb-23 lg:mb-0 sm:bottom-24 mt-8 sm:mt-0 sm:ml-auto lg:bottom-14 right-0 lg:-right-32 rounded-md w-full sm:max-w-112 lg:max-w-106 shadow-md"
                            muted={true}
                            autoPlay
                            loop
                            id="vid-cs1p2"
                        />
                        <VideoSync leaderID="vid-cs1p1" followerIDs={["vid-cs1p2"]} />
                    </div>
                )
            ]} />
            <p className="sans small opacity-60 mt-5!">{caption}</p>
        </>
    ),
    "Videos of runtime cache loading time - home & cohort pages": (caption: string, mobileCaption?: string) => (
        <>
            <SegmentedContent labels={['Landing page', 'Cohort-specific pages']} segments={[
                (
                    <div key="video-segment-3" className="relative w-full mt-6">
                        <video
                            src={'/case/cache/home-stage2-page1.mp4'}
                            className="relative left-0 lg:-left-30 rounded-xl w-full sm:max-w-132 lg:max-w-124 shadow-md"
                            muted={true}
                            autoPlay

                            loop
                            id="vid-hs2p1"
                        />
                        <video
                            src={'/case/cache/home-stage2-page2.mp4'}
                            className="relative lg:absolute sm:-mb-23 lg:mb-0 sm:bottom-24 mt-8 sm:mt-0 sm:ml-auto lg:bottom-14 right-0 lg:-right-32 rounded-md w-full sm:max-w-112 lg:max-w-106 shadow-md"
                            muted={true}
                            autoPlay
                            loop
                            id="vid-hs2p2"
                        />
                        <VideoSync leaderID="vid-hs2p1" followerIDs={["vid-hs2p2"]} />
                    </div>
                ),
                (
                    <div key="video-segment-4" className="relative w-full mt-6">
                        <video
                            src={'/case/cache/cohort-stage2-page1.mp4'}
                            className="relative left-0 lg:-left-30 rounded-xl w-full sm:max-w-132 lg:max-w-124 shadow-md"
                            muted={true}
                            autoPlay

                            loop
                            id="vid-cs2p1"
                        />
                        <video
                            src={'/case/cache/cohort-stage2-page2.mp4'}
                            className="relative lg:absolute sm:-mb-23 lg:mb-0 sm:bottom-24 mt-8 sm:mt-0 sm:ml-auto lg:bottom-14 right-0 lg:-right-32 rounded-md w-full sm:max-w-112 lg:max-w-106 shadow-md"
                            muted={true}
                            autoPlay
                            loop
                            id="vid-cs2p2"
                        />
                        <VideoSync leaderID="vid-cs2p1" followerIDs={["vid-cs2p2"]} />
                    </div>
                )
            ]} />
            <p className="sans small opacity-60 mt-5!">{caption}</p>
        </>
    ),
    "Videos of preload solution loading time - home & cohort pages": (caption: string, mobileCaption?: string) => (
        <>
            <SegmentedContent labels={['Landing page', 'Cohort-specific pages']} segments={[
                (
                    <div key="video-segment-5" className="relative w-full mt-6">
                        <video
                            src={'/case/cache/home-stage3-page1.mp4'}
                            className="relative left-0 lg:-left-30 rounded-xl w-full sm:max-w-132 lg:max-w-124 shadow-md"
                            muted={true}
                            autoPlay

                            loop
                            id="vid-hs3p1"
                        />
                        <video
                            src={'/case/cache/home-stage3-page2.mp4'}
                            className="relative lg:absolute sm:-mb-23 lg:mb-0 sm:bottom-24 mt-8 sm:mt-0 sm:ml-auto lg:bottom-14 right-0 lg:-right-32 rounded-md w-full sm:max-w-112 lg:max-w-106 shadow-md"
                            muted={true}
                            autoPlay
                            loop
                            id="vid-hs3p2"
                        />
                        <VideoSync leaderID="vid-hs3p1" followerIDs={["vid-hs3p2"]} />
                    </div>
                ),
                (
                    <div key="video-segment-6" className="relative w-full mt-6">
                        <video
                            src={'/case/cache/cohort-stage3-page1.mp4'}
                            className="relative left-0 lg:-left-30 rounded-xl w-full sm:max-w-132 lg:max-w-124 shadow-md"
                            muted={true}
                            autoPlay

                            loop
                            id="vid-cs3p1"
                        />
                        <video
                            src={'/case/cache/cohort-stage3-page2.mp4'}
                            className="relative lg:absolute sm:-mb-23 lg:mb-0 sm:bottom-24 mt-8 sm:mt-0 sm:ml-auto lg:bottom-14 right-0 lg:-right-32 rounded-md w-full sm:max-w-112 lg:max-w-106 shadow-md"
                            muted={true}
                            autoPlay
                            loop
                            id="vid-cs3p2"
                        />
                        <VideoSync leaderID="vid-cs3p1" followerIDs={["vid-cs3p2"]} />
                    </div>
                )
            ]} />
            <p className="sans small opacity-60 mt-5!">{caption}</p>
        </>
    ),
    "Videos of aggregated schedules on one page": (caption: string, mobileCaption?: string) => (
        <>
            <div className="relative w-full mt-10!">
                <video
                    src={'/case/cache/combined-schedules.mp4'}
                    className="relative rounded-2xl w-full  shadow-md"
                    muted={true}
                    autoPlay
                    loop
                />
            </div>
            <p className="sans small opacity-60 mt-5!">{caption}</p>
        </>
    ),

    // Diagrams
    "Flowchart of Initial Solution": (caption: string, mobileCaption?: string) => (
        <>
            <div className="relative w-full">
                <Image src={'/case/cache/initial-flow.png'} width={625} height={300} alt='' className="rounded-2xl"></Image>
                {/* <p className="sans small opacity-60 mt-5!">A map of the initial 'direct fetch' implementation. The static React bundle is downloaded into the browser and begins rendering, then it makes a call directly to Airtable for the schedule data.</p> */}
            </div>
        </>
    ),
    "Pros Cons chart of initial solutions": (caption: string, mobileCaption?: string) => (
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
    "Flow chart of runtime middleman cache": (caption: string, mobileCaption?: string) => (
        <>
            <Image src={'/case/cache/runtime-flow.png'} width={625} height={300} alt='' className="rounded-2xl"></Image>
            {/* <p className="sans small opacity-60 mt-5!">A map of the 'runtime' middleman implementation. Instead of calling to Airtable directly, API calls are made to the Next.js service, which serves cached requests much faster.</p> */}
        </>
    ),
    "Pros Cons chart of final solutions": (caption: string, mobileCaption?: string) => (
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
    "Flowchart of preload solution": (caption: string, mobileCaption?: string) => (
        <>
            <Image src={'/case/cache/static-flow.png'} width={1225} height={600} alt='' className="rounded-2xl "></Image>
            {/* <p className="sans small opacity-60 mt-5!">A map of the static bundle implementation. The middleman's cache is pre-loaded onto the client, and it can instantly serve itself all cached requests.</p> */}
        </>
    ),

} as { [key: string]: (caption: string, mobileCaption?: string) => React.ReactNode };