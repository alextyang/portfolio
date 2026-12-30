"use client";

import { type MouseEvent, useEffect, useRef, useState } from "react";
import WritingText from "../media/textFadeIn";

const RESUME_URL = "/AlexanderYang_Resume.pdf";
const EMAIL_URL = "mailto:alexanderyang20@gmail.com";
const EMAIL_ADDRESS = EMAIL_URL.replace(/^mailto:/i, "");
const GITHUB_URL = "https://github.com/alextyang";
const LINKEDIN_URL = "https://www.linkedin.com/in/alextyang";
const CONTACT_LINK_CLASS = "inline-block py-1.5 text-left bg-transparent border-0 font-light opacity-60 hover:opacity-100 hover:underline cursor-pointer underline-offset-4";

// "about" is the legacy name of video mode: old ?p=about links still open it.
export type SubPage = "video" | "about" | "resume" | "contact";

export default function LandingHeader({
    subPage,
    onSubPageChange,
}: {
    subPage: SubPage | null;
    onSubPageChange: (nextSubPage: SubPage | null) => void;
}) {
    const [transitionsReady, setTransitionsReady] = useState(false);
    const [emailCopied, setEmailCopied] = useState(false);
    const copiedTimerRef = useRef<number | null>(null);
    const mountedRef = useRef(true);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            if (copiedTimerRef.current !== null) {
                window.clearTimeout(copiedTimerRef.current);
                copiedTimerRef.current = null;
            }
        };
    }, []);

    const handleEmailClick = (event: MouseEvent<HTMLAnchorElement>) => {
        if (
            event.defaultPrevented ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey ||
            !window.matchMedia?.("(hover: hover)").matches ||
            !navigator.clipboard?.writeText
        ) {
            return;
        }
        event.preventDefault();
        const markCopied = () => {
            if (!mountedRef.current) return;
            if (copiedTimerRef.current !== null) {
                window.clearTimeout(copiedTimerRef.current);
            }
            setEmailCopied(true);
            copiedTimerRef.current = window.setTimeout(() => {
                copiedTimerRef.current = null;
                setEmailCopied(false);
            }, 1600);
        };
        let write: Promise<void>;
        try {
            write = navigator.clipboard.writeText(EMAIL_ADDRESS);
        } catch {
            window.location.href = EMAIL_URL;
            return;
        }
        void write.then(markCopied, () => {
            if (!mountedRef.current) return;
            window.location.href = EMAIL_URL;
        });
    };

    useEffect(() => {
        const frameId = window.requestAnimationFrame(() => {
            setTransitionsReady(true);
        });

        return () => {
            window.cancelAnimationFrame(frameId);
        };
    }, []);

    useEffect(() => {
        if (process.env.NEXT_PUBLIC_EDIT !== "1") return;
        const onEditSubPage = (event: Event) => {
            const next = (event as CustomEvent<{ subPage: SubPage | null }>).detail?.subPage ?? null;
            onSubPageChange(next);
        };
        window.addEventListener("edit:subpage", onEditSubPage);
        return () => window.removeEventListener("edit:subpage", onEditSubPage);
    }, [onSubPageChange]);

    const isVideoMode = subPage === null || subPage === "video" || subPage === "about";
    // Video mode keeps the plain homepage header; only Resume and Contact replace the intro.
    const showSubPagePanel = subPage === "resume" || subPage === "contact";
    const introTransitionClass = transitionsReady ? "transition-[max-height,opacity] duration-350 ease-in-out" : "transition-none";
    const navTransitionClass = transitionsReady ? "transition-all" : "transition-none";
    const panelOpacityTransitionClass = transitionsReady ? "transition-opacity duration-150 ease-out" : "transition-none";
    const stackedPanelTransitionClass = transitionsReady ? "transition-[max-height,opacity,margin] duration-250 ease-in-out" : "transition-none";

    return (
        <div
            className="relative max-w-(--page-width) w-full bg-white/0"
            {...(process.env.NEXT_PUBLIC_EDIT === "1"
                ? { "data-edit-subpage": subPage === "resume" || subPage === "contact" ? subPage : "intro" }
                : {})}
        >
            <div className="block px-4 md:px-0">
                <h2 data-ink="name">Alexander Yang</h2>
                <div data-header-intro="" className={"overflow-hidden " + introTransitionClass + " " + (showSubPagePanel ? "max-h-0 opacity-0 -mb-px" : "max-h-56 sm:max-h-32 opacity-100")}>
                    <p>
                        <span className="block" data-ink="intro-prefix">Hi! I&apos;m a full-stack developer using TypeScript, React, and Next.js to build{" "}</span>
                        <WritingText texts={[
                            "human-centered web applications.",
                            "bespoke tools for artists and organizations.",
                            "expressive creative technology experiences.",
                        ]} />
                    </p>
                </div>
            </div>
            {/* Temporarily hidden; replace hidden with grid to restore the info links. */}
            <div className="hidden mt-4.5! grid-cols-1 sm:grid-cols-2 mb-1! px-4 md:px-0">
                <p className="m-0! text-base! font-light! ">
                    {isVideoMode ?
                        <button type="button" aria-pressed="true" onClick={() => onSubPageChange(null)} className={"inline-block pr-1.75 py-1.5 text-left bg-transparent border-0 font-light opacity-100 underline cursor-pointer underline-offset-4 font-semibold! " + navTransitionClass}>Video mode</button>
                        : <button type="button" aria-pressed="false" onClick={() => onSubPageChange('video')} className={"inline-block pr-1.75 py-1.5 text-left bg-transparent border-0 font-light opacity-60 hover:opacity-100 hover:underline cursor-pointer underline-offset-4 " + navTransitionClass}>Video mode</button>
                    }
                    {subPage === 'resume' ?
                        <button type="button" aria-pressed="true" onClick={() => onSubPageChange(null)} className={"inline-block px-1.75 py-1.5 text-left bg-transparent border-0 font-light opacity-60 hover:opacity-100 underline cursor-pointer underline-offset-4 font-semibold! " + navTransitionClass}>Resume</button>
                        : <button type="button" aria-pressed="false" onClick={() => onSubPageChange('resume')} className={"inline-block px-1.75 py-1.5 text-left bg-transparent border-0 font-light opacity-60 hover:opacity-100 hover:underline cursor-pointer underline-offset-4 " + navTransitionClass}>Resume</button>
                    }
                    {subPage === 'contact' ?
                        <button type="button" aria-pressed="true" onClick={() => onSubPageChange(null)} className={"inline-block px-1.75 py-1.5 text-left bg-transparent border-0 font-light opacity-60 hover:opacity-100 underline cursor-pointer underline-offset-4 font-semibold! " + navTransitionClass}>Contact</button>
                        : <button type="button" aria-pressed="false" onClick={() => onSubPageChange('contact')} className={"inline-block px-1.75 py-1.5 text-left bg-transparent border-0 font-light opacity-60 hover:opacity-100 hover:underline cursor-pointer underline-offset-4 " + navTransitionClass}>Contact</button>
                    }
                </p>
            </div>
            <nav aria-label="Contact links" className="mt-4.5! grid grid-cols-1 sm:grid-cols-2 mb-1! px-4 md:px-0">
                <p className="m-0! text-base! font-light! whitespace-nowrap">
                    <a href={EMAIL_URL} data-icon="copy" data-copied={emailCopied ? "" : undefined} onClick={handleEmailClick} className={`${CONTACT_LINK_CLASS} header-link pr-1.75 ${navTransitionClass}`}>Email</a>
                    <a href={GITHUB_URL} target="_blank" rel="noreferrer" className={`${CONTACT_LINK_CLASS} header-link px-1.75 ${navTransitionClass}`}>GitHub</a>
                    <a href={LINKEDIN_URL} target="_blank" rel="noreferrer" className={`${CONTACT_LINK_CLASS} header-link pl-1.75 ${navTransitionClass}`}>LinkedIn</a>
                </p>
                <span role="status" className="sr-only">{emailCopied ? "Email address copied" : ""}</span>
            </nav>

            <div data-header-panels="" className={"relative overflow-hidden px-4 md:px-0 " + stackedPanelTransitionClass + " " + ((subPage === 'resume' || subPage === 'contact') ? 'mt-5 max-h-[90rem] sm:max-h-[56rem] opacity-100' : 'mt-0 max-h-0 opacity-0')}>
                <div data-header-panel="resume" className={panelOpacityTransitionClass + " " + (subPage === 'resume' ? 'opacity-100 delay-75' : 'opacity-0 absolute inset-0 pointer-events-none')}>
                    <div data-ink={subPage === "resume" ? "resume" : undefined} className="border-t border-black/12 py-5">
                        <div className="flex flex-col sm:flex-row items-start justify-between gap-4 sm:gap-6">
                            <div className="max-w-[26rem]">
                                <p className="sans small uppercase tracking-[0.18em] opacity-45 mt-0! mb-2!">Resume</p>
                                <p className="mt-0!">
                                    Full-stack developer with a background in product engineering, web systems, and interface design.
                                </p>
                            </div>
                            <div className="flex flex-row sm:flex-col items-start gap-4 sm:gap-1 pt-0.5">
                                <a href={RESUME_URL} target="_blank" rel="noreferrer" className="sans small underline underline-offset-4 opacity-80 hover:opacity-100 transition-opacity">
                                    Open PDF
                                </a>
                                <a href={RESUME_URL} download className="sans small underline underline-offset-4 opacity-55 hover:opacity-100 transition-opacity">
                                    Download copy
                                </a>
                            </div>
                        </div>

                        <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-6">
                            <div>
                                <p className="sans small uppercase tracking-[0.18em] opacity-45 mt-0! mb-2!">Education</p>
                                <p className="mt-0!">B.S. in Integrated Design &amp; Media, NYU Tandon. Coursework in web development, UX, graphic design, AI, and data structures.</p>
                            </div>
                            <div>
                                <p className="sans small uppercase tracking-[0.18em] opacity-45 mt-0! mb-2!">Center Centre</p>
                                <p className="mt-0!">Built shared React and TypeScript systems, consolidated backend data flows, and developed internal tools for publishing and operations.</p>
                            </div>
                            <div>
                                <p className="sans small uppercase tracking-[0.18em] opacity-45 mt-0! mb-2!">Selected Work</p>
                                <ul className="mt-0! ml-4">
                                    <li className="mt-0!">Cut most website build timelines in half with a shared component and data library.</li>
                                    <li>Built an email publishing app supporting roughly 100 designs and 5 million sends per month.</li>
                                    <li>Rebuilt Harvestworks&apos; website and designed a more flexible content model for the team.</li>
                                </ul>
                            </div>
                            <div>
                                <p className="sans small uppercase tracking-[0.18em] opacity-45 mt-0! mb-2!">Independent Projects</p>
                                <p className="mt-0!">Built a Spotify research companion, a community accountability platform, and an IoT usability study whose timeline-based interface was preferred by 94% of participants.</p>
                            </div>
                        </div>
                    </div>
                </div>

                <div data-header-panel="contact" className={panelOpacityTransitionClass + " " + (subPage === 'contact' ? 'opacity-100 delay-75' : 'opacity-0 absolute inset-0 pointer-events-none')}>
                    <div data-ink={subPage === "contact" ? "contact" : undefined} className="border-t border-black/12 py-5">
                        <p className="sans small uppercase tracking-[0.18em] opacity-45 mt-0! mb-2!">Contact</p>
                        <p className="mt-0! max-w-[31rem]">
                            Best for product engineering roles, collaborations, and projects that need someone comfortable moving between implementation, systems thinking, and design-sensitive execution.
                        </p>

                        <div className="mt-6 grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-10 gap-y-5">
                            <div>
                                <p className="sans small uppercase tracking-[0.18em] opacity-45 mt-0! mb-2!">Email</p>
                                <a href={EMAIL_URL} className="break-words underline underline-offset-4 opacity-80 hover:opacity-100 transition-opacity">
                                    alexanderyang20@gmail.com
                                </a>
                            </div>
                            <div>
                                <p className="sans small uppercase tracking-[0.18em] opacity-45 mt-0! mb-2!">GitHub</p>
                                <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="underline underline-offset-4 opacity-80 hover:opacity-100 transition-opacity">
                                    github.com/alextyang
                                </a>
                            </div>
                            <div>
                                <p className="sans small uppercase tracking-[0.18em] opacity-45 mt-0! mb-2!">Resume</p>
                                <a href={RESUME_URL} target="_blank" rel="noreferrer" className="underline underline-offset-4 opacity-80 hover:opacity-100 transition-opacity">
                                    View PDF
                                </a>
                            </div>
                            <div>
                                <p className="sans small uppercase tracking-[0.18em] opacity-45 mt-0! mb-2!">Portfolio</p>
                                <a href="https://alexya.ng/" target="_blank" rel="noreferrer" className="underline underline-offset-4 opacity-80 hover:opacity-100 transition-opacity">
                                    alexya.ng
                                </a>
                            </div>
                        </div>

                        <p className="mt-6 max-w-[31rem] opacity-70">
                            If you&apos;re reaching out about a role or project, a note with the team, timeline, and problem space is plenty.
                        </p>
                    </div>
                </div>
            </div>
        </div>
    )
}
