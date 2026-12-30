"use client";

import { useEffect, useRef } from "react";
import { FADE_OUT_MS, HOLD_MS, PICK_HOLD_MS, mayTurn, revealDuration, splitPhrase } from "./phraseRotation";

/** Own only visibility and a disposable UI copy; never touch editor-owned content. */
export function EditorWritingText({ texts }: { texts: string[] }) {
  const rootRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const root = rootRef.current!;
    const lines = Array.from(root.querySelectorAll<HTMLElement>("[data-edit-phrase]"));
    if (!lines.length) return;
    const paragraph = root.closest("p") ?? root;
    const header = root.closest("[data-edit-subpage]");
    let current = 0;
    let phase: "hold" | "fade" | "enter" = "hold";
    let copy: HTMLElement | null = null;
    let timer: number | undefined;
    let cooldown: number | undefined;
    let pickedUntil = 0;
    let dragging = false;
    let wasAllowed = false;
    const margin = () => document.querySelector('[data-edit-margin-key="intro-phrases"]');
    const contains = (node: Node | null) => !!node && paragraph.contains(node);
    const textOf = (el: Node): string => el.nodeType === Node.TEXT_NODE ? el.textContent ?? "" :
      el instanceof Element && el.tagName === "BR" ? (el.hasAttribute("data-edit-sentinel") ? "" : "\n") :
      Array.from(el.childNodes).map(textOf).join("");
    const allowed = () => {
      const sel = document.getSelection();
      let selected = contains(sel?.anchorNode ?? null) || contains(sel?.focusNode ?? null);
      if (sel && !sel.isCollapsed) {
        for (let i = 0; i < sel.rangeCount; i++) selected ||= sel.getRangeAt(i).intersectsNode(paragraph);
      }
      return mayTurn({
        hidden: document.hidden, panel: !!header && header.getAttribute("data-edit-subpage") !== "intro",
        hovered: paragraph.matches(":hover") || !!margin()?.matches(":hover"),
        focused: contains(document.activeElement) || document.activeElement === margin(),
        selected, busy: document.documentElement.hasAttribute("data-edit-rotation-blocked"),
        dragging, now: Date.now(), pickedUntil,
      });
    };
    const clearTimer = () => { window.clearTimeout(timer); timer = undefined; };
    const settle = () => {
      clearTimer();
      copy?.remove(); copy = null;
      lines[current]?.removeAttribute("data-leaving");
      lines[current]?.style.removeProperty("opacity");
      phase = "hold";
    };
    const show = (index: number) => {
      current = index;
      lines.forEach((line, i) => line.setAttribute("aria-hidden", String(i !== current)));
      root.dataset.editPhraseActive = String(current);
      window.dispatchEvent(new Event("edit:phrase-changed"));
    };
    const hold = (delay = HOLD_MS) => {
      clearTimer();
      wasAllowed = allowed();
      if (wasAllowed && lines.length > 1) timer = window.setTimeout(() => {
        if (allowed()) turn((current + 1) % lines.length);
        else refresh();
      }, delay);
    };
    const refresh = () => {
      const can = allowed();
      if (!can) {
        if (phase === "hold") clearTimer();
        if (document.hidden && phase !== "hold") settle();
      } else if (!wasAllowed && phase === "hold") hold();
      wasAllowed = can;
    };
    const enter = (index: number) => {
      settle(); show(index);
      phase = "enter";
      const text = textOf(lines[current]);
      copy = document.createElement("span");
      copy.dataset.editUi = "phrase-animation";
      copy.dataset.enter = "";
      copy.setAttribute("aria-hidden", "true");
      for (const token of splitPhrase(text)) {
        if (token.value === "\n") copy.append(document.createElement("br"));
        else if (token.word === null) copy.append(document.createTextNode(token.value));
        else {
          const span = document.createElement("span");
          span.className = "ink-word";
          span.style.setProperty("--word", String(token.word));
          span.textContent = token.value;
          copy.append(span);
        }
      }
      lines[current].style.opacity = "0";
      root.append(copy);
      timer = window.setTimeout(() => { settle(); hold(); }, revealDuration(text));
    };
    const turn = (index: number) => {
      settle(); phase = "fade";
      // Establish the opaque frame even when another turn was interrupted.
      void lines[current].offsetWidth;
      lines[current].dataset.leaving = "";
      timer = window.setTimeout(() => enter(index), FADE_OUT_MS);
    };
    const onPhrase = (event: Event) => {
      const detail = (event as CustomEvent<{ index: number; animate?: boolean }>).detail;
      if (!detail || !Number.isInteger(detail.index) || !lines[detail.index]) return;
      pickedUntil = Date.now() + PICK_HOLD_MS;
      window.clearTimeout(cooldown);
      cooldown = window.setTimeout(refresh, PICK_HOLD_MS);
      wasAllowed = false;
      if (detail.animate) turn(detail.index);
      else { settle(); show(detail.index); }
    };
    const onDown = (event: Event) => {
      dragging = true;
      if (event.target instanceof Node && contains(event.target)) settle();
      refresh();
    };
    const onUp = () => { dragging = false; refresh(); };
    const onFocus = (event: Event) => {
      if (event.target instanceof Node && contains(event.target)) settle();
      refresh();
    };
    const onHover = (event: Event) => {
      const pointer = event as PointerEvent;
      // Ignore movement between descendants of the same paragraph/control.
      if (pointer.target instanceof Element && pointer.relatedTarget instanceof Node &&
          (pointer.target.closest("p") === paragraph && contains(pointer.relatedTarget))) return;
      refresh();
    };
    const listeners: [EventTarget, string, EventListener][] = [
      [window, "edit:phrase", onPhrase], [document, "pointerdown", onDown],
      [document, "pointerup", onUp], [document, "pointercancel", onUp],
      [window, "blur", onUp], [document, "focusin", onFocus], [document, "focusout", refresh],
      [document, "selectionchange", refresh], [document, "pointerover", onHover],
      [document, "pointerout", onHover], [document, "visibilitychange", refresh],
    ];
    listeners.forEach(([target, name, fn]) => target.addEventListener(name, fn, true));
    const observer = new MutationObserver(refresh);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-edit-rotation-blocked"] });
    if (header) observer.observe(header, { attributes: true, attributeFilter: ["data-edit-subpage"] });
    hold(revealDuration(textOf(lines[current])) + HOLD_MS);
    return () => {
      settle(); window.clearTimeout(cooldown); observer.disconnect();
      listeners.forEach(([target, name, fn]) => target.removeEventListener(name, fn, true));
    };
  }, [texts.length]);

  return <span ref={rootRef} className="ink-phrases" data-slot="writing-text" data-edit-phrases={texts.length} data-edit-phrase-active={0}>
    {texts.map((line, i) => <span key={i} data-edit-phrase={i} aria-hidden={i !== 0}>{line}</span>)}
  </span>;
}
