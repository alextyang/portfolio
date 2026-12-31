import type { Layer, MediaBox, PrintGL } from "./printGL";

export type Source = HTMLVideoElement | HTMLCanvasElement;
export type Input<T = Source> = Omit<Layer, "texture"> & {
    source: T;
    slot?: string;
    uploadKey?: string;
};
export type Frost = Omit<Layer, "texture"> & { sigma: number; opacity: number };
export type Frame<T = Source> = {
    rect: DOMRect;
    dpr: number;
    x?: number;
    y?: number;
    layers: Input<T>[];
    glass?: Frost;
    video?: Omit<MediaBox, "baked">;
    colourMix?: number;
    figures?: MediaBox[];
    atom?: boolean;
    pool?: boolean;
    hole?: DOMRect;
    mirrorKey?: string;
    backdropKey?: string;
};

// Main-thread WebGL frame runner. Pool textures by slot for named layers,
// per <video> element for moving footage (with explicit release on teardown),
// and via a bounded positional scratch pool for transient canvases.
export class LiveFrame {
    private readonly slotTextures = new Map<string, WebGLTexture>();
    private readonly videoTextures = new Map<HTMLVideoElement, WebGLTexture>();
    private readonly scratchTextures: WebGLTexture[] = [];
    private readonly texKeys = new WeakMap<WebGLTexture, string>();
    private white?: WebGLTexture;

    constructor(private readonly gpu: PrintGL) {}

    private textureFor(source: Source | ImageBitmap, index: number, slot?: string) {
        if (slot) {
            let tex = this.slotTextures.get(slot);
            if (!tex) {
                tex = this.gpu.texture();
                this.slotTextures.set(slot, tex);
            }
            return tex;
        }
        if (typeof HTMLVideoElement !== "undefined" && source instanceof HTMLVideoElement) {
            let tex = this.videoTextures.get(source);
            if (!tex) {
                tex = this.gpu.texture();
                this.videoTextures.set(source, tex);
            }
            return tex;
        }
        return this.scratchTextures[index] ??= this.gpu.texture();
    }

    releaseVideo(video: HTMLVideoElement) {
        const tex = this.videoTextures.get(video);
        if (!tex) return;
        this.videoTextures.delete(video);
        this.texKeys.delete(tex);
        this.gpu.release(tex);
    }

    trimViewport(vw: number, vh: number) {
        this.gpu.trimViewport(vw, vh);
    }

    trim() {
        for (const tex of this.slotTextures.values()) {
            this.texKeys.delete(tex);
            this.gpu.release(tex);
        }
        this.slotTextures.clear();
        for (const tex of this.videoTextures.values()) {
            this.texKeys.delete(tex);
            this.gpu.release(tex);
        }
        this.videoTextures.clear();
        for (const tex of this.scratchTextures) {
            this.texKeys.delete(tex);
            this.gpu.release(tex);
        }
        this.scratchTextures.length = 0;
        this.gpu.trim();
    }

    draw(frame: Frame<Source | ImageBitmap>, target: HTMLCanvasElement | null) {
        const { layers, rect, dpr, x, y, glass, video, colourMix, figures, atom, pool, hole, mirrorKey, backdropKey } = frame;
        const gpu = this.gpu;
        const inputs: Layer[] = layers.map(({ source, slot, uploadKey, ...layer }, index) => {
            const texture = this.textureFor(source, index, slot);
            if (uploadKey === undefined || this.texKeys.get(texture) !== uploadKey) {
                gpu.upload(texture, source);
                if (uploadKey !== undefined) this.texKeys.set(texture, uploadKey);
                else this.texKeys.delete(texture);
            }
            return { ...layer, texture };
        });
        if (glass) {
            const { sigma, ...area } = glass;
            const texture = gpu.backdrop(inputs, area.rect, sigma, backdropKey);
            if (!this.white) {
                this.white = gpu.texture();
                gpu.upload(this.white, new ImageData(new Uint8ClampedArray([255, 255, 255, 255]), 1, 1));
            }
            inputs.push({ ...area, texture }, { ...area, texture: this.white, opacity: area.opacity * .8 });
        }
        gpu.draw(inputs, rect, dpr, target, { x, y, video, colourMix, figures, atom, pool, hole, mirrorKey });
    }
}
