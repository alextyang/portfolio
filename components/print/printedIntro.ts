import type { PageMirror } from "./pageMirror";
import { place, type Stats } from "./printBands";
import type { PrintGL } from "./printGL";

// The rotating line is the one moving part of the home foreground. Each
// word gets a tiny transparent print once at its resting position. Animate
// that surface, not the DOM feeding the mirror or a band on every tick.
export class PrintedIntro {
    private readonly words = new Map<HTMLElement, HTMLCanvasElement>();
    private texture?: WebGLTexture;

    constructor(private host: HTMLElement, private gpu: PrintGL, private mirror: PageMirror, private d: number) {}

    sync(stats: Stats) {
        for (const [word, canvas] of this.words) {
            if (!word.isConnected) {
                canvas.remove();
                this.words.delete(word);
            }
        }
        for (const word of document.querySelectorAll<HTMLElement>("span[data-print-word]")) {
            this.mirror.separate.add(word);
            const d = this.d, box = word.getBoundingClientRect();
            if (!box.width || !box.height) continue;
            const x = Math.floor((box.x + scrollX) * d) - 4, y = Math.floor((box.y + scrollY) * d) - 4;
            const width = Math.ceil(box.width * d) + 9, height = Math.ceil(box.height * d) + 9;
            const rect = new DOMRect(x / d, y / d, width / d, height / d);
            const old = this.words.get(word);
            const canvas = old ?? document.createElement("canvas");
            if (!old || old.width !== width || old.height !== height ||
                parseFloat(old.style.left) !== rect.x || parseFloat(old.style.top) !== rect.y) {
                place(canvas, rect, d);
                const mask = this.mirror.paint({
                    left: rect.x - scrollX, top: rect.y - scrollY, width: rect.width, height: rect.height, dpr: d,
                }, word);
                const texture = this.texture ??= this.gpu.texture();
                this.gpu.allocate(texture, width, height);
                stats.bytesUploaded += this.gpu.patch(texture, 0, 0, mask);
                this.gpu.draw([{ texture, rect }], rect, d, canvas, { foreground: true });
                stats.tilesPainted++;
                stats.bandsPrinted++;
            }
            if (!old) {
                canvas.dataset.printIntro = "";
                this.words.set(word, canvas);
                this.host.append(canvas);
                const [delay, duration] = word.dataset.printWord!.split(",").map(Number);
                canvas.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }],
                    { delay, duration, fill: "backwards", easing: "cubic-bezier(.16,1,.3,1)" });
            }
            if (word.hasAttribute("data-fade-out") && !canvas.style.opacity) {
                canvas.style.transition = "opacity 450ms ease-in";
                canvas.style.opacity = "0";
            }
        }
    }

    dispose() {
        for (const canvas of this.words.values()) canvas.remove();
        if (this.texture) this.gpu.release(this.texture);
    }
}
