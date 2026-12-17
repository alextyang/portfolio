import type { PrintGL } from "./printGL";

export type Position = "document" | "fixed" | "sticky";

export function positionRect(element: Element, mode: Position) {
    const rect = element.getBoundingClientRect();
    if (mode === "document") {
        rect.x += scrollX;
        rect.y += scrollY;
    }
    return rect;
}

export function clientRect(element: Element, rect: DOMRect, mode: Position) {
    if (mode === "sticky") return element.getBoundingClientRect();
    if (mode === "document") return new DOMRect(rect.x - scrollX, rect.y - scrollY, rect.width, rect.height);
    return rect;
}

// Keep moving pictures out of the static mirror. One texture per visible
// decoder, advanced by decoded frame callbacks, not by the scroll clock.
export class VideoPlane {
    private texture?: WebGLTexture;
    private decoder?: HTMLVideoElement;
    private callback = 0;
    private fresh = true;
    private url = "";
    private failed = false;
    private rect = new DOMRect();
    private opacity = 0;
    private radius = 0;
    private cover = false;
    private mode: Position = "document";
    z = 0;

    constructor(readonly element: HTMLVideoElement, private gpu: PrintGL, private wake: () => void) {}

    measure(mode: Position, z: number) {
        this.mode = mode;
        this.z = z;
        this.rect = positionRect(this.element, mode);
        const style = getComputedStyle(this.element);
        this.radius = parseFloat(style.borderTopLeftRadius) || 0;
        this.cover = style.objectFit === "cover";
        this.opacity = style.visibility === "visible" ? 1 : 0;
        for (let node: Element | null = this.element; node; node = node.parentElement) {
            // The source's own opacity is the colour crossfade, not ink.
            if (node !== this.element || !node.matches(".case-video video")) {
                this.opacity *= Number(getComputedStyle(node).opacity);
            }
        }
    }

    suspend() {
        if (this.callback) this.decoder?.cancelVideoFrameCallback(this.callback);
        this.callback = 0;
        if (this.decoder !== this.element) this.decoder?.pause();
        if (this.texture) this.gpu.release(this.texture);
        this.texture = undefined;
    }

    private source() {
        const source = this.element;
        if (!source.currentSrc || source.readyState < 2) return;
        if (source.currentSrc !== this.url) {
            this.dispose();
            this.url = source.currentSrc;
            this.failed = false;
            if (new URL(this.url).origin === location.origin || source.crossOrigin) {
                this.decoder = source;
            } else {
                // The existing background player doesn't set crossOrigin.
                // Never send that potentially opaque element to WebGL.
                const video = document.createElement("video");
                video.crossOrigin = "anonymous";
                video.muted = true;
                video.playsInline = true;
                video.onloadeddata = video.onseeked = this.onFrame;
                video.src = this.url;
                this.decoder = video;
            }
        }
        const decoder = this.decoder;
        if (!decoder || decoder.readyState < 2 || this.failed) return;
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
        this.fresh = true;
        this.wake();
    };

    draw(stats: { bytesUploaded: number }, poster = false) {
        const rect = clientRect(this.element, this.rect, this.mode);
        if (this.opacity <= 0 || !rect.width || !rect.height || rect.bottom <= 0 || rect.top >= innerHeight) {
            this.suspend();
            return;
        }
        const decoder = this.source();
        if (!decoder) return;
        if (poster) this.fresh = true;
        else if (typeof decoder.requestVideoFrameCallback === "function") {
            if (!this.callback) this.callback = decoder.requestVideoFrameCallback(() => {
                this.callback = 0;
                this.onFrame();
            });
        } else if (!decoder.paused) this.onFrame();

        if (this.fresh || !this.texture) {
            this.texture ??= this.gpu.texture();
            try {
                stats.bytesUploaded += this.gpu.video(this.texture, decoder);
            } catch {
                // Unsupported formats and opaque responses simply leave paper.
                this.failed = true;
                this.suspend();
                return;
            }
            this.fresh = false;
        }
        const crop: [number, number, number, number] = [0, 0, 1, 1];
        if (this.cover) {
            const ratio = rect.width / rect.height / (decoder.videoWidth / decoder.videoHeight);
            crop[2] = Math.min(1, ratio);
            crop[3] = Math.min(1, 1 / ratio);
            crop[0] = (1 - crop[2]) / 2;
            crop[1] = (1 - crop[3]) / 2;
        }
        return { rect, texture: this.texture, radius: this.radius, opacity: this.opacity, crop };
    }

    dispose() {
        this.suspend();
        if (this.decoder && this.decoder !== this.element) {
            this.decoder.onloadeddata = this.decoder.onseeked = null;
            this.decoder.removeAttribute("src");
            this.decoder.load();
        }
        this.decoder = undefined;
        this.url = "";
    }
}
