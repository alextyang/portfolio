// npm run bake:print. No network dependencies beyond installed packages and
// Playwright WebKit. Stage only stage.json's files, never an entire old out/.
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { bakePlates } from "./bake-state-plates.mjs";
import sharp from "sharp";
import { chromium, webkit } from "playwright-core";
import { layoutCSS, widths } from "./print-widths.mjs";

const dist = "out/print-atoms";
const hash = b => createHash("sha256").update(b).digest("hex");
const write = (file, object) => writeFile(file, JSON.stringify(object, null, 2) + "\n");
const routes = ["/", "/?p=resume", "/?p=contact", "/case/emails", "/case/cache"];
const sizes = new Map(), files = new Map(), encodings = new Map();
const summary = {};
const fonts = {};
for (const file of (await readdir("app/fonts")).sort()) {
    if (/\.(ttf|woff2)$/.test(file)) fonts[file] = hash(await readFile("app/fonts/" + file));
}
await mkdir(dist, { recursive: true });
await writeFile("components/print/widths.css", layoutCSS);

async function encode(png) {
    const raw = Buffer.from(png, "base64");
    const key = hash(raw);
    if (encodings.has(key)) return encodings.get(key);
    const bytes = await sharp(raw).webp({ lossless: true, effort: 4 }).toBuffer();
    const sha256 = hash(bytes);
    const filename = sha256 + ".webp";
    if (!files.has(filename)) {
        files.set(filename, { filename, sha256, bytes: bytes.length });
        await writeFile(dist + "/" + filename, bytes);
    }
    encodings.set(key, filename);
    return filename;
}

// WebKit has no CDP CSS domain. Use the same style rules there via a
// bake-only attribute, without dispatching synthetic input or changing focus.
const targets = "[data-ink-action], .mantine-SegmentedControl-label, [data-ink] a, [data-ink] .cursor-pointer";
async function forcePseudoState(page, session, state) {
    if (!session) {
        await page.locator(targets).evaluateAll((nodes, value) => {
            for (const node of nodes) node.setAttribute("data-force-ink", value);
        }, state);
        return;
    }
    const { root } = await session.send("DOM.getDocument");
    const { nodeIds } = await session.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector: targets });
    await Promise.all(nodeIds.map(nodeId =>
        session.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [state] })));
}

const sources = new Map();
const sheets = new Map();
const slides = {};
const states = new Set();
async function collect(browser, origin, route) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    page.on("console", m => { if (m.type() === "error") console.error(m.text()); });
    page.on("pageerror", e => console.error(route, e));
    await page.route("**/*", request => {
        const req = request.request();
        if (req.resourceType() === "media") return request.fulfill({ status: 204 });
        if (!req.url().startsWith(origin + "/")) return request.abort();
        return request.continue();
    });
    await page.goto(origin + route, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof window.bakeAtoms === "function" ||
        !document.documentElement.hasAttribute("data-print"), null, { timeout: 15000 });
    if (!await page.evaluate(() => typeof window.bakeAtoms === "function")) {
        throw Error("No live WebGL context for the print bake; run on a GPU host");
    }
    await page.evaluate(async () => {
        for (const el of document.querySelectorAll("[data-print-poster] img")) el.loading = "eager";
        await Promise.all([...document.fonts].map(f => f.load()));
        const toggles = [...document.querySelectorAll(".case-disclosure-toggle[aria-expanded='false']")];
        for (const toggle of toggles) { toggle.click(); toggle.blur(); }
    });
    if (await page.locator(".case-disclosure").count()) {
        await page.waitForFunction(
            () => document.querySelectorAll(".case-disclosure:not(.is-settled)").length === 0,
            null,
            { timeout: 5000 },
        );
    }
    const session = chrome ? await page.context().newCDPSession(page) : null;
    if (session) {
        await session.send("DOM.enable");
        await session.send("CSS.enable");
    }
    const sheet = route.startsWith("/case/") ? route.split("/").pop() : "home";
    const results = summary[route] = {};
    const requested = new Map(widths.map(w => [w, new Set()]));
    for (const state of ["", "hover", "focus-visible"]) {
        if (state) await forcePseudoState(page, session, state);
        for (const w of widths) {
            await page.setViewportSize({ width: w, height: 900 });
            const { atoms, media } = await page.evaluate(async state => {
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                const media = state ? [] : [...document.querySelectorAll("img[data-figure-src]")].map(el => ({
                    src: el.dataset.figureSrc, tone: el.dataset.printFigure,
                    width: Number(el.getAttribute("width")), height: Number(el.getAttribute("height")),
                    fit: el.closest(".case-carousel-slide") ?
                        Math.round((el.getBoundingClientRect().width - 2 * parseFloat(getComputedStyle(el).borderLeftWidth)) * 2) : 0,
                }));
                return { atoms: await window.bakeAtoms(state), media };
            }, state);
            if (!atoms.length) throw Error("No atoms on " + route + " " + state);
            for (const { src, tone, width, height, fit } of media) {
                const source = sources.get(src) ?? { width, height, tone, fits: new Set() };
                if (width !== source.width || height !== source.height || tone !== source.tone) throw Error("Conflicting source " + src);
                if (fit) source.fits.add(fit);
                sources.set(src, source);
            }
            if (!state) results[w] = { atoms: atoms.length, bytes: 0 };
            const outputs = await Promise.all(atoms.map(async a => ({ ...a, file: await encode(a.png) })));
            for (const { key, box, text, file, slide, link, line } of outputs) {
                if (!sheets.has(key)) sheets.set(key, new Set());
                sheets.get(key).add(sheet);
                if (slide != null) {
                    const group = slides[route] ??= {};
                    (group[slide] ??= new Set()).add(key);
                }
                const list = sizes.get(key) ?? new Map();
                const record = list.get(w) ?? { box, text, file, lines: [] };
                if (link == null && (String(box) !== String(record.box) || text !== record.text)) {
                    throw Error("Conflicting geometry " + key + " at " + w + " on " + route + ": " + record.box + " vs " + box);
                }
                if (state && link != null) {
                    let fragment = record.lines.find(item => item.link === link && item.line === line);
                    if (!fragment) {
                        fragment = { link, line, box };
                        record.lines.push(fragment);
                    }
                    if (String(fragment.box) !== String(box)) throw Error("Link geometry changed for " + key);
                    fragment[state] ??= file;
                } else if (state) record[state] ??= file;
                list.set(w, record);
                sizes.set(key, list);
                requested.get(w).add(file);
                if (state || slide != null || key.startsWith("intro-")) states.add(file);
            }
            results[w].bytes = [...requested.get(w)].reduce((sum, name) => sum + files.get(name).bytes, 0);
            console.log(route, state || "rest", w, results[w], files.size, "unique");
        }
    }
    await page.close();
}

const url = file => 'url("$(print-base)/' + file + '")';
function generate(plates) {
    const css = { home: [], emails: [], cache: [], common: [] };
    const atoms = {}, used = new Set();
    function keep(file) {
        if (!files.has(file)) throw Error("Missing variant " + file);
        used.add(file);
        return url(file);
    }
    const rule = (sheet, w, selector, body) => css[sheet].push(
        `@media(min-width:${w}px){[${selector}]{${body}}}`);
    for (const key of [...sizes.keys()].sort()) {
        const boxes = sizes.get(key);
        const memberships = sheets.get(key);
        const sheet = memberships.size > 1 ? "common" : [...memberships][0];
        const entries = atoms[key] = [];
        let last;
        for (const width of widths) {
            const row = boxes.get(width);
            if (!row) throw Error(`Missing layout ${width} for ${key}`);
            if (JSON.stringify(row) === last) continue;
            last = JSON.stringify(row);
            const { box: [w, h], text, file, hover, "focus-visible": focus, lines } = row;
            const entry = [width, w, h, text, file];
            // A leading digit can turn a hash like 1e6j7i9 into a CSS
            // dimension that the production minifier rewrites as 1000000j7i9.
            let body = `--ink-box:${w} ${h} k${text};--ink-image:${keep(file)}`;
            if (hover || lines.length) {
                entry.push({ hover, focus, lines });
                if (hover) body += ";--ink-over:" + keep(hover) + (focus === hover ? "" : ";--ink-focus:" + keep(focus));
                if (lines.length) body += ";--ink-lines:" + lines.map(line => {
                    const over = keep(line.hover), focus = keep(line["focus-visible"]);
                    return [line.link, line.line, ...line.box, over, ...(focus === over ? [] : [focus])].join(" ");
                }).join(",");
            }
            entries.push(entry);
            // app/page.tsx imports only atoms-home.css (not atoms.css), so mirror
            // shared keys used by the homepage (e.g. footer-print-on) into home.
            const targets = sheet === "common" && memberships.has("home") ? ["common", "home"] : [sheet];
            for (const target of targets) rule(target, width, `data-ink="${key}"`, body);
        }
    }
    for (const [src, { tone, slides }] of Object.entries(plates)) {
        const sheet = src.split("/")[2];
        const selector = `data-figure-src="${src}"][data-print-figure="${tone}"`;
        // A carousel's media can have a different measure from its copy.
        // Select by actual raster width, not by the text breakpoint.
        for (const [width, height, name] of Object.values(slides)) {
            css[sheet].push(`[${selector}]{--slide-${width}:${height} ${keep(name)}}`);
            states.add(name);
        }
    }
    return { atoms, css, used };
}

process.env.NEXT_PUBLIC_BAKE_PRINT = "1";
process.env.PRINT_ATOM_BASE = "";
if (!process.argv.includes("--built")) execFileSync("npm", ["run", "build"], { stdio: "inherit" });
const probe = createServer();
await new Promise(resolve => probe.listen(0, "127.0.0.1", resolve));
const port = String(probe.address().port);
await new Promise(resolve => probe.close(resolve));
const origin = "http://127.0.0.1:" + port;
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", port], { stdio: "inherit" });
const chrome = process.argv.includes("--chrome");
try {
    for (let i = 0; i <= 60; i++) {
        if (i === 60 || server.exitCode !== null) throw Error("Production did not start");
        if (await fetch(origin).then(r => r.ok, () => false)) break;
        await new Promise(resolve => setTimeout(resolve, 250));
    }
    const browser = chrome ? await chromium.launch({ channel: "chrome", args: ["--enable-gpu"] }) : await webkit.launch();
    let plates;
    try {
        for (const route of routes) await collect(browser, origin, route);
        plates = await bakePlates(browser, sources, encode);
    } finally {
        await browser.close();
    }
    const { atoms, css, used } = generate(plates);
    const list = [...files.values()].filter(f => used.has(f.filename)).sort((a,b) => a.filename.localeCompare(b.filename));
    const bytes = list.reduce((sum, f) => sum + f.bytes, 0);
    const interactive = list.filter(f => states.has(f.filename));
    const total = { keys: sizes.size, files: list.length, bytes,
        interactive: interactive.length, interactiveBytes: interactive.reduce((sum, f) => sum + f.bytes, 0) };
    const carousel = JSON.parse(JSON.stringify(slides, (_, v) => v instanceof Set ? [...v] : v));
    await write(dist + "/stage.json", { total, summary, files: list });
    await write("components/print/atoms.json", {
        browser: chrome ? "chrome" : "webkit", fonts, widths, total,
        columns: ["minWidth", "width", "height", "textHash", "filename", "states?"], atoms, carousel, plates,
        routes: Object.fromEntries([...sheets].map(([key, pages]) => [key, [...pages]])),
    });
    for (const [name, rules] of Object.entries(css)) {
        const suffix = name === "common" ? "" : "-" + name;
        await writeFile("components/print/atoms" + suffix + ".css",
            "/* Generated by npm run bake:print: " + name + ". */\n" + rules.join("\n") + "\n");
    }
    console.log(total);
} finally {
    server.kill();
}
