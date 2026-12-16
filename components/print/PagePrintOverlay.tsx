"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { printFragment } from "../media/printImage";
import { PageMirror } from "./pageMirror";
import { usePagePrintMode } from "./printMode";

const plateVertex = /* glsl */ `
    varying vec2 vUv;
    void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
    }
`;

const plateFragment = /* glsl */ `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D uMirror;
    uniform vec2 uGrid;
    uniform vec2 uGridOrigin;

    float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
    }
    float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
                   mix(hash12(i + vec2(0.0, 1.0)), hash12(i + 1.0), u.x), u.y);
    }
    void main() {
        // Plate texture rows are y-down, as with the CPU DataTexture. The
        // framebuffer's bottom row stores document row zero deliberately.
        vec2 cell = floor(vUv * uGrid);
        vec2 documentCell = cell + uGridOrigin;
        vec3 rgb = vec3(0.0);
        // Box filter the source over a cell rather than point-sampling glyphs.
        for (int y = 0; y < 4; y++) {
            for (int x = 0; x < 4; x++) {
                vec2 uv = (cell + (vec2(float(x), float(y)) + 0.5) / 4.0) / uGrid;
                rgb += texture2D(uMirror, vec2(uv.x, 1.0 - uv.y)).rgb / 16.0;
            }
        }
        // Fixed levels 0..1 (no image percentiles or viewport vignette).
        float luminance = dot(rgb, vec3(0.299, 0.587, 0.114));
        // The CPU plate's radius-two, 0.9 unsharp mask keeps small, translucent
        // type from disappearing into the screen. Sample neighbouring cell
        // centres for this blur; the centre luminance above stays box-filtered.
        float blurred = 0.0;
        for (int y = -2; y <= 2; y++) {
            for (int x = -2; x <= 2; x++) {
                vec2 uv = (cell + vec2(float(x), float(y)) + 0.5) / uGrid;
                blurred += dot(texture2D(uMirror, vec2(uv.x, 1.0 - uv.y)).rgb, vec3(0.299, 0.587, 0.114)) / 25.0;
            }
        }
        luminance = clamp(luminance + 0.9 * (luminance - blurred), 0.0, 1.0);
        float d = clamp(0.5 + (1.0 - pow(luminance, 1.0 / 1.15) - 0.5) * 1.35, 0.0, 1.0);
        d = clamp((d - 0.03) / (0.82 - 0.03), 0.0, 1.0);
        float ground = 0.04 * (1.0 + 0.5 * (noise((documentCell + 0.5) * 0.005 + 7.0) - 0.5));
        d = ground + (1.0 - ground) * d;
        float angle = radians(17.6);
        vec2 c = documentCell + 0.5;
        vec2 screen = vec2(cos(angle) * c.x + sin(angle) * c.y,
                          -sin(angle) * c.x + cos(angle) * c.y) / 2.5;
        float threshold = 0.5 + 0.25 * (cos(6.28318530718 * screen.x) + cos(6.28318530718 * screen.y));
        float jitter = (hash12(documentCell + 7.0) - 0.5) * 0.12;
        float ink = step(threshold, d + jitter);
        if (d < 0.08 && hash12(documentCell + 71.3) < 0.004) ink = 1.0;
        float mx = max(max(rgb.r, rgb.g), rgb.b), mn = min(min(rgb.r, rgb.g), rgb.b);
        float sat = mx > 0.0 ? (mx - mn) / mx : 0.0;
        float white = (1.0 - smoothstep(0.03, 0.18, sat)) * smoothstep(0.86, 0.99, mx);
        gl_FragColor = vec4(ink, d, white, 1.0);
    }
`;

const printVertex = /* glsl */ `
    varying vec2 vUv;
    void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
`;

function LivePagePrint() {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        let renderer: THREE.WebGLRenderer;
        try {
            renderer = new THREE.WebGLRenderer({ canvas, alpha: false, antialias: false });
        } catch (error) {
            console.warn("Page print could not start; showing the DOM.", error);
            return;
        }
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.debug.onShaderError = () => { throw new Error("Page print shader failed to compile"); };
        let dirty = true;
        let disposed = false;
        const invalidate = () => { dirty = true; };
        const mirror = new PageMirror(invalidate);
        // Keep the encoded RGB values for the CPU plate's luminance convention.
        const texture = new THREE.CanvasTexture(mirror.canvas);
        texture.colorSpace = THREE.NoColorSpace;
        texture.generateMipmaps = false;
        texture.minFilter = texture.magFilter = THREE.LinearFilter;
        const plate = new THREE.WebGLRenderTarget(1, 1, {
            minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
            depthBuffer: false, stencilBuffer: false,
        });
        const grid = new THREE.Vector2();
        const origin = new THREE.Vector2();
        const plateMaterial = new THREE.ShaderMaterial({
            vertexShader: plateVertex, fragmentShader: plateFragment,
            uniforms: { uMirror: { value: texture }, uGrid: { value: grid }, uGridOrigin: { value: origin } },
            depthTest: false, depthWrite: false,
        });
        const paper = new THREE.Color().setRGB(238 / 255, 239 / 255, 243 / 255, THREE.SRGBColorSpace);
        const ink = new THREE.Color().setRGB(45 / 255, 56 / 255, 138 / 255, THREE.SRGBColorSpace);
        ink.r /= paper.r;
        ink.g /= paper.g;
        ink.b /= paper.b;
        const printMaterial = new THREE.ShaderMaterial({
            vertexShader: printVertex, fragmentShader: printFragment,
            uniforms: {
                uImage: { value: texture }, uPlate: { value: plate.texture },
                uGrid: { value: grid }, uGridOrigin: { value: origin },
                uResolution: { value: new THREE.Vector2() },
                uPaper: { value: paper }, uInk: { value: ink },
                uSpread: { value: 0 }, uSeed: { value: 7 },
                uReveal: { value: 0 }, uKeyWhite: { value: 0 },
            },
            depthTest: false, depthWrite: false, toneMapped: false,
        });
        const plateGeometry = new THREE.PlaneGeometry(2, 2);
        const printGeometry = new THREE.PlaneGeometry(1, 1);
        const plateScene = new THREE.Scene();
        plateScene.add(new THREE.Mesh(plateGeometry, plateMaterial));
        const printScene = new THREE.Scene();
        const quad = new THREE.Mesh(printGeometry, printMaterial);
        printScene.add(quad);
        const camera = new THREE.OrthographicCamera(0, 1, 1, 0, 0.1, 10);
        camera.position.z = 1;

        const observer = new MutationObserver((records) => {
            if (records.some(({ target }) => {
                const element = target instanceof Element ? target : target.parentElement;
                return !element?.closest("[data-page-print-overlay]");
            })) invalidate();
        });
        observer.observe(document.body, { subtree: true, characterData: true, attributes: true, childList: true });
        const resizeObserver = new ResizeObserver(invalidate);
        resizeObserver.observe(document.body);
        window.addEventListener("scroll", invalidate, true);
        window.addEventListener("resize", invalidate);
        document.addEventListener("selectionchange", invalidate);
        document.addEventListener("load", invalidate, true);
        document.addEventListener("loadeddata", invalidate, true);
        document.fonts.addEventListener("loadingdone", invalidate);
        void document.fonts.ready.then(() => { if (!disposed) invalidate(); });
        const onContextLost = (event: Event) => {
            event.preventDefault();
            canvas.style.visibility = "hidden";
        };
        canvas.addEventListener("webglcontextlost", onContextLost);
        canvas.addEventListener("webglcontextrestored", invalidate);

        let frameId = 0;
        let frames = 0;
        let lastStats = 0;
        let previousDpr = 0;
        const stats = new URLSearchParams(window.location.search).get("stats") === "1";
        const frame = () => {
            frameId = requestAnimationFrame(frame);
            const dpr = window.devicePixelRatio || 1;
            if (dpr !== previousDpr) dirty = true;
            const animated = document.getAnimations().some((animation) => animation.playState === "running");
            if (renderer.getContext().isContextLost() || (!dirty && !animated && !mirror.hasPlayingVideo)) return;
            dirty = false;
            try {
                const start = performance.now();
                const width = window.innerWidth, height = window.innerHeight;
                const cellCss = Math.max(0.75, 1.5 / dpr);
                // Whole document cells plus one cell on each edge. The quad's
                // fractional offset carries both the lattice and paper as we scroll.
                const gw = Math.ceil(width / cellCss) + 3;
                const gh = Math.ceil(height / cellCss) + 3;
                origin.set(Math.floor(window.scrollX / cellCss) - 1, Math.floor(window.scrollY / cellCss) - 1);
                grid.set(gw, gh);
                const left = origin.x * cellCss - window.scrollX;
                const top = origin.y * cellCss - window.scrollY;
                mirror.paint({ width: gw * cellCss, height: gh * cellCss, left, top, dpr });
                const mirrorMs = performance.now() - start;
                texture.needsUpdate = true;
                if (plate.width !== gw || plate.height !== gh) plate.setSize(gw, gh);
                if (previousDpr !== dpr || canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
                    renderer.setPixelRatio(dpr);
                    renderer.setSize(width, height, false);
                    previousDpr = dpr;
                }
                camera.right = width;
                camera.top = height;
                camera.updateProjectionMatrix();
                quad.scale.set(gw * cellCss, gh * cellCss, 1);
                quad.position.set(left + gw * cellCss / 2, height - top - gh * cellCss / 2, 0);
                printMaterial.uniforms.uResolution.value.set(gw * cellCss * dpr, gh * cellCss * dpr);
                const gpuStart = performance.now();
                renderer.setRenderTarget(plate);
                renderer.render(plateScene, camera);
                renderer.setRenderTarget(null);
                renderer.render(printScene, camera);
                const gpuFrameMs = performance.now() - gpuStart;
                canvas.style.visibility = "visible";
                frames++;
                if (stats && performance.now() - lastStats >= 1000) {
                    // CPU submission time is an approximation, not a GPU timer query.
                    console.info("[page-print]", { mirrorMs: +mirrorMs.toFixed(2), gpuFrameMs: +gpuFrameMs.toFixed(2), frames });
                    canvas.dataset.printStats = JSON.stringify({ mirrorMs, gpuFrameMs, frames });
                    lastStats = performance.now();
                }
            } catch (error) {
                cancelAnimationFrame(frameId);
                canvas.style.visibility = "hidden";
                console.warn("Page print stopped; showing the DOM.", error);
            }
        };
        frameId = requestAnimationFrame(frame);
        return () => {
            disposed = true;
            cancelAnimationFrame(frameId);
            observer.disconnect();
            resizeObserver.disconnect();
            window.removeEventListener("scroll", invalidate, true);
            window.removeEventListener("resize", invalidate);
            document.removeEventListener("selectionchange", invalidate);
            document.removeEventListener("load", invalidate, true);
            document.removeEventListener("loadeddata", invalidate, true);
            document.fonts.removeEventListener("loadingdone", invalidate);
            canvas.removeEventListener("webglcontextlost", onContextLost);
            canvas.removeEventListener("webglcontextrestored", invalidate);
            mirror.dispose();
            texture.dispose();
            plate.dispose();
            plateMaterial.dispose();
            printMaterial.dispose();
            plateGeometry.dispose();
            printGeometry.dispose();
            renderer.dispose();
        };
    }, []);

    return <canvas ref={canvasRef} data-page-print-overlay aria-hidden="true" style={{
        position: "fixed", inset: 0, width: "100%", height: "100%",
        pointerEvents: "none", zIndex: 2147483647, visibility: "hidden",
    }} />;
}

export default function PagePrintOverlay() {
    const enabled = usePagePrintMode();
    return enabled ? <LivePagePrint /> : null;
}
