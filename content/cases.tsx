
export type CaseStudy = {
    slug: string;
    isWip?: boolean;

    // For preview cards
    previewTitle: string;
    previewSubtitle: string;

    primaryField: string;
    fieldTags: readonly string[];
    fieldDescription?: string;

    toolTags: readonly string[];

    projectAffiliation: string;
    affiliationDescription: string;

    coverImageFilename: string;
    coverImageAlt: string;

    // For case study page
    title: string;
    subtitle: string;
};

export const caseStudies: readonly CaseStudy[] = [
    {
        slug: "emails",

        // For preview cards
        previewTitle: "Automating Email Production",
        previewSubtitle: "Cut email production time by 75% for a team designing at least 100 emails per month.",

        primaryField: "Fullstack",
        fieldTags: ["Backend", "Frontend Integration"],
        fieldDescription: "Full-stack Development, Workflow Design",

        toolTags: ["Framework - React, Next.js", "Language - TypeScript", "Styles - TailwindCSS", "Components - MantineUI", "Storage - Airtable", "Integrations - Google Drive, ActiveCampaign, Postmark, Notion, Slack"],

        projectAffiliation: "Center Centre",
        affiliationDescription: "Center Centre, 2025",

        coverImageFilename: "poster.png",
        coverImageAlt: "",

        // For case study page
        title: "Automating Email Production",
        subtitle: "Cut email production time by 75% for a team designing at least 100 emails per month, while keeping the team's editing tools and final QA review intact.",
    },
    {
        slug: "cache",

        // For preview cards
        previewTitle: "Dynamic Data in Static Sites",
        previewSubtitle: "A runtime Airtable proxy that provides live data on first paint, inside stateless static sites, saving 5–30s of friction.",

        primaryField: "Backend",
        fieldTags: ["Backend", "Frontend"],
        fieldDescription: "Backend Development, Web Performance",

        toolTags: ["Tools - React, Vite, Airtable, Next.js", "Technology - TypeScript, RESTful, Linux"],

        projectAffiliation: "Center Centre",
        affiliationDescription: "Center Centre, 2025",

        coverImageFilename: "poster.png",
        coverImageAlt: "",

        // For case study page
        title: "Dynamic Data in Static Sites",
        subtitle: "A runtime Airtable proxy that provides live data on first paint, inside stateless static websites, by serving its own cache. Saving 5–30s of a missing call to action.",
    },
    {
        slug: "songs",
        isWip: true,

        // For preview cards
        previewTitle: "Spotify Research Companion",
        previewSubtitle: "A Spotify-synced web app that finds and summarizes journalism on the current song.",

        primaryField: "Fullstack",
        fieldTags: ["Frontend", "Backend", "Product Design", "UX/UI"],
        fieldDescription: "",

        toolTags: [""],

        projectAffiliation: "Independent",
        affiliationDescription: "",

        coverImageFilename: "poster.png",
        coverImageAlt: "",

        // For case study page
        title: "",
        subtitle: "",
    },
    {
        slug: "brands",
        isWip: true,

        // For preview cards
        previewTitle: "Accountability Wiki",
        previewSubtitle: "A Mediawiki-powered platform to track anti-consumer behavior and patterns of corporate abuse.",

        primaryField: "Fullstack",
        fieldTags: ["Frontend", "Backend", "Product Design", "UX/UI"],
        fieldDescription: "",

        toolTags: [""],

        projectAffiliation: "Independent",
        affiliationDescription: "",

        coverImageFilename: "poster.png",
        coverImageAlt: "",

        // For case study page
        title: "",
        subtitle: "",
    },
    {
        slug: "iot",
        isWip: true,

        // For preview cards
        previewTitle: "Smart Home Automation UX",
        previewSubtitle: "An alternative vision for IoT automation interfaces, outperforming the current convention.",

        primaryField: "UX/UI",
        fieldTags: ["UX/UI", "Frontend", "Product Design"],
        fieldDescription: "",

        toolTags: [""],

        projectAffiliation: "Independent",
        affiliationDescription: "",

        coverImageFilename: "poster.png",
        coverImageAlt: "",

        // For case study page
        title: "",
        subtitle: "",
    },
];
