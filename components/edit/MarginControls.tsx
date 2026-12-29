"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DomEditorController } from "./domEditor";

export const PRINTER_NOTES = [
  { id: "footer:printer-note:hardware", original: "Print mode needs hardware graphics", source: "siteFooter:note:hardware" },
  { id: "footer:printer-note:slow", original: "Print mode turned off (device too slow)", source: "printEngine:note:slow" },
  { id: "footer:printer-note:lost", original: "Print mode turned off (graphics context lost)", source: "livePrinter:note:lost" },
  { id: "footer:printer-note:error", original: "Print mode turned off (graphics error)", source: "livePrinter:note:error" },
] as const;

interface MarginItem {
  key: string;
  kind: "rotate" | "popup";
  target: HTMLElement;
  top: number;
  left: number;
  tucked: boolean;
  countText?: string;
  title: string;
  open?: boolean;
  onClick: () => void;
}

interface ActivePopup {
  kind: "abbr" | "printer-notes" | "disclosure";
  key: string;
  anchor: HTMLElement;
  top: number;
  left: number;
}

function RotateIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="square" strokeLinejoin="round" aria-hidden="true">
      <path d="M13 8a5 5 0 1 1-1.5-3.5" />
      <path d="M13 2.5v3h-3" />
    </svg>
  );
}

function PopupIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="square" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.25" y="3" width="11.5" height="8.5" rx="1.25" />
      <path d="M5.5 13.25h5" />
    </svg>
  );
}

function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return false;
  if (el.closest(".case-carousel-slide.is-inactive, .ink-parked, [aria-hidden='true']")) return false;
  const style = window.getComputedStyle(el);
  return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0.05;
}

function measurePosition(target: HTMLElement, isRotate: boolean): { top: number; left: number; tucked: boolean } {
  const rect = target.getBoundingClientRect();
  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  const vw = document.documentElement.clientWidth;
  const estWidth = isRotate ? 46 : 28;
  const estHeight = 24;
  const gap = 12;

  // If the space immediately to the right belongs to a sibling column (e.g. left cell in
  // two-column layout at phone/tablet width), tuck inside this column instead of covering it.
  const multiCol = target.closest<HTMLElement>(".case-columns, .case-pair, .case-gallery");
  const blockedBySiblingCol = multiCol ? rect.right < multiCol.getBoundingClientRect().right - 16 : false;

  // Prefer the right margin, just outside the element's real right edge.
  if (!blockedBySiblingCol && rect.right + gap + estWidth + 8 <= vw) {
    return {
      top: Math.round(rect.top + scrollY + Math.min(2, Math.max(0, (rect.height - estHeight) / 2))),
      left: Math.round(rect.right + scrollX + gap),
      tucked: false,
    };
  }

  // Narrow viewport or left column: tuck cleanly above the element's top-right edge so it never covers text.
  const tuckedLeft = Math.max(8, Math.min(rect.right, vw - 8) - estWidth);
  const tuckedTop = Math.max(8, rect.top + scrollY - estHeight - 3);
  return {
    top: Math.round(tuckedTop),
    left: Math.round(tuckedLeft + scrollX),
    tucked: true,
  };
}

export function MarginControls({
  layoutTick,
  editorRef,
  externalPopupReq,
  onClearExternalPopupReq,
}: {
  layoutTick: number;
  editorRef: React.RefObject<DomEditorController | null>;
  externalPopupReq: { kind: "abbr" | "printer-notes"; target: HTMLElement | null } | null;
  onClearExternalPopupReq: () => void;
}) {
  const [items, setItems] = useState<MarginItem[]>([]);
  const [popup, setPopup] = useState<ActivePopup | null>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const popupStateRef = useRef<ActivePopup | null>(null);
  const recomputeRef = useRef<() => void>(() => {});

  useEffect(() => {
    popupStateRef.current = popup;
  }, [popup]);

  const closePopup = useCallback(() => {
    const current = popupStateRef.current;
    if (current?.kind === "disclosure") {
      current.anchor.dispatchEvent(new CustomEvent("edit:disclosure", { detail: { open: false } }));
    }
    setPopup(null);
  }, []);

  const recompute = useCallback(() => {
    const scheduleRecompute = () => recomputeRef.current();
    const found: MarginItem[] = [];
    const currentPopup = popupStateRef.current;

    // 1. Homepage header panels (Intro / Resume / Contact)
    const headerContainer = document.querySelector<HTMLElement>("[data-edit-subpage]");
    if (headerContainer && isElementVisible(headerContainer)) {
      const nameEl = headerContainer.querySelector<HTMLElement>('h2[data-ink="name"]') ?? headerContainer;
      const states: Array<"intro" | "resume" | "contact"> = ["intro", "resume", "contact"];
      const cur = (headerContainer.getAttribute("data-edit-subpage") as "intro" | "resume" | "contact") || "intro";
      const idx = Math.max(0, states.indexOf(cur));
      const nextIdx = (idx + 1) % states.length;
      const labels = ["Intro", "Resume", "Contact"];
      const pos = measurePosition(nameEl, true);
      found.push({
        key: "header-subpage",
        kind: "rotate",
        target: nameEl,
        ...pos,
        countText: `${idx + 1}/${states.length}`,
        title: `Show ${labels[nextIdx]} (${nextIdx + 1} of ${states.length})`,
        onClick: () => {
          const nextState = states[nextIdx];
          window.dispatchEvent(
            new CustomEvent("edit:subpage", {
              detail: { subPage: nextState === "intro" ? null : nextState },
            }),
          );
          window.requestAnimationFrame(() => window.requestAnimationFrame(scheduleRecompute));
        },
      });
    }

    // 2. Homepage intro rotating phrases (only when intro is active, never while Resume or Contact is open)
    const subPageState = headerContainer?.getAttribute("data-edit-subpage") || "intro";
    const phraseWrap = document.querySelector<HTMLElement>("[data-edit-phrases]");
    if (subPageState === "intro" && phraseWrap && isElementVisible(phraseWrap)) {
      const total = Number(phraseWrap.dataset.editPhrases ?? "0");
      const active = Number(phraseWrap.dataset.editPhraseActive ?? "0");
      if (total > 1) {
        const nextIdx = (active + 1) % total;
        const anchor = phraseWrap.closest<HTMLElement>("p") ?? phraseWrap;
        const pos = measurePosition(anchor, true);
        found.push({
          key: "intro-phrases",
          kind: "rotate",
          target: anchor,
          ...pos,
          countText: `${active + 1}/${total}`,
          title: `Next phrase (${nextIdx + 1} of ${total})`,
          onClick: () => {
            window.dispatchEvent(new CustomEvent("edit:phrase", { detail: { index: nextIdx } }));
            window.requestAnimationFrame(scheduleRecompute);
          },
        });
      }
    }

    // 3. Case study carousel stages
    document.querySelectorAll<HTMLElement>(".case-carousel[data-edit-carousel-count]").forEach((carousel, cIdx) => {
      if (!isElementVisible(carousel)) return;
      const total = Number(carousel.getAttribute("data-edit-carousel-count") ?? "0");
      const active = Number(carousel.getAttribute("data-edit-carousel-active") ?? "0");
      if (total <= 1) return;
      const nextIdx = (active + 1) % total;
      const anchor = carousel.querySelector<HTMLElement>(".case-carousel-tabs") ?? carousel;
      const pos = measurePosition(anchor, true);
      found.push({
        key: `carousel-${cIdx}`,
        kind: "rotate",
        target: anchor,
        ...pos,
        countText: `${active + 1}/${total}`,
        title: `Next stage (${nextIdx + 1} of ${total})`,
        onClick: () => {
          carousel.dispatchEvent(new CustomEvent("edit:carousel", { detail: { index: nextIdx } }));
          window.requestAnimationFrame(() => window.requestAnimationFrame(scheduleRecompute));
        },
      });
    });

    // 4. SegmentedContent tabs
    document.querySelectorAll<HTMLElement>("[data-edit-segmented-count]").forEach((seg, sIdx) => {
      if (!isElementVisible(seg)) return;
      const total = Number(seg.getAttribute("data-edit-segmented-count") ?? "0");
      const active = Number(seg.getAttribute("data-edit-segmented-active") ?? "0");
      if (total <= 1) return;
      const nextIdx = (active + 1) % total;
      const anchor = seg.querySelector<HTMLElement>(".mantine-SegmentedControl-root") ?? seg;
      const pos = measurePosition(anchor, true);
      found.push({
        key: `segmented-${sIdx}`,
        kind: "rotate",
        target: anchor,
        ...pos,
        countText: `${active + 1}/${total}`,
        title: `Next tab (${nextIdx + 1} of ${total})`,
        onClick: () => {
          seg.dispatchEvent(new CustomEvent("edit:segmented", { detail: { index: nextIdx } }));
          window.requestAnimationFrame(() => window.requestAnimationFrame(scheduleRecompute));
        },
      });
    });

    // 5. Desktop / phone dual captions
    document.querySelectorAll<HTMLElement>("[data-edit-dual-caption]").forEach((cap, idx) => {
      if (!isElementVisible(cap)) return;
      const explicit = cap.getAttribute("data-edit-caption-view") as "desktop" | "mobile" | null;
      const desktopDefault = window.matchMedia("(min-width: 1024px)").matches;
      const current: "desktop" | "mobile" = explicit ?? (desktopDefault ? "desktop" : "mobile");
      const next: "desktop" | "mobile" = current === "desktop" ? "mobile" : "desktop";
      const pos = measurePosition(cap, true);
      found.push({
        key: `dual-caption-${idx}`,
        kind: "rotate",
        target: cap,
        ...pos,
        countText: current === "desktop" ? "1/2" : "2/2",
        title: next === "mobile" ? "Phone caption (2 of 2)" : "Desktop caption (1 of 2)",
        onClick: () => {
          cap.setAttribute("data-edit-caption-view", next);
          scheduleRecompute();
        },
      });
    });

    // 6. <abbr> tooltips
    document.querySelectorAll<HTMLElement>("[data-edit-abbr-title]").forEach((abbr, idx) => {
      if (!isElementVisible(abbr)) return;
      const anchorBlock = abbr.closest<HTMLElement>("p, li, h1, h2, h3, h4, h5, h6, figcaption") ?? abbr;
      const pos = measurePosition(anchorBlock, false);
      const key = `abbr-${idx}`;
      const isOpen = currentPopup?.kind === "abbr" && currentPopup.anchor === abbr;
      found.push({
        key,
        kind: "popup",
        target: abbr,
        ...pos,
        open: isOpen,
        title: isOpen ? "Close tooltip" : `Edit tooltip for "${(abbr.textContent ?? "").trim()}"`,
        onClick: () => {
          if (popupStateRef.current?.kind === "abbr" && popupStateRef.current.anchor === abbr) {
            setPopup(null);
            return;
          }
          const r = abbr.getBoundingClientRect();
          const vw = document.documentElement.clientWidth;
          const left = Math.max(12, Math.min(r.left + window.scrollX, vw - 372));
          setPopup({
            kind: "abbr",
            key,
            anchor: abbr,
            top: Math.round(r.bottom + window.scrollY + 8),
            left: Math.round(left),
          });
        },
      });
    });

    // 7. CaseDisclosure ("See the email app")
    document.querySelectorAll<HTMLElement>("[data-edit-disclosure]").forEach((disc, idx) => {
      const toggleBtn = disc.querySelector<HTMLElement>(".case-disclosure-toggle");
      if (!toggleBtn || !isElementVisible(toggleBtn)) return;
      const label = disc.getAttribute("data-edit-disclosure") || "disclosure";
      const isOpen = disc.classList.contains("is-open");
      const pos = measurePosition(toggleBtn, false);
      const key = `disclosure-${idx}`;
      found.push({
        key,
        kind: "popup",
        target: disc,
        ...pos,
        open: isOpen,
        title: isOpen ? `Close "${label}"` : `Open "${label}"`,
        onClick: () => {
          const nextOpen = !disc.classList.contains("is-open");
          disc.dispatchEvent(new CustomEvent("edit:disclosure", { detail: { open: nextOpen } }));
          if (nextOpen) {
            const r = toggleBtn.getBoundingClientRect();
            setPopup({
              kind: "disclosure",
              key,
              anchor: disc,
              top: Math.round(r.bottom + window.scrollY),
              left: Math.round(r.left + window.scrollX),
            });
          } else if (popupStateRef.current?.kind === "disclosure" && popupStateRef.current.anchor === disc) {
            setPopup(null);
          }
          window.requestAnimationFrame(() => window.requestAnimationFrame(scheduleRecompute));
        },
      });
    });

    // 8. Footer printer notes popup
    const printerBtn = document.querySelector<HTMLElement>(".printer-switch");
    if (printerBtn && isElementVisible(printerBtn)) {
      const pos = measurePosition(printerBtn, false);
      const isOpen = currentPopup?.kind === "printer-notes";
      found.push({
        key: "footer-printer-notes",
        kind: "popup",
        target: printerBtn,
        ...pos,
        open: isOpen,
        title: isOpen ? "Close printer notes" : "Show printer notes",
        onClick: () => {
          if (popupStateRef.current?.kind === "printer-notes") {
            setPopup(null);
            return;
          }
          const r = printerBtn.getBoundingClientRect();
          const vw = document.documentElement.clientWidth;
          const width = Math.min(340, vw - 24);
          const left = Math.max(12, Math.min(r.left + r.width / 2 - width / 2 + window.scrollX, vw - width - 12));
          const estPopupHeight = 165;
          const spaceBelow = document.documentElement.scrollHeight - (r.bottom + window.scrollY);
          const top = spaceBelow < estPopupHeight + 16
            ? Math.max(12, r.top + window.scrollY - estPopupHeight - 8)
            : r.bottom + window.scrollY + 8;
          setPopup({
            kind: "printer-notes",
            key: "footer-printer-notes",
            anchor: printerBtn,
            top: Math.round(top),
            left: Math.round(left),
          });
        },
      });
    }

    // 9. Footer visits notice (Recording / Opted-out states)
    const visitsNotice = document.querySelector<HTMLElement>(".visits-notice[data-edit-visits-view]");
    if (visitsNotice && isElementVisible(visitsNotice)) {
      const active = Number(visitsNotice.dataset.editVisitsView ?? "0") === 1 ? 1 : 0;
      const next: 0 | 1 = active === 0 ? 1 : 0;
      const pos = measurePosition(visitsNotice, true);
      found.push({
        key: "footer-visits-notice",
        kind: "rotate",
        target: visitsNotice,
        ...pos,
        countText: `${active + 1}/2`,
        title: next === 1 ? "Opted-out notice (2 of 2)" : "Visits notice (1 of 2)",
        onClick: () => {
          window.dispatchEvent(new CustomEvent("edit:visits-notice", { detail: { index: next } }));
          window.requestAnimationFrame(scheduleRecompute);
        },
      });
    }

    // Prevent vertical collisions between icons placed near the same horizontal x.
    found.sort((a, b) => a.top - b.top);
    for (let i = 1; i < found.length; i++) {
      const prev = found[i - 1];
      const curr = found[i];
      if (Math.abs(prev.left - curr.left) < 56 && curr.top < prev.top + 28) {
        curr.top = prev.top + 28;
      }
    }

    setItems(found);
  }, []);

  useEffect(() => {
    recomputeRef.current = recompute;
  }, [recompute]);

  // Open popup requested programmatically (e.g., Undo or clicking a comment card).
  useEffect(() => {
    if (!externalPopupReq) return;
    const raf = window.requestAnimationFrame(() => {
      if (externalPopupReq.kind === "abbr" && externalPopupReq.target) {
        const abbr = externalPopupReq.target;
        const allAbbrs = Array.from(document.querySelectorAll<HTMLElement>("[data-edit-abbr-title]"));
        const idx = Math.max(0, allAbbrs.indexOf(abbr));
        const r = abbr.getBoundingClientRect();
        const vw = document.documentElement.clientWidth;
        const left = Math.max(12, Math.min(r.left + window.scrollX, vw - 372));
        setPopup({
          kind: "abbr",
          key: `abbr-${idx}`,
          anchor: abbr,
          top: Math.round(r.bottom + window.scrollY + 8),
          left: Math.round(left),
        });
      } else if (externalPopupReq.kind === "printer-notes") {
        const printerBtn = document.querySelector<HTMLElement>(".printer-switch");
        if (printerBtn) {
          const r = printerBtn.getBoundingClientRect();
          const vw = document.documentElement.clientWidth;
          const width = Math.min(340, vw - 24);
          const left = Math.max(12, Math.min(r.left + r.width / 2 - width / 2 + window.scrollX, vw - width - 12));
          const estPopupHeight = 165;
          const spaceBelow = document.documentElement.scrollHeight - (r.bottom + window.scrollY);
          const top = spaceBelow < estPopupHeight + 16
            ? Math.max(12, r.top + window.scrollY - estPopupHeight - 8)
            : r.bottom + window.scrollY + 8;
          setPopup({
            kind: "printer-notes",
            key: "footer-printer-notes",
            anchor: printerBtn,
            top: Math.round(top),
            left: Math.round(left),
          });
        }
      }
      onClearExternalPopupReq();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [externalPopupReq, onClearExternalPopupReq]);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => recompute());
    const onResize = () => recompute();
    window.addEventListener("resize", onResize, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => recompute()) : null;
    ro?.observe(document.body);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      ro?.disconnect();
    };
  }, [recompute, layoutTick]);

  // Dismiss open popups on Escape or click elsewhere (never when clicking inside the popup/disclosure or margin icon!).
  useEffect(() => {
    if (!popup) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closePopup();
      }
    };
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (!target) return;
      if (popupRef.current?.contains(target)) return;
      if (
        target instanceof Element &&
        target.closest(".edit-margin-btn, .edit-corner-bar, .edit-comment-trigger-btn, .edit-comment-card, .edit-comment-marker, .edit-comment-sheet")
      ) {
        return;
      }
      if (popup.kind === "disclosure" && popup.anchor.contains(target)) return;
      if (popup.kind === "abbr" && popup.anchor.contains(target)) return;
      closePopup();
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("mousedown", onPointerDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("mousedown", onPointerDown, true);
    };
  }, [popup, closePopup]);

  // Register editable fields inside the footer printer notes popup when mounted.
  const noteRefs = useRef<(HTMLParagraphElement | null)[]>([]);
  useEffect(() => {
    if (popup?.kind !== "printer-notes") return;
    const editor = editorRef.current;
    if (!editor) return;
    const registered: HTMLElement[] = [];
    PRINTER_NOTES.forEach((note, idx) => {
      const el = noteRefs.current[idx];
      if (!el) return;
      editor.registerExternalField(el, note.id, note.original, note.source);
      registered.push(el);
    });
    return () => {
      for (const el of registered) editor.unregisterExternalField(el);
    };
  }, [popup, editorRef]);

  const abbrEditorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (popup?.kind !== "abbr") return;
    const el = abbrEditorRef.current;
    if (!el) return;
    el.textContent = popup.anchor.getAttribute("data-edit-abbr-title") ?? "";
  }, [popup]);

  return (
    <>
      <div className="edit-margin-layer" data-edit-ui="margin-icons">
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`edit-margin-btn${item.tucked ? " is-tucked" : ""}${item.open ? " is-open" : ""}`}
            style={{ top: `${item.top}px`, left: `${item.left}px` }}
            title={item.title}
            aria-label={item.title}
            data-edit-margin-key={item.key}
            onClick={item.onClick}
          >
            {item.kind === "rotate" ? <RotateIcon /> : <PopupIcon />}
            {item.countText ? <span>{item.countText}</span> : null}
          </button>
        ))}
      </div>

      {popup && (popup.kind === "abbr" || popup.kind === "printer-notes") ? (
        <div className="edit-popup-layer" data-edit-ui="popup">
          {popup.kind === "abbr" ? (
            <div
              ref={popupRef}
              role="tooltip"
              className="edit-abbr-popup"
              style={{ top: `${popup.top}px`, left: `${popup.left}px` }}
            >
              <div
                ref={abbrEditorRef}
                contentEditable
                suppressContentEditableWarning
                spellCheck
                data-edit-abbr-editor=""
                data-edit-abbr-key={popup.key}
                data-edit-abbr-text={(popup.anchor.textContent ?? "").trim()}
                style={{ outline: "none" }}
                onInput={(e) => {
                  const text = (e.currentTarget.textContent ?? "").replace(/\u00a0/g, " ").replace(/\s*\n+\s*/g, " ").trim();
                  editorRef.current?.updateAbbrTitle(popup.anchor, text);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.currentTarget.blur();
                  }
                }}
              />
            </div>
          ) : null}

          {popup.kind === "printer-notes" ? (
            <div
              ref={popupRef}
              role="dialog"
              aria-label="Footer printer notes"
              className="edit-notes-popup"
              style={{ top: `${popup.top}px`, left: `${popup.left}px` }}
            >
              <div className="edit-notes-list">
                {PRINTER_NOTES.map((note, idx) => (
                  <p
                    key={note.id}
                    ref={(el) => {
                      noteRefs.current[idx] = el;
                    }}
                    className="edit-notes-item"
                  >
                    {note.original}
                  </p>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
