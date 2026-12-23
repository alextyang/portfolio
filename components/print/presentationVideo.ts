// The original remains the clock for colour, comparisons and controls.
// Correct ordinary drift gently: repeatedly seeking a single-GOP print on
// every timeupdate can starve its decoder before it presents a single frame.
export function presentationVideo(original: HTMLVideoElement, url: string,
    present: (visible: boolean) => void, valid: (video: HTMLVideoElement) => boolean) {
    // Follow a comparison's leader for both prints. The colour follower
    // performs its own catch-up seeks; replaying those on its print would
    // repeatedly interrupt that second decoder.
    const source = original.closest(".case-recordings")?.querySelector("video") ?? original;
    const video = document.createElement("video");
    const events = new AbortController();
    const options = { signal: events.signal };
    video.playsInline = video.muted = true;
    video.preload = "auto";
    video.tabIndex = -1;
    video.loop = source.loop;
    video.src = url;
    let failed = false, started = false, lastSeek = -Infinity, pendingSeek = false;
    const fail = () => {
        failed = true;
        video.pause();
        present(false);
    };
    const align = (event: Event) => {
        if (failed) return;
        const fromSource = event.target === source;
        if (fromSource && (event.type === "seeking" || event.type === "seeked")) {
            pendingSeek = true;
        }
        if (video.readyState < 1 || !source.readyState || !original.readyState) return;
        if (!valid(video)) return fail();
        if (source.paused || source.seeking) video.pause();
        if (source.seeking || video.seeking) return;
        const target = Number.isFinite(video.duration) ? Math.min(source.currentTime, video.duration) : source.currentTime;
        const drift = target - video.currentTime;
        const loopWrap = Number.isFinite(video.duration) && video.duration > 0 && Math.abs(drift) > video.duration * 0.5;
        const sourceSeeked = pendingSeek || (fromSource && event.type === "seeked");
        const jump = !started || source.paused || sourceSeeked || loopWrap ||
            (Math.abs(drift) > 1 && performance.now() - lastSeek > 4000);
        started = true;
        if (jump && Math.abs(drift) > 0.02) {
            pendingSeek = false;
            lastSeek = performance.now();
            video.currentTime = target;
        } else {
            if (sourceSeeked) pendingSeek = false;
            if (video.readyState >= 2) present(true);
        }
        const correction = Math.abs(drift) < 0.03 || jump ? 0 : Math.max(-0.25, Math.min(0.25, drift));
        const rate = source.playbackRate * (1 + correction);
        if (Math.abs(rate - video.playbackRate) > 0.01) video.playbackRate = rate;
        if (!source.paused && video.paused) {
            void video.play().catch(() => {
                if (!source.paused && !source.seeking && video.paused && !events.signal.aborted) fail();
            });
        }
    };
    for (const event of ["play", "pause", "seeking", "seeked", "ratechange", "loadeddata", "timeupdate"]) {
        source.addEventListener(event, align, options);
    }
    if (original !== source) original.addEventListener("loadedmetadata", align, options);
    for (const event of ["loadedmetadata", "loadeddata", "playing", "seeked", "canplay"]) {
        video.addEventListener(event, align, options);
    }
    video.addEventListener("error", fail, options);
    return {
        video,
        dispose() {
            events.abort();
            video.pause();
            video.removeAttribute("src");
            video.load();
            video.remove();
        },
    };
}
