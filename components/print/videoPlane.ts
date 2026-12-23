export type Position = "document" | "fixed" | "sticky";
export type ViewportSnapshot = { scrollX: number; scrollY: number; innerWidth: number; innerHeight: number };

export function positionRect(element: Element, mode: Position) {
    const rect = element.getBoundingClientRect();
    if (mode === "document") {
        rect.x += scrollX;
        rect.y += scrollY;
    }
    return rect;
}

export function clientRect(element: Element, rect: DOMRect, mode: Position, view?: ViewportSnapshot) {
    if (mode === "sticky") return element.getBoundingClientRect();
    if (mode === "document") {
        const sx = view ? view.scrollX : scrollX;
        const sy = view ? view.scrollY : scrollY;
        return new DOMRect(rect.x - sx, rect.y - sy, rect.width, rect.height);
    }
    return rect;
}

// Keep moving pictures out of the static mirror. One callback per visible
// decoder, advanced by decoded frame callbacks, not by the scroll clock.
export class VideoPlane {
    private decoder?: HTMLVideoElement;
    private sourceEvents?: AbortController;
    private callback = 0;
    private frameVersion = 0;
    private presentedFrames = 0;
    private decoderEpoch = 0;
    private hasRVFC = false;
    private suspended = true;
    private lastUploadKey = "";
    private url = "";
    private rect = new DOMRect();
    private opacity = 0;
    private radius = 0;
    private cover = false;
    private mode: Position = "document";
    z = 0;

    constructor(readonly element: HTMLVideoElement, private wake: () => void) {}

    get hasPendingFrame() { return this.callback !== 0; }
    get decoderElement() { return this.decoder; }
    get documentRect() { return this.rect; }

    measure(mode: Position, z: number) {
        this.mode = mode;
        this.z = z;
        this.rect = positionRect(this.element, mode);
        const style = getComputedStyle(this.element);
        this.radius = parseFloat(style.borderTopLeftRadius) || 0;
        this.cover = style.objectFit === "cover";
        this.opacity = style.visibility === "visible" ? 1 : 0;
        for (let node: Element | null = this.element; node; node = node.parentElement) {
            // The source and its colour wrapper carry the colour-over-print
            // opacity; keep the printed riso video layer fully opaque.
            if (node.matches(".case-video video, .case-video-colour")) continue;
            this.opacity *= Number(getComputedStyle(node).opacity);
        }
    }

    suspend() {
        if (this.callback) {
            this.decoder?.cancelVideoFrameCallback(this.callback);
            this.callback = 0;
        }
        if (this.suspended) return;
        this.suspended = true;
        // Any frame presented while suspended is unseen, so force a fresh upload on reentry.
        this.frameVersion++;
        this.lastUploadKey = "";
        if (this.decoder !== this.element) this.decoder?.pause();
    }

    private source() {
        const source = this.element;
        if (!source.currentSrc || source.readyState < 2) return;
        if (source.currentSrc !== this.url) {
            this.dispose();
            this.url = source.currentSrc;
            this.decoderEpoch++;
            this.frameVersion = 0;
            this.presentedFrames = 0;
            this.lastUploadKey = "";
            if (new URL(this.url).origin === location.origin || source.crossOrigin) {
                this.decoder = source;
                this.sourceEvents = new AbortController();
                const onMediaChange = () => {
                    this.frameVersion++;
                    this.onFrame();
                };
                source.addEventListener("loadeddata", onMediaChange, { signal: this.sourceEvents.signal });
                source.addEventListener("seeked", onMediaChange, { signal: this.sourceEvents.signal });
            } else {
                // The existing background player doesn't set crossOrigin.
                // Never send that potentially opaque element to WebGL.
                const video = document.createElement("video");
                video.crossOrigin = "anonymous";
                video.muted = true;
                video.playsInline = true;
                video.onloadeddata = video.onseeked = () => {
                    this.frameVersion++;
                    this.onFrame();
                };
                video.src = this.url;
                this.decoder = video;
            }
            this.hasRVFC = typeof this.decoder.requestVideoFrameCallback === "function";
        }
        const decoder = this.decoder;
        if (!decoder || decoder.readyState < 2) return;
        if (decoder !== source) {
            if (!decoder.seeking && Math.abs(decoder.currentTime - source.currentTime) > 0.15) {
                decoder.currentTime = source.currentTime;
            }
            decoder.playbackRate = source.playbackRate;
            decoder.loop = source.loop;
            if (source.paused) decoder.pause();
            else if (decoder.paused) void decoder.play().catch(() => {});
        }
        return decoder;
    }

    private onFrame = () => {
        this.wake();
    };

    draw(stats: { bytesUploaded: number }, poster = false, view?: ViewportSnapshot) {
        const vw = view ? view.innerWidth : innerWidth;
        const vh = view ? view.innerHeight : innerHeight;
        const rect = clientRect(this.element, this.rect, this.mode, view);
        if (this.opacity <= 0 || !rect.width || !rect.height ||
            rect.bottom <= 0 || rect.top >= vh || rect.right <= 0 || rect.left >= vw) {
            this.suspend();
            return;
        }
        const decoder = this.source();
        if (!decoder) return;
        this.suspended = false;
        if (!poster && this.hasRVFC) {
            if (!this.callback) this.callback = decoder.requestVideoFrameCallback((_now, metadata) => {
                this.callback = 0;
                this.frameVersion++;
                this.presentedFrames = metadata?.presentedFrames ?? this.frameVersion;
                this.onFrame();
            });
        } else if (!poster && !decoder.paused) this.onFrame();

        const uploadKey = !poster && this.hasRVFC && decoder.videoWidth > 0 && decoder.videoHeight > 0
            ? `${this.url}|${this.decoderEpoch}|${decoder.videoWidth}x${decoder.videoHeight}|v${this.frameVersion}|p${this.presentedFrames}`
            : undefined;
        if (!uploadKey || uploadKey !== this.lastUploadKey) {
            stats.bytesUploaded += decoder.videoWidth * decoder.videoHeight * 4;
            if (uploadKey) this.lastUploadKey = uploadKey;
        }
        const crop: [number, number, number, number] = [0, 0, 1, 1];
        if (this.cover) {
            const ratio = rect.width / rect.height / (decoder.videoWidth / decoder.videoHeight);
            crop[2] = Math.min(1, ratio);
            crop[3] = Math.min(1, 1 / ratio);
            crop[0] = (1 - crop[2]) / 2;
            crop[1] = (1 - crop[3]) / 2;
        }
        return { rect, source: decoder, radius: this.radius, opacity: this.opacity, crop, uploadKey };
    }

    dispose() {
        this.suspend();
        this.sourceEvents?.abort();
        this.sourceEvents = undefined;
        if (this.decoder && this.decoder !== this.element) {
            this.decoder.onloadeddata = this.decoder.onseeked = null;
            this.decoder.removeAttribute("src");
            this.decoder.load();
        }
        this.decoder = undefined;
        this.hasRVFC = false;
        this.lastUploadKey = "";
        this.url = "";
    }
}
