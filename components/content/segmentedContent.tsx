"use client";

import { SegmentedControl } from "@mantine/core";
import { inkKey } from "../print/inkKey";
import React from "react";

export function SegmentedContent({ segments, labels, stills = false }: { segments: React.ReactNode[], labels: string[]; stills?: boolean }) {
    const [activeIndex, setActiveIndex] = React.useState(0);

    return (
        <div className="w-full sans ">
            <SegmentedControl defaultValue={labels[0]} data={labels.map(value => ({
                value, label: <span className="ink-tab" data-ink={"tab-" + inkKey(value)}>{value}</span>,
            }))} withItemsBorders={false} onChange={(v) => {
                const index = labels.indexOf(v);
                if (index !== -1) setActiveIndex(index);
            }} classNames={{ 'root': 'p-0! overflow-visible!', 'label': 'font-light! opacity-80 !p-0.5 !mr-3', 'indicator': ' shadow-none! border-b-1 rounded-none! border-[var(--underline-color)]' }} size="sm" bg='none' />
            <div className="relative">
                {stills ? segments.map((segment, index) => (
                    <div key={labels[index]} className={index === activeIndex ? undefined : "ink-parked"}
                        inert={index !== activeIndex}>{segment}</div>
                )) : process.env.NEXT_PUBLIC_BAKE_PRINT === "1" ? segments : segments[activeIndex] ?? null}
            </div>
        </div>
    );
}
