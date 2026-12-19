import type { Layer, MediaBox, PrintGL } from "./printGL";

export type Source = HTMLVideoElement | HTMLCanvasElement;
export type Input<T = Source> = Omit<Layer, "texture"> & { source: T };
export type Frost = Omit<Layer, "texture"> & { sigma: number; opacity: number };
export type Frame<T = Source> = {
    rect: DOMRect;
    dpr: number;
    layers: Input<T>[];
    glass?: Frost;
    video?: Omit<MediaBox, "baked">;
    figures?: Omit<MediaBox, "baked">[];
    atom?: boolean;
};

// Main-thread WebGL frame runner. Keep a small texture pool across frames
// rather than allocating a texture per decoded video frame.
export class LiveFrame {
    private readonly textures: WebGLTexture[] = [];
    private white?: WebGLTexture;

    constructor(private readonly gpu: PrintGL) {}

    draw(frame: Frame<Source | ImageBitmap>, target: HTMLCanvasElement | null) {
        const { layers, rect, dpr, glass, video, figures, atom } = frame;
        const gpu = this.gpu;
        const inputs: Layer[] = layers.map(({ source, ...layer }, i) => {
            const texture = this.textures[i] ??= gpu.texture();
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
        gpu.draw(inputs, rect, dpr, target, { video, figures, atom });
    }
}
