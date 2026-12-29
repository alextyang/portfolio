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
    const editing = process.env.NEXT_PUBLIC_EDIT === "1";

    const content = await import(`@/content/${slug}/content.tsx`).then((mod) => mod.default as string);

    const figures = await import(`@/content/${slug}/figures.tsx`).then((mod) => mod.default as { [key: string]: (caption?: string, mobileCaption?: string) => React.ReactNode });

    // Only mark direct flow blocks. Nested paragraphs and list items
    // print with their enclosing list, including its outside markers.
    const makeKeys = (baseOffset: number, slotSrc?: string) => () => (root: Root) => {
        for (const node of root.children) {
            if (node.type !== "element" || !/^(p|h[1-6]|[ou]l|hr|blockquote|pre)$/.test(node.tagName)) continue;
            const serialized = JSON.stringify(node, (key, value) => key === "position" ? undefined : value);
            node.properties["data-ink"] = slug + "-" + inkKey(serialized);
            if (editing && node.position?.start?.offset !== undefined && node.position?.end?.offset !== undefined) {
                const start = baseOffset + node.position.start.offset;
                const end = baseOffset + node.position.end.offset;
                node.properties["data-edit-src"] = `${slug}:${start}:${end}`;
                if (slotSrc) node.properties["data-edit-slot"] = slotSrc;
            }
        }
    };

    const renderMarkdownChunk = (chunk: string, baseOffset: number, columns: boolean, keyPrefix: string) => {
        const components: Components = {
            abbr: ({ children, title }) => editing ? (
                <span
                    data-edit-abbr-title={title ?? ""}
                    tabIndex={0}
                    className="underline underline-offset-4 decoration-(--underline-color-inline) decoration-1 opacity-100 hover:opacity-60 transition-all cursor-pointer"
                >
                    {children}
                </span>
            ) : (
                <SafeTooltip title={title ?? ""}>{children}</SafeTooltip>
            ),
            ...(columns && {
                h2: ({ children, node }) => (
                    <SplitHeading
                        ink={String(node?.properties["data-ink"])}
                        editSrc={editing && node?.properties["data-edit-src"] ? String(node.properties["data-edit-src"]) : undefined}
                        editSlot={editing && node?.properties["data-edit-slot"] ? String(node.properties["data-edit-slot"]) : undefined}
                    >
                        {children}
                    </SplitHeading>
                ),
            }),
        };

        if (!editing) {
            return (
                <Markdown key={keyPrefix} rehypePlugins={[rehypeRaw, makeKeys(baseOffset)]} components={components}>
                    {chunk}
                </Markdown>
            );
        }

        // In edit mode, split around HTML comments so comments are never overwritten by slot edits.
        const commentRe = /<!--[\s\S]*?-->/g;
        const pieces: { text: string; offset: number }[] = [];
        let cursor = 0;
        for (const match of chunk.matchAll(commentRe)) {
            const idx = match.index ?? 0;
            if (idx > cursor) pieces.push({ text: chunk.slice(cursor, idx), offset: baseOffset + cursor });
            cursor = idx + match[0].length;
        }
        if (cursor < chunk.length) pieces.push({ text: chunk.slice(cursor), offset: baseOffset + cursor });

        return (
            <Fragment key={keyPrefix}>
                {pieces.map((piece, idx) => {
                    const trimmed = piece.text.trim();
                    if (!trimmed) return null;
                    const lead = piece.text.indexOf(trimmed);
                    const slotStart = piece.offset + lead;
                    const slotEnd = slotStart + trimmed.length;
                    const slotSrc = `${slug}:${slotStart}:${slotEnd}`;
                    return (
                        <Markdown
                            key={`${keyPrefix}-${idx}`}
                            rehypePlugins={[rehypeRaw, makeKeys(piece.offset, slotSrc)]}
                            components={components}
                        >
                            {piece.text}
                        </Markdown>
                    );
                })}
            </Fragment>
        );
    };

    // Column cells render `## Title - detail` headings with SplitHeading.
    const renderFlow = (text: string, baseOffset: number, columns = false) => {
        const parts: React.ReactNode[] = [];
        let cursor = 0;
        let idx = 0;

        while (cursor <= text.length) {
            const figAt = text.indexOf("FIGURE", cursor);
            if (figAt < 0) {
                parts.push(renderMarkdownChunk(text.slice(cursor), baseOffset + cursor, columns, `m-${idx}`));
                break;
            }
            if (figAt > cursor) {
                parts.push(renderMarkdownChunk(text.slice(cursor, figAt), baseOffset + cursor, columns, `m-${idx}`));
            }

            const openParen = text.indexOf("(", figAt + 6);
            const closeParen = openParen >= 0 ? text.indexOf(")", openParen + 1) : -1;
            if (openParen < 0 || closeParen < 0) {
                parts.push(renderMarkdownChunk(text.slice(figAt), baseOffset + figAt, columns, `m-tail-${idx}`));
                break;
            }

            const declRaw = text.slice(openParen + 1, closeParen);
            const declBase = baseOffset + openParen + 1;
            const segments = splitWithOffsets(declRaw, "|", declBase);
            const figureName = segments[0]?.text.trim() ?? "";
            const capSeg = segments[1];
            const mobSeg = segments[2];
            const figureCaption = capSeg?.text.trim() ?? "";
            const figureMobileCaption = mobSeg?.text.trim() ?? "";

            const capSrc = editing && capSeg && figureCaption ? trimmedSpan(slug, capSeg.text, capSeg.offset) : undefined;
            const mobSrc = editing && mobSeg && figureMobileCaption ? trimmedSpan(slug, mobSeg.text, mobSeg.offset) : undefined;

            if (!figures[figureName]) {
                console.log(`[WARNING] Figure "${figureName}" not found in figures.tsx for case study "${slug}".`);
            } else {
                parts.push(
                    <figure
                        key={`f-${idx}`}
                        className="figure-container"
                        data-ink={figureName.startsWith("Pros Cons chart") ? inkKey(figureName) : undefined}
                        {...(editing && capSrc ? { "data-edit-caption-src": capSrc } : {})}
                        {...(editing && mobSrc ? { "data-edit-mobile-caption-src": mobSrc } : {})}
                    >
                        {figures[figureName](figureCaption, figureMobileCaption)}
                    </figure>
                );
            }

            cursor = closeParen + 1;
            idx++;
        }

        return <>{parts}</>;
    };

    return (
        <>
            <div className="case-body">
                <div className="case-rule" data-ink="case-rule" aria-hidden />
                {splitRegions(content).map((region, index) => {
                    if (region.kind === "columns") return <div key={index} className="case-columns">
                        {splitAtHeadings(region.text, /^#{1,6} /gm, region.start).map((cell, cellIndex) => (
                            <div key={cellIndex} className="case-column-cell">{renderFlow(cell.text, cell.start, true)}</div>
                        ))}
                    </div>;
                    if (region.kind === "carousel") {
                        const slides = splitAtHeadings(region.text, /^# /gm, region.start);
                        return (
                            <CaseCarousel
                                key={index}
                                labels={slides.map((s, i) => slideLabel(s.text, i))}
                                tabSubtitles={slides.map((s) => slideSubtitle(s.text))}
                                slides={slides.map((slide) => renderFlow(slide.text, slide.start))}
                            />
                        );
                    }
                    return <Fragment key={index}>{renderFlow(region.text, region.start)}</Fragment>;
                })}
            </div>
            {editing ? (
                <script
                    type="application/json"
                    data-edit-source={slug}
                    dangerouslySetInnerHTML={{ __html: JSON.stringify(content).replace(/</g, "\\u003c") }}
                />
            ) : null}
        </>
    );
}

function splitWithOffsets(raw: string, sep: string, baseOffset: number) {
    const out: { text: string; offset: number }[] = [];
    let at = 0;
    while (true) {
        const next = raw.indexOf(sep, at);
        if (next < 0) {
            out.push({ text: raw.slice(at), offset: baseOffset + at });
            break;
        }
        out.push({ text: raw.slice(at, next), offset: baseOffset + at });
        at = next + sep.length;
    }
    return out;
}

function trimmedSpan(slug: string, raw: string, baseOffset: number): string | undefined {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const lead = raw.indexOf(trimmed);
    const start = baseOffset + lead;
    return `${slug}:${start}:${start + trimmed.length}`;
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

// "Stage 2: Machine-fillable email designs" → "Stage 2", for the carousel's edge strips and tabs.
function slideLabel(text: string, index: number) {
    const raw = text.match(/^#\s+(.+)$/m)?.[1]
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/&lt;(br\s*\/?)&gt;/gi, "<$1>")
        .replace(/\s+/g, " ");
    return raw?.split(":")[0].trim() || `Step ${index + 1}`;
}

// "Stage 2: Machine-fillable email designs" → "Machine-fillable email designs", shown muted under
// the stage label on wider tabs.
function slideSubtitle(text: string) {
    const heading = text.match(/^#\s+(.+)$/m)?.[1]
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/&lt;(br\s*\/?)&gt;/gi, "<$1>")
        .replace(/\s+/g, " ")
        .trim();
    if (!heading || !heading.includes(":")) return "";
    return heading.slice(heading.indexOf(":") + 1).trim();
}

function splitAtHeadings(text: string, heading: RegExp, baseOffset: number) {
    const figureRanges: [number, number][] = [];
    let scan = 0;
    while (scan < text.length) {
        const fig = text.indexOf("FIGURE", scan);
        if (fig < 0) break;
        const open = text.indexOf("(", fig + 6);
        const close = open >= 0 ? text.indexOf(")", open + 1) : -1;
        if (open < 0 || close < 0) break;
        figureRanges.push([open, close]);
        scan = close + 1;
    }
    const inFigure = (pos: number) => figureRanges.some(([s, e]) => pos >= s && pos <= e);
    const headings = [...text.matchAll(heading)].map(match => match.index).filter(pos => !inFigure(pos));
    // Anything before the first heading joins the first cell (or forms its own if it has text).
    const boundaries = headings.length && !text.slice(0, headings[0]).trim() ? [0, ...headings.slice(1)] : [0, ...headings.filter(at => at > 0)];
    return boundaries.map((at, index) => ({
        text: text.slice(at, boundaries[index + 1] ?? text.length),
        start: baseOffset + at,
    }));
}
