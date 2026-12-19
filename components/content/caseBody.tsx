import type { Root } from "hast";
import { inkKey } from "../print/inkKey";
import { Fragment } from "react";
import { CaseStudy } from "@/content/cases";
import { Tooltip } from "@mantine/core";
import { default as Markdown, type Components } from "react-markdown";
import { SplitHeading } from "./splitHeading";
import { CaseCarousel } from "./caseCarousel";
import rehypeRaw from "rehype-raw";

const SafeTooltip = ({ children, title }: { children: React.ReactNode, title: string }) => (
    <Tooltip
        label={
            title
        }
        inline
        multiline
        position='bottom'
        w={360}
        events={{ hover: true, focus: true, touch: true }}
        bg={'white'}
        c={'black'}
        classNames={{ 'tooltip': ' tooltip-shadow sans text-[0.95rem]! font-light! text-(--text-light-large)! rounded-lg! px-4! pb-3! pt-2.5!' }}
    >
        <span tabIndex={0} className="underline underline-offset-4 decoration-(--underline-color-inline) decoration-1 opacity-100 hover:opacity-60 transition-all cursor-pointer">
            {children}
        </span>
    </Tooltip>
);

export async function CaseBody({ caseStudy }: { caseStudy: CaseStudy }) {
    const c = caseStudy;
    const slug = c.slug;

    const content = await import(`@/content/${slug}/content.tsx`).then((mod) => mod.default as string);

    const figures = await import(`@/content/${slug}/figures.tsx`).then((mod) => mod.default as { [key: string]: (caption?: string, mobileCaption?: string) => React.ReactNode });

    // Only mark direct flow blocks. Nested paragraphs and list items
    // print with their enclosing list, including its outside markers.
    const keys = () => (root: Root) => {
        for (const node of root.children) {
            if (node.type !== "element" || !/^(p|h[1-6]|[ou]l|hr|blockquote|pre)$/.test(node.tagName)) continue;
            const content = JSON.stringify(node, (key, value) => key === "position" ? undefined : value);
            node.properties["data-ink"] = slug + "-" + inkKey(content);
        }
    };

    // Column cells render `## Title - detail` headings with SplitHeading.
    const renderFlow = (text: string, columns = false) => {
        const components: Components = {
            abbr: ({ children, title }) => <SafeTooltip title={title ?? ''}>{children}</SafeTooltip>,
            ...(columns && { h2: ({ children, node }) => <SplitHeading ink={String(node?.properties["data-ink"])}>{children}</SplitHeading> }),
        };
        return <>
            {
                text.split("FIGURE").map((section, index) => {
                    if (index === 0) return <Markdown key={index}
                        rehypePlugins={[rehypeRaw, keys]}
                        components={components}
                    >{section}</Markdown>;

                    const figureDeclaration = section.substring(section.indexOf("(") + 1, section.indexOf(")")).trim();
                    const figureName = figureDeclaration.split("|")[0].trim();
                    const figureCaption = figureDeclaration.split("|")[1]?.trim() ?? '';
                    const figureMobileCaption = figureDeclaration.split("|")[2]?.trim() ?? '';

                    if (!figures[figureName]) {
                        console.log(`[WARNING] Figure "${figureName}" not found in figures.tsx for case study "${slug}".`);

                        return <Markdown key={index}
                            rehypePlugins={[rehypeRaw, keys]}
                            components={components}
                        >{section.substring(section.indexOf(")") + 1)}</Markdown>;
                    }

                    return (
                        <Fragment key={index}>
                            <figure className="figure-container" data-ink={figureName.startsWith("Pros Cons chart") ? inkKey(figureName) : undefined}>
                                {figures[figureName](figureCaption, figureMobileCaption)}
                            </figure>
                            <Markdown
                                rehypePlugins={[rehypeRaw, keys]}
                                components={components}
                            >
                                {section.substring(section.indexOf(")") + 1)}
                            </Markdown>
                        </Fragment>
                    );
                })
            }
        </>;
    };

    return (
        <div className="case-body">
            <div className="case-rule" data-ink="case-rule" aria-hidden />
            {splitRegions(content).map((region, index) => {
                if (region.kind === "columns") return <div key={index} className="case-columns">
                    {splitAtHeadings(region.text, /^#{1,6} /gm).map((cell, cellIndex) => (
                        <div key={cellIndex} className="case-column-cell">{renderFlow(cell, true)}</div>
                    ))}
                </div>;
                if (region.kind === "carousel") {
                    const slides = splitAtHeadings(region.text, /^# /gm);
                    return <CaseCarousel key={index} labels={slides.map(slideLabel)} tabLabels={slides.map(slideTabLabel)} slides={slides.map(slide => renderFlow(slide))} />;
                }
                return <Fragment key={index}>{renderFlow(region.text)}</Fragment>;
            })}
        </div>
    );
}

// Marked regions of the content: between `<!-- columns -->` and `<!-- /columns -->`, each
// heading starts a cell of a two-column grid; between `<!-- carousel -->` and
// `<!-- /carousel -->`, each top-level `#` heading starts a step shown one at a time.
const REGION_MARKERS = {
    columns: ["<!-- columns -->", "<!-- /columns -->"],
    carousel: ["<!-- carousel -->", "<!-- /carousel -->"],
} as const;
type RegionKind = keyof typeof REGION_MARKERS;

function splitRegions(content: string) {
    const regions: { text: string; start: number; kind: RegionKind | null }[] = [];
    let at = 0;
    for (; ;) {
        const next = (Object.keys(REGION_MARKERS) as RegionKind[])
            .map(kind => ({ kind, open: content.indexOf(REGION_MARKERS[kind][0], at) }))
            .filter(({ open }) => open >= 0)
            .sort((a, b) => a.open - b.open)[0];
        if (!next) { regions.push({ text: content.slice(at), start: at, kind: null }); break; }
        regions.push({ text: content.slice(at, next.open), start: at, kind: null });
        const [openMarker, closeMarker] = REGION_MARKERS[next.kind];
        const inner = next.open + openMarker.length;
        const close = content.indexOf(closeMarker, inner);
        regions.push({ text: content.slice(inner, close < 0 ? content.length : close), start: inner, kind: next.kind });
        if (close < 0) break;
        at = close + closeMarker.length;
    }
    return regions;
}

// "Stage 2: Machine-fillable email designs" → "Stage 2", for the carousel's edge strips.
function slideLabel(text: string, index: number) {
    return text.match(/^#\s+(.+)$/m)?.[1].split(":")[0].trim() || `Step ${index + 1}`;
}

// "Page 2: the templates" → "Page 2 · Templates", for the carousel's top tab bar.
function slideTabLabel(text: string, index: number) {
    const heading = text.match(/^#\s+(.+)$/m)?.[1].trim();
    if (!heading) return `Step ${index + 1}`;
    const [prefix, rest] = heading.split(":").map(part => part.trim());
    if (!rest) return prefix;
    const topic = rest.replace(/^the\s+/i, "");
    const title = topic ? topic[0].toUpperCase() + topic.slice(1) : "";
    return title ? `${prefix} · ${title}` : prefix;
}

function splitAtHeadings(text: string, heading: RegExp) {
    const headings = [...text.matchAll(heading)].map(match => match.index);
    // Anything before the first heading joins the first cell (or forms its own if it has text).
    const boundaries = headings.length && !text.slice(0, headings[0]).trim() ? [0, ...headings.slice(1)] : [0, ...headings.filter(at => at > 0)];
    return boundaries.map((at, index) => text.slice(at, boundaries[index + 1] ?? text.length));
}
