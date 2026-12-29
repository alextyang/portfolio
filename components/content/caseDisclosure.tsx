"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { inkKey } from "../print/inkKey";

type Props = {
    label: string;
    meta?: string;
    children: ReactNode;
};

const DURATION_MS = 300;

// Quiet, full-width disclosure for heavy media collages. Collapsed by default so
// nested videos are not mounted or fetched until opened; opens and closes with a
// smooth 300 ms height/opacity reveal (immediate under prefers-reduced-motion).
export function CaseDisclosure({ label, meta, children }: Props) {
    const id = useId();
    const panelId = `${id}-panel`;
    const rootRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const closeTimer = useRef<number | undefined>(undefined);
    const frameRef = useRef<number | undefined>(undefined);

    const [open, setOpen] = useState(false);
    const [mounted, setMounted] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [settled, setSettled] = useState(false);

    useEffect(() => () => {
        if (closeTimer.current) window.clearTimeout(closeTimer.current);
        if (frameRef.current) window.cancelAnimationFrame(frameRef.current);
    }, []);

    useEffect(() => {
        if (process.env.NEXT_PUBLIC_EDIT !== "1") return;
        const root = rootRef.current;
        if (!root) return;
        const onEditDisclosure = (event: Event) => {
            const nextOpen = Boolean((event as CustomEvent<{ open: boolean }>).detail?.open);
            if (closeTimer.current) {
                window.clearTimeout(closeTimer.current);
                closeTimer.current = undefined;
            }
            if (frameRef.current) {
                window.cancelAnimationFrame(frameRef.current);
                frameRef.current = undefined;
            }
            if (nextOpen) {
                setOpen(true);
                setMounted(true);
                setExpanded(true);
                setSettled(true);
            } else {
                panelRef.current?.querySelectorAll("video").forEach(v => v.pause());
                setOpen(false);
                setExpanded(false);
                setSettled(false);
                setMounted(false);
            }
        };
        root.addEventListener("edit:disclosure", onEditDisclosure);
        return () => root.removeEventListener("edit:disclosure", onEditDisclosure);
    }, []);

    const toggle = () => {
        if (closeTimer.current) {
            window.clearTimeout(closeTimer.current);
            closeTimer.current = undefined;
        }
        if (frameRef.current) {
            window.cancelAnimationFrame(frameRef.current);
            frameRef.current = undefined;
        }

        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

        if (!open) {
            setOpen(true);
            setMounted(true);
            setSettled(false);
            if (reduced) {
                setExpanded(true);
                setSettled(true);
            } else {
                // Allow the panel to mount at 0fr before transitioning to 1fr.
                frameRef.current = window.requestAnimationFrame(() => {
                    frameRef.current = window.requestAnimationFrame(() => {
                        setExpanded(true);
                        closeTimer.current = window.setTimeout(() => setSettled(true), DURATION_MS + 40);
                    });
                });
            }
        } else {
            // Pause nested videos immediately as collapse begins.
            panelRef.current?.querySelectorAll("video").forEach(v => v.pause());
            setOpen(false);
            setExpanded(false);
            setSettled(false);
            if (reduced) {
                setMounted(false);
            } else {
                closeTimer.current = window.setTimeout(() => {
                    setMounted(false);
                }, DURATION_MS + 40);
            }
        }
    };

    return (
        <div
            ref={rootRef}
            data-edit-disclosure={process.env.NEXT_PUBLIC_EDIT === "1" ? label : undefined}
            className={`case-disclosure${expanded ? " is-open" : ""}${settled ? " is-settled" : ""}`}
        >
            <button
                type="button"
                className="case-disclosure-toggle"
                aria-expanded={open}
                aria-controls={panelId}
                data-ink-action=""
                onClick={toggle}
            >
                <span className="case-disclosure-label" data-ink={"disclosure-" + inkKey(label)}>{label}</span>
                <span className="case-disclosure-right">
                    {meta && <span className="case-disclosure-meta" data-ink={"disclosure-meta-" + inkKey(meta)}>{meta}</span>}
                    <svg className="case-disclosure-chevron" viewBox="0 0 12 12" aria-hidden="true">
                        <path d="M2.25 4.25 6 8 9.75 4.25" />
                    </svg>
                </span>
            </button>
            <div
                ref={panelRef}
                id={panelId}
                className="case-disclosure-panel"
                aria-hidden={!open}
                onTransitionEnd={event => {
                    if (event.target !== panelRef.current || event.propertyName !== "grid-template-rows") return;
                    if (open) setSettled(true);
                    else setMounted(false);
                }}
            >
                <div className="case-disclosure-inner">
                    {mounted && children}
                </div>
            </div>
        </div>
    );
}
