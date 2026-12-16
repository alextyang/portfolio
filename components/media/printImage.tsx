"use client";

import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { ErrorBoundary } from "next/dist/client/components/error-boundary";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";

import { getPrintPlate, printSeed } from "./printPlate";

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Fragment shader body shared by the harness and the three.js port.
// Works in linear colour; the host decodes/encodes sRGB around it.
export const printFragment = /* glsl */ `
    precision highp float;

    varying vec2 vUv;

    uniform sampler2D uPlate;     // R dithered ink, G continuous density, B white mask
    uniform sampler2D uImage;     // original image
    uniform vec2  uGrid;          // plate size in halftone cells
    uniform vec2  uGridOrigin;    // document cell offset; zero for posters
    uniform vec2  uResolution;    // drawing-buffer size of this quad
    uniform vec3  uInk;           // linear transmittance of one ink layer
    uniform vec3  uPaper;         // linear paper colour
    uniform float uSpread;        // dot gain (ink spread), 0..0.25
    uniform float uSeed;
    uniform float uReveal;        // 0 = print, 1 = original image
    uniform float uKeyWhite;      // 1 = paper becomes transparent

    float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
    }

    float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
                   mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
    }

    float fbm(vec2 p) {
        float a = 0.5;
        float s = 0.0;
        for (int i = 0; i < 4; i++) {
            s += a * vnoise(p);
            p = p * 2.03 + 17.17;
            a *= 0.5;
        }
        return s;
    }

    vec4 plateAt(vec2 cell) {
        return texture2D(uPlate, (cell + 0.5) / uGrid);
    }

    // Gaussian reconstruction of the dither: neighbouring ink cells merge into
    // the soft, blobby dots that ink makes when it wicks into paper.
    float inkField(vec2 g, float sigma) {
        vec2 base = floor(g - 0.5);
        float acc = 0.0;
        float wsum = 0.0;
        float k = 1.0 / (2.0 * sigma * sigma);
        for (int j = -1; j <= 2; j++) {
            for (int i = -1; i <= 2; i++) {
                vec2 cell = base + vec2(float(i), float(j));
                vec2 d = g - (cell + 0.5);
                float w = exp(-dot(d, d) * k);
                acc += w * plateAt(cell).r;
                wsum += w;
            }
        }
        return acc / wsum;
    }

    void main() {
        // Halftone grid coordinates, y down to match the plate rows.
        vec2 g = vec2(vUv.x, 1.0 - vUv.y) * uGrid;
        vec2 documentG = g + uGridOrigin;
        vec2 s = documentG + uSeed * 31.7;

        // Paper does not hold a perfect grid: warp dot positions slightly.
        vec2 warp = vec2(vnoise(s * 0.45), vnoise(s * 0.45 + 41.3)) - 0.5;
        vec2 gw = g + warp * 0.35;

        float field = inkField(gw, 0.55);
        float density = texture2D(uPlate, vec2(vUv.x, 1.0 - vUv.y)).g;

        // Ragged dot edges: fibre-scale noise on the ink threshold.
        float edge = (fbm(s * 2.4) - 0.5) * 0.3 + (hash12(floor(documentG * 3.0) + uSeed) - 0.5) * 0.06;
        float thr = 0.5 - uSpread;
        float ink = smoothstep(thr - 0.2, thr + 0.2, field + edge);

        // Ink film thickness: blotchy roller coverage, pooling in solids.
        float mottle = fbm(s * 0.07);
        float streak = vnoise(vec2(s.x * 0.01, s.y * 0.35));
        float film = 0.9 + 0.2 * mottle + 0.08 * (streak - 0.5);
        film *= 1.0 + 0.12 * smoothstep(0.55, 0.95, field) * smoothstep(0.6, 1.0, density);
        // Pinholes where ink failed to transfer.
        vec2 pinCell = floor(documentG * 1.5);
        vec2 pinOff = vec2(hash12(pinCell + 3.1), hash12(pinCell + 8.7)) * 0.6 + 0.2;
        float pinR = length(fract(documentG * 1.5) - pinOff);
        float pin = step(0.93, hash12(pinCell + uSeed * 5.0)) * (1.0 - smoothstep(0.12, 0.3, pinR))
                  * smoothstep(0.45, 0.75, fbm(s * 0.12 + 3.0));
        ink *= 1.0 - 0.85 * pin;

        // Light haze of ink around dense areas (optical dot gain / scan blur).
        float haze = 0.16 * smoothstep(0.05, 0.9, field);
        float layers = ink * film + haze * (1.0 - ink);

        // Paper: cool off-white, fibres and tooth.
        float fibre = vnoise(vec2(s.x * 0.35, s.y * 3.0)) * 0.6 + vnoise(vec2(s.x * 2.8, s.y * 0.3)) * 0.4;
        float tooth = hash12(floor(documentG * 3.0) + 91.0);
        vec3 paper = uPaper * (1.0 + (fibre - 0.5) * 0.05 + (tooth - 0.5) * 0.035 + (mottle - 0.5) * 0.03);

        vec3 transmit = pow(uInk, vec3(layers));
        vec3 printCol = paper * transmit;
        float printAlpha = 1.0;
        if (uKeyWhite > 0.5) {
            printAlpha = clamp(1.0 - dot(transmit, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
            printCol = printAlpha > 1e-4 ? pow(uInk, vec3(max(layers, 1.0))) : vec3(0.0);
        }

        // Reveal: ink lifts off cell by cell, lightest ink first.
        vec3 img = texture2D(uImage, vUv).rgb;
        float imgAlpha = 1.0 - uKeyWhite * texture2D(uPlate, vec2(vUv.x, 1.0 - vUv.y)).b;
        float trigger = 0.55 * hash12(floor(gw + uGridOrigin) + 13.0) + 0.45 * smoothstep(0.0, 1.0, density);
        float r = smoothstep(trigger * 0.8, trigger * 0.8 + 0.2, uReveal);

        vec4 pmPrint = vec4(printCol * printAlpha, printAlpha);
        vec4 pmImage = vec4(img * imgAlpha, imgAlpha);
        vec4 pm = mix(pmPrint, pmImage, r);
        vec3 rgb = pm.a > 1e-5 ? pm.rgb / pm.a : vec3(0.0);
        gl_FragColor = vec4(rgb, pm.a);
        #include <colorspace_fragment>
    }
`;

function srgbToLinear(c: number) {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

const PRINT_DEFAULTS = {
    // ink = blue riso ink measured from the references (sRGB 0..255)
    ink: [45, 56, 138],
    paper: [238, 239, 243],
    spread: 0.0,
    cellCss: 0.75, // halftone cell size in CSS pixels
};

export type PrintImageMeshProps = {
    imageUrl: string;
    width: number;
    height: number;
    resolutionWidth: number;
    resolutionHeight: number;
    cssWidth?: number;
    cssHeight?: number;
    position?: [number, number, number];
    cellTransitionDuration?: number;
    isHovered?: boolean;
    keyWhiteToAlpha?: boolean;
};

export function PrintImageMesh({
    imageUrl, width, height, resolutionWidth, resolutionHeight,
    cssWidth = width, cssHeight = height, position = [0, 0, 0],
    cellTransitionDuration = 0.72, isHovered = false, keyWhiteToAlpha = false,
}: PrintImageMeshProps) {
    const imageTex = useLoader(THREE.TextureLoader, imageUrl);
    const { gl } = useThree();
    const matRef = useRef<THREE.ShaderMaterial>(null!);
    const hoverProgressRef = useRef(0);
    const cellCss = Math.max(PRINT_DEFAULTS.cellCss, 1.5 / gl.getPixelRatio());
    const gw = Math.max(1, Math.round(cssWidth / cellCss));
    const gh = Math.max(1, Math.round(cssHeight / cellCss));
    const configuredImageTex = useMemo(() => {
        const tex = imageTex.clone();
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.generateMipmaps = false;
        tex.needsUpdate = true;
        return tex;
    }, [imageTex]);
    const plateTex = useMemo(() => {
        const plate = getPrintPlate(imageUrl, imageTex.image as HTMLImageElement, gw, gh, keyWhiteToAlpha);
        const tex = new THREE.DataTexture(plate.data, gw, gh, THREE.RGBAFormat, THREE.UnsignedByteType);
        tex.minFilter = tex.magFilter = THREE.NearestFilter;
        tex.colorSpace = THREE.NoColorSpace;
        tex.flipY = false;
        tex.generateMipmaps = false;
        tex.needsUpdate = true;
        return tex;
    }, [imageUrl, imageTex, gw, gh, keyWhiteToAlpha]);
    const [uniforms] = useState(() => {
        const paper = PRINT_DEFAULTS.paper.map(c => srgbToLinear(c / 255));
        const ink = PRINT_DEFAULTS.ink.map((c, i) => srgbToLinear(c / 255) / paper[i]);
        return {
            uImage: { value: configuredImageTex },
            uPlate: { value: plateTex },
            uGrid: { value: new THREE.Vector2(gw, gh) },
            uGridOrigin: { value: new THREE.Vector2(0, 0) },
            uResolution: { value: new THREE.Vector2(resolutionWidth, resolutionHeight) },
            uInk: { value: new THREE.Vector3(...ink) },
            uPaper: { value: new THREE.Vector3(...paper) },
            uSpread: { value: PRINT_DEFAULTS.spread },
            uSeed: { value: printSeed(imageUrl) },
            uReveal: { value: 0 },
            uKeyWhite: { value: keyWhiteToAlpha ? 1 : 0 },
        };
    });
    useEffect(() => () => configuredImageTex.dispose(), [configuredImageTex]);
    useEffect(() => () => plateTex.dispose(), [plateTex]);

    useFrame((_, delta) => {
        if (!matRef.current) return;
        const u = matRef.current.uniforms;
        u.uImage.value = configuredImageTex;
        u.uPlate.value = plateTex;
        u.uGrid.value.set(gw, gh);
        u.uResolution.value.set(resolutionWidth, resolutionHeight);
        u.uSeed.value = printSeed(imageUrl);
        u.uKeyWhite.value = keyWhiteToAlpha ? 1 : 0;
        // Accelerate into the final image; reversing preserves the current position.
        const dir = isHovered ? 1 : -1;
        hoverProgressRef.current = THREE.MathUtils.clamp(
            hoverProgressRef.current + dir * delta / cellTransitionDuration, 0, 1
        );
        const progress = hoverProgressRef.current;
        u.uReveal.value = 0.4 * progress + 0.6 * progress * progress * progress;
    });

    return (
        <mesh position={position} scale={[width, height, 1]}>
            <planeGeometry args={[1, 1]} />
            <shaderMaterial
                ref={matRef}
                vertexShader={vertexShader}
                fragmentShader={printFragment}
                uniforms={uniforms}
                toneMapped={false}
                transparent
            />
        </mesh>
    );
}

function PrintCanvasPlane(
    props: Omit<PrintImageMeshProps, "width" | "height" | "resolutionWidth" | "resolutionHeight" | "cssWidth" | "cssHeight">
) {
    const { gl, size, viewport } = useThree();
    return (
        <PrintImageMesh
            {...props}
            cssWidth={size.width}
            cssHeight={size.height}
            width={viewport.width}
            height={viewport.height}
            resolutionWidth={size.width * gl.getPixelRatio()}
            resolutionHeight={size.height * gl.getPixelRatio()}
        />
    );
}

export type PrintImageProps = {
    imageUrl: string;
    height?: number;
    width?: number;
    dpr?: number;
    cellTransitionDuration?: number;
    keyWhiteToAlpha?: boolean;
    className?: string;
    isHovered?: boolean;
};

export default function PrintImage({
    imageUrl,
    height = 700,
    width = 300,
    dpr = 3,
    cellTransitionDuration = 0.72,
    keyWhiteToAlpha = false,
    className = "",
    isHovered: externalHovered,
}: PrintImageProps) {
    const [isHovered, setIsHovered] = useState(false);
    const [canvasKey, setCanvasKey] = useState(0);

    const handleContextLost = useCallback((event: Event) => {
        event.preventDefault();
        setCanvasKey((c) => c + 1);
    }, []);

    return (
        <ErrorBoundary errorComponent={() => <div style={{ height, background: "lightgray", width }} />}>
            <div
                className={className}
                style={{ height, background: "transparent", width }}
                onMouseEnter={() => setIsHovered(true)}
                onMouseLeave={() => setIsHovered(false)}
            >
                <Canvas
                    key={canvasKey}
                    orthographic
                    dpr={dpr}
                    frameloop="always"
                    gl={{ alpha: true }}
                    camera={{ position: [0, 0, 5], zoom: 100 }}
                    onCreated={({ gl }) => {
                        gl.setClearColor("#000000", 0);
                        gl.domElement.addEventListener("webglcontextlost", handleContextLost, { once: true });
                    }}
                >
                    <PrintCanvasPlane
                        imageUrl={imageUrl}
                        isHovered={externalHovered ?? isHovered}
                        cellTransitionDuration={cellTransitionDuration}
                        keyWhiteToAlpha={keyWhiteToAlpha}
                    />
                </Canvas>
            </div>
        </ErrorBoundary>
    );
}
