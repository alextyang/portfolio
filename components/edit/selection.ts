// Marquee geometry, hit testing, auto-scroll, and selectable element discovery.
// Pure functions have zero browser globals so they run in Node tests.

export interface BoxRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function normalizeRect(ax: number, ay: number, bx: number, by: number): BoxRect {
  return {
    left: Math.min(ax, bx),
    top: Math.min(ay, by),
    right: Math.max(ax, bx),
    bottom: Math.max(ay, by),
  };
}

export function rectsIntersect(a: BoxRect, b: BoxRect): boolean {
  return !(b.right < a.left || b.left > a.right || b.bottom < a.top || b.top > a.bottom);
}

export function hitTestBoxes<T extends { rect: BoxRect }>(marquee: BoxRect, items: readonly T[]): T[] {
  const out: T[] = [];
  for (const item of items) {
    if (rectsIntersect(marquee, item.rect)) out.push(item);
  }
  return out;
}

export function computeAutoScrollDelta(
  clientY: number,
  viewportHeight: number,
  edgeSize = 56,
  maxStep = 18,
): number {
  if (viewportHeight <= 0 || edgeSize <= 0) return 0;
  if (clientY < edgeSize) {
    const ratio = Math.min(1, Math.max(0, (edgeSize - clientY) / edgeSize));
    return -Math.ceil(ratio * maxStep);
  }
  if (clientY > viewportHeight - edgeSize) {
    const ratio = Math.min(1, Math.max(0, (clientY - (viewportHeight - edgeSize)) / edgeSize));
    return Math.ceil(ratio * maxStep);
  }
  return 0;
}

export function mergeSelectionIds(
  existing: readonly string[],
  hit: readonly string[],
  additive: boolean,
): string[] {
  if (!additive) return Array.from(new Set(hit));
  const out = new Set(existing);
  for (const id of hit) out.add(id);
  return Array.from(out);
}

export function toggleSelectionId(existing: readonly string[], target: string): string[] {
  if (existing.includes(target)) return existing.filter((id) => id !== target);
  return [...existing, target];
}

// ---------- Browser DOM helpers below ----------

// Smallest meaningful units: paragraph, list item, heading, caption, label, picture, video, poster, button, divider.
const ATOMIC_MEDIA_SELECTOR = "[data-print-poster], [data-glyph-poster], .case-image, .case-video";
const SELECTABLE_CANDIDATE_SELECTOR = [
  "[data-print-poster]",
  "[data-glyph-poster]",
  ".case-image",
  ".case-video",
  "img",
  "video",
  "p",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  ".case-caption",
  "figcaption",
  "blockquote",
  "pre",
  "button",
  "hr",
  ".case-rule",
  "label",
  "a",
  "table",
  ".rf-chart",
  ".cf-flow",
].join(", ");

const TEXT_CONTAINER_SELECTOR = "p, li, h1, h2, h3, h4, h5, h6, .case-caption, figcaption, blockquote, pre, td, th";

export function isElementVisibleForSelection(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.closest("[data-edit-ui]")) return false;
  if (el.closest(".case-carousel-slide.is-inactive, .ink-parked, [aria-hidden='true']")) return false;
  if (el.closest("[data-print-defs]")) return false;

  const rect = el.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return false;

  let cur: HTMLElement | null = el;
  while (cur && cur !== document.documentElement) {
    const style = window.getComputedStyle(cur);
    if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) < 0.05) {
      return false;
    }
    if ((style.overflow === "hidden" || style.overflowY === "hidden" || style.overflow === "clip") && cur.getBoundingClientRect().height < 2) {
      return false;
    }
    // Exclude fixed full-screen background videos/overlays (e.g. homepage video loop).
    if (cur === el && style.position === "fixed") return false;
    cur = cur.parentElement;
  }
  return true;
}

function isAtomicSelectable(el: HTMLElement): boolean {
  const tag = el.tagName.toLowerCase();

  // Exclude internal elements inside atomic media units (e.g. hidden print <img> inside [data-print-poster]).
  const atomicMediaAncestor = el.parentElement?.closest(ATOMIC_MEDIA_SELECTOR);
  if (atomicMediaAncestor && atomicMediaAncestor !== el) return false;

  // Exclude internal elements inside buttons (e.g. spans/images inside .printer-switch or tabs).
  const btnAncestor = el.parentElement?.closest("button");
  if (btnAncestor && btnAncestor !== el) return false;

  // Exclude video transport control buttons (keep the .case-video unit whole).
  if (el.closest(".case-video-controls")) return false;

  // Exclude poster link wrappers (`<a>` that wraps poster + caption); their poster and caption heading/paragraph are separate units.
  if (tag === "a") {
    if (el.querySelector("[data-print-poster], [data-glyph-poster], h1, h2, h3, p")) return false;
    if (el.closest(TEXT_CONTAINER_SELECTOR)) return false;
  }

  // Exclude inner elements inside a caption or dual-caption wrapper when dual caption is present.
  if (el.classList.contains("case-caption") && el.hasAttribute("data-edit-dual-caption")) {
    return true;
  }

  // Exclude <img> inside <button> or background containers.
  if (tag === "img" && el.closest("button, [data-print-poster], .case-image")) return false;
  if (tag === "video" && el.closest(".case-video")) return false;

  // Exclude blockquote wrapper if it directly contains paragraphs (select the paragraphs instead).
  if (tag === "blockquote" && el.querySelector("p")) return false;

  // Exclude label inside Mantine segmented control? Keep segmented tabs selectable as buttons/labels.
  // Exclude figcaption if already .case-caption (handled once).
  // Exclude empty decorative paragraphs unless divider.
  if (tag === "p" && !(el.textContent ?? "").trim() && !el.querySelector("img, video")) return false;

  return true;
}

export function collectSelectableElements(root: ParentNode = document.body): HTMLElement[] {
  const raw = Array.from(root.querySelectorAll<HTMLElement>(SELECTABLE_CANDIDATE_SELECTOR));
  const filtered = raw.filter((el) => isAtomicSelectable(el) && isElementVisibleForSelection(el));

  // Deduplicate nested candidates:
  // - Keep atomic media ([data-print-poster], .case-image, .case-video) and text blocks (p, li, h1-h6, .case-caption) whole.
  // - If a container like .rf-chart or .cf-flow or table contains smaller selectable text units? Actually charts/diagrams/tables are best treated as a single visual unit unless user specifically Shift-clicks a label.
  const atomicSet = new Set(filtered);
  return filtered.filter((el) => {
    let parent = el.parentElement;
    while (parent && parent !== document.body) {
      if (atomicSet.has(parent)) {
        // Parent is already a selected atomic unit (e.g., p containing a, button containing span, .rf-chart containing p/label, table containing p).
        return false;
      }
      parent = parent.parentElement;
    }
    return true;
  });
}

export function findSelectableElementAt(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  if (target.closest("[data-edit-ui]")) return null;

  const selectable = collectSelectableElements();
  const set = new Set<Element>(selectable);

  let cur: Element | null = target;
  while (cur && cur !== document.body) {
    if (set.has(cur)) return cur as HTMLElement;
    cur = cur.parentElement;
  }
  return null;
}

export function isMediaOrNonTextTarget(target: Element): boolean {
  if (target.closest("[data-print-poster], [data-glyph-poster], .case-image, .case-video, .case-rule, hr")) {
    return true;
  }
  const tag = target.tagName.toLowerCase();
  return tag === "img" || tag === "video" || tag === "canvas" || tag === "hr";
}

// Determine whether (clientX, clientY) lies directly over text (or inside a text line box)
// so native caret placement and text drag selection are never disrupted.
export function isPointerOverText(clientX: number, clientY: number, target: Element): boolean {
  if (isMediaOrNonTextTarget(target)) return false;

  const textBlock = target.closest(
    "p, li, h1, h2, h3, h4, h5, h6, .case-caption, figcaption, blockquote, pre, td, th, [data-edit-field]",
  );
  if (!textBlock) return false;

  // Check vertical bounds of actual text lines inside this text block.
  // If pointer Y is inside a line of text and X is inside the block's text rect (or to the right of a short line
  // inside the block for caret placement), treat as text so typing/caret/text-drag works normally.
  const pad = 4;
  const walker = document.createTreeWalker(textBlock, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode() as Text | null;
  while (node) {
    if ((node.nodeValue ?? "").trim().length > 0) {
      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = range.getClientRects();
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        if (
          clientX >= r.left - pad &&
          clientX <= r.right + pad &&
          clientY >= r.top - pad &&
          clientY <= r.bottom + pad
        ) {
          return true;
        }
      }
    }
    node = walker.nextNode() as Text | null;
  }

  // Also check if target itself is an editable empty block (e.g., <p><br></p>) with pointer directly inside its rect.
  if (
    textBlock.hasAttribute("data-edit-field") ||
    textBlock.hasAttribute("data-edit-field-owner") ||
    textBlock.closest("[data-edit-doc]")
  ) {
    const r = textBlock.getBoundingClientRect();
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      // Allow clicking/dragging inside the block's box (e.g. end of line) to behave natively,
      // while clicking outside the block (margins / gaps between blocks) starts marquee.
      return true;
    }
  }

  return false;
}

export function getElementDocRect(el: HTMLElement): BoxRect {
  const r = el.getBoundingClientRect();
  return {
    left: r.left + window.scrollX,
    top: r.top + window.scrollY,
    right: r.right + window.scrollX,
    bottom: r.bottom + window.scrollY,
  };
}
