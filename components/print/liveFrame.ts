import type { Layer, MediaBox, PrintGL } from "./printGL";

export type Source = HTMLVideoElement | HTMLCanvasElement;
export type Input<T = Source> = Omit<Layer, "texture"> & {
    source: T;
    slot?: string;
};
export type Frost = Omit<Layer, "texture"> & { sigma: number; opacity: number };
export type Frame<T = Source> = {
    rect: DOMRect;
    dpr: number;
    layers: Input<T>[];
    glass?: Frost;
    video?: Omit<MediaBox, "baked">;
    figures?: MediaBox[];
    atom?: boolean;
    pool?: boolean;
};

// Main-thread WebGL frame runner. Pool textures by slot for named layers,
// per <video> element for moving footage, and via a bounded positional scratch
// pool for transient canvases (so temporary SvgPrinter/FramePrinter canvases
// never accumulate unreleased GPU textures).
export class LiveFrame {
    private readonly slotTextures = new Map<string, WebGLTexture>();
    private readonly videoTextures = new WeakMap<HTMLVideoElement, WebGLTexture>();
    private readonly scratchTextures: WebGLTexture[] = [];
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

    draw(frame: Frame<Source | ImageBitmap>, target: HTMLCanvasElement | null) {
        const { layers, rect, dpr, glass, video, figures, atom, pool } = frame;
        const gpu = this.gpu;
        const inputs: Layer[] = layers.map(({ source, slot, ...layer }, index) => {
            const texture = this.textureFor(source, index, slot);
            gpu.upload(texture, source);
            return { ...layer, texture };
        });
        if (glass) {
            const { sigma, ...area } = glass;
            const texture = gpu.backdrop(inputs, area.rect, sigma);
            if (!this.white) {
                this.white = gpu.texture();
                gpu.upload(this.white, new ImageData(new Uint8ClampedArray([255, 255, 255, 255]), 1, 1));
            }
            inputs.push({ ...area, texture }, { ...area, texture: this.white, opacity: area.opacity * .8 });
        }
        gpu.draw(inputs, rect, dpr, target, { video, figures, atom, pool });
    }
}
