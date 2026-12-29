"use client";

import { Fragment, useEffect, useState, type CSSProperties } from "react";
import { inkKey } from "../print/inkKey";

// The original homepage animation: the first phrase is already in place on
// first paint, then every 3 s hold the sentence fades out (450 ms) and the
// next one rises in word by word (250 ms stagger, 2 s per word). After the
// first, phrases follow a shuffled order. Each word is its own printed atom;
// print.css moves it only in whole print-raster steps. Every phrase keeps
// its place in one grid cell, so a turn never changes the paragraph measure.
const STAGGER_MS = 250;
const WORD_MS = 2000;
const HOLD_MS = 3000;
const FADE_OUT_MS = 450;

function shuffled(count: number) {
    const rest = Array.from({ length: count - 1 }, (_, i) => i + 1);
    for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    return [0, ...rest];
}

export default function WritingText({ texts }: { texts: string[] }) {
    const editing = process.env.NEXT_PUBLIC_EDIT === "1";
    const [order, setOrder] = useState(() => texts.map((_, i) => i));
    const [turn, setTurn] = useState(0);
    const [leaving, setLeaving] = useState(false);
    const [entering, setEntering] = useState(false);
    const [editIndex, setEditIndex] = useState(0);
    const current = editing ? editIndex : (order[turn % order.length] ?? 0);

    useEffect(() => {
        if (!editing) return;
        const onPhrase = (event: Event) => {
            const idx = (event as CustomEvent<{ index: number }>).detail?.index;
            if (typeof idx === "number" && idx >= 0 && idx < texts.length) {
                setEditIndex(idx);
            }
        };
        window.addEventListener("edit:phrase", onPhrase);
        return () => window.removeEventListener("edit:phrase", onPhrase);
    }, [editing, texts.length]);

    useEffect(() => {
        if (editing || texts.length < 2) return;
        const words = texts[current].split(/\s+/).filter(Boolean).length;
        const reveal = (words - 1) * STAGGER_MS + WORD_MS;
        const fade = window.setTimeout(() => setLeaving(true), reveal + HOLD_MS);
        const next = window.setTimeout(() => {
            setLeaving(false);
            setEntering(true);
            // Shuffle on the first turn, after hydration, then keep the order.
            if (turn === 0) setOrder(shuffled(texts.length));
            setTurn(t => t + 1);
        }, reveal + HOLD_MS + FADE_OUT_MS);
        return () => {
            window.clearTimeout(fade);
            window.clearTimeout(next);
        };
    }, [current, editing, entering, texts, turn]);

    if (editing) {
        return (
            <span className="ink-phrases" data-slot="writing-text" data-edit-phrases={texts.length} data-edit-phrase-active={current}>
                {texts.map((line, i) => (
                    <span key={i} data-edit-phrase={i} aria-hidden={i !== current}>
                        {line}
                    </span>
                ))}
            </span>
        );
    }

    return (
        <span className="ink-phrases" data-slot="writing-text">
            {texts.map((line, i) => (
                <span key={line} aria-hidden={i !== current}
                    data-enter={i === current && entering ? "" : undefined}
                    data-leaving={i === current && leaving ? "" : undefined}>
                    {line.includes("\n") ? (() => {
                        let wordIndex = 0;
                        const subLines = line.split("\n");
                        return subLines.map((sub, l) => {
                            const words = sub ? sub.split(" ") : [];
                            return (
                                <Fragment key={l}>
                                    {l > 0 ? <br /> : null}
                                    {words.map((word, w, all) => (
                                        <Fragment key={w}>
                                            <span className="ink-word" data-ink={"intro-" + inkKey(word)}
                                                style={{ "--word": wordIndex++ } as CSSProperties}>{word}</span>
                                            {w < all.length - 1 ? " " : null}
                                        </Fragment>
                                    ))}
                                </Fragment>
                            );
                        });
                    })() : line.split(" ").map((word, w, all) => (
                        <Fragment key={w}>
                            <span className="ink-word" data-ink={"intro-" + inkKey(word)}
                                style={{ "--word": w } as CSSProperties}>{word}</span>
                            {w < all.length - 1 ? " " : null}
                        </Fragment>
                    ))}
                </span>
            ))}
        </span>
    );
}
