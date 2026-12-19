#!/usr/bin/env node
// Repeatable live-print shader coverage audit.
// Prints injectable JS with --js (for `ops browser script`), or runs directly
// against a running server via `ops browser` on /, /case/emails, and /case/cache.

import { execFileSync } from "node:child_process";

export const AUDIT_EXPRESSION = `(() => {
  const SKIP = "[data-page-print-overlay],[data-print-movie],[data-print-halftone-dodge],[data-print-halftone-burn],[data-print-halftone-clamp],[data-print-movie-ink],[data-print-movie-paper],script,style,noscript,.sr-only";
  const isPrintedText = (el) => !!el.closest("[data-ink-ready='live'],[data-live-flip-ready] .rf-flip-card");
  const isRealVisible = (el) => {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n.hasAttribute("inert")) return false;
      const s = getComputedStyle(n);
      if (s.display === "none" || s.visibility === "hidden" || parseFloat(s.opacity) <= 0.01) return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const isTransparent = (color) => {
    if (!color || color === "transparent") return true;
    const m = /rgba?\\(([^)]+)\\)/.exec(color);
    if (m) {
      const parts = m[1].split(/[,\\s/]+/).filter(Boolean);
      return parts.length >= 4 && parseFloat(parts[3]) <= 0.01;
    }
    const ok = /\\/\\s*([\\d.]+)\\s*\\)$/.exec(color);
    if (ok) return parseFloat(ok[1]) <= 0.01;
    return false;
  };
  const isWhite = (color) => {
    if (isTransparent(color)) return true;
    const m = /rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)/.exec(color);
    if (!m) return false;
    return Number(m[1]) >= 250 && Number(m[2]) >= 250 && Number(m[3]) >= 250;
  };

  const unprintedText = [];
  const unprintedSvg = [];
  const unprintedBorders = [];
  const unprintedFills = [];
  const prebakedSprites = [];
  const allowedMedia = [];
  const colourLayers = [];

  const seenText = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const t = node.textContent.trim();
    if (!t) continue;
    const p = node.parentElement;
    if (!p || seenText.has(p)) continue;
    seenText.add(p);
    if (p.closest(SKIP) || !isRealVisible(p)) continue;
    const col = getComputedStyle(p).color;
    if (isTransparent(col)) continue;
    if (!isPrintedText(p)) {
      unprintedText.push((p.tagName + (p.className ? "." + String(p.className).slice(0, 28) : "")) + " | " + t.slice(0, 40));
    }
  }

  for (const el of document.querySelectorAll("body *")) {
    if (el.closest(SKIP) || !isRealVisible(el)) continue;
    const s = getComputedStyle(el);

    if (el.tagName === "svg") {
      if (!el.closest("[data-ink-ready='live']") && el.dataset.liveSvgReady !== "1") {
        unprintedSvg.push((el.getAttribute("class") || "svg").slice(0, 48));
      }
      continue;
    }
    if (el.tagName === "IMG" || el.tagName === "VIDEO") {
      const src = el.getAttribute("src") || el.currentSrc || "";
      if (el.closest(".printer-art-stack,[data-ink-ready='live']") || el.closest(".case-image,.case-video,[data-home-page]")) {
        allowedMedia.push(el.tagName + " " + src.slice(-40));
      }
      // Fall through so borders on <img> are still checked.
    }
    if (el.matches(".case-video-time-ink")) {
      prebakedSprites.push("clock-glyphs");
    }

    const inPrinted = !!el.closest("[data-ink-ready='live'],[data-live-frame-ready='live']");
    const hasBorder = [
      [s.borderTopWidth, s.borderTopStyle, s.borderTopColor],
      [s.borderRightWidth, s.borderRightStyle, s.borderRightColor],
      [s.borderBottomWidth, s.borderBottomStyle, s.borderBottomColor],
      [s.borderLeftWidth, s.borderLeftStyle, s.borderLeftColor],
    ].some(([w, st, c]) => parseFloat(w) > 0 && st !== "none" && !isTransparent(c));
    if (hasBorder && !inPrinted && el.dataset.liveBorderHidden !== "1") {
      unprintedBorders.push(el.tagName + "." + String(el.className || "").slice(0, 40));
    }

    if (el.tagName !== "BODY" && !el.closest("[data-print-glass],.ink-window,[data-live-rail-ready='1'],[data-live-flip-ready] .rf-flip-card") && !inPrinted) {
      if (!isWhite(s.backgroundColor)) {
        unprintedFills.push(el.tagName + "." + String(el.className || "").slice(0, 40) + " " + s.backgroundColor);
      }
    }
  }

  for (const c of document.querySelectorAll(".case-video-colour:not([data-ink-only]),.ink-colour:not([data-ink-only])")) {
    if (isRealVisible(c)) colourLayers.push(String(c.className).slice(0, 32));
  }
  const inkOnlyColours = Array.from(document.querySelectorAll(".case-video-colour[data-ink-only],.ink-colour[data-ink-only]"))
    .filter((c) => isRealVisible(c) && getComputedStyle(c).mixBlendMode !== "multiply" && parseFloat(getComputedStyle(c).opacity) > 0.01);

  const unprintedTotal = unprintedText.length + unprintedSvg.length + unprintedBorders.length + unprintedFills.length + prebakedSprites.length;
  return {
    path: location.pathname,
    printGl: document.documentElement.getAttribute("data-print-gl"),
    unprintedTotal,
    counts: {
      text: unprintedText.length,
      svg: unprintedSvg.length,
      borders: unprintedBorders.length,
      fills: unprintedFills.length,
      prebakedSprites: prebakedSprites.length,
      allowedMedia: allowedMedia.length,
      colourLayers: colourLayers.length,
      inkOnlyColourLeaks: inkOnlyColours.length,
      inkReady: document.querySelectorAll("[data-ink-ready='live']").length,
      svgOverlays: document.querySelectorAll("[data-print-svg]").length,
      frameReady: document.querySelectorAll("[data-live-frame-ready='live'],[data-live-border-hidden='1']").length,
      railReady: document.querySelectorAll("[data-live-rail-ready='1']").length,
      flipReady: document.querySelectorAll("[data-live-flip-ready='1']").length,
    },
    unprintedText: unprintedText.slice(0, 20),
    unprintedSvg: unprintedSvg.slice(0, 20),
    unprintedBorders: unprintedBorders.slice(0, 20),
    unprintedFills: unprintedFills.slice(0, 20),
  };
})()`;

const args = process.argv.slice(2);
if (args.includes("--js")) {
    process.stdout.write(AUDIT_EXPRESSION + "\n");
    process.exit(0);
}

const argVal = (flag, fallback) => {
    const idx = args.indexOf(flag);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
};

const base = argVal("--url", "http://127.0.0.1:4360").replace(/\/$/, "");
const engine = argVal("--engine", "chromium");
const viewport = argVal("--viewport", "1440x900");
const tabs = argVal("--tabs", `audit-${engine}-${viewport.replace("x", "")}`);
const routes = ["/", "/case/emails", "/case/cache"];

function ops(cmdArgs) {
    return execFileSync("ops", ["browser", ...cmdArgs], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }).trim();
}

let failed = false;
try {
    for (const route of routes) {
        ops(["open", `${base}${route}?print=on`, "--tabs", tabs, "--engine", engine, "--viewport", viewport, "--dpr", "2", "--lifecycle", "keep-open"]);
        ops(["wait", "1800", "--tabs", tabs]);
        ops(["script", "--tabs", tabs, `(async () => {
            const h = document.documentElement.scrollHeight;
            for (let y = 0; y <= h; y += 600) {
                window.scrollTo({ top: y, behavior: "instant" });
                await new Promise(r => setTimeout(r, 220));
            }
            await new Promise(r => setTimeout(r, 900));
            window.scrollTo({ top: 0, behavior: "instant" });
            await new Promise(r => setTimeout(r, 300));
            return "ok";
        })()`]);
        const raw = ops(["script", "--tabs", tabs, `JSON.stringify(${AUDIT_EXPRESSION})`]);
        const parsed = JSON.parse(JSON.parse(raw).result);
        console.log(JSON.stringify(parsed, null, 2));
        if (parsed.unprintedTotal > 0 || parsed.counts.inkOnlyColourLeaks > 0) failed = true;
    }
} finally {
    try { ops(["close", "--tabs", tabs]); } catch { /* ignore */ }
}
process.exit(failed ? 1 : 0);
