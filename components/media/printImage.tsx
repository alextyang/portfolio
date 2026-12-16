"use client";

import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { ErrorBoundary } from "next/dist/client/components/error-boundary";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";

import { printFragment } from "./printFragment";
export { printFragment } from "./printFragment";
import { getPrintPlate, printSeed } from "./printPlate";

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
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
