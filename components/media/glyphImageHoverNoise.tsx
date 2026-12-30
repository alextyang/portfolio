"use client";

import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { ErrorBoundary } from "next/dist/client/components/error-boundary";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { CampfireGlowMap } from "./campfireGlow";
import { glyphHoverProgress } from "./glyphHoverConfig";

function srgbToLinearChannel(c: number): number {
    const clamped = Math.max(0, Math.min(1, c));
    return clamped <= 0.04045 ? clamped / 12.92 : Math.pow((clamped + 0.055) / 1.055, 2.4);
}

const ZERO_RGB: readonly [number, number, number] = [0, 0, 0];

const RAMP = ".,:;i1tfLCG08@"; // Glyph ramp from light to dark
const FONT_CSS = "400 128px Mono, system-ui, -apple-system, Segoe UI, Arial";

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
    precision highp float;

    varying vec2 vUv;

    uniform sampler2D uImage;
    uniform sampler2D uRevealImage;
    uniform float uHasRevealImage;
    uniform sampler2D uFont;

    uniform vec2  uResolution;
    uniform vec2  uFontGrid;
    uniform float uCharCount;
    uniform float uCoarseCell;      // cell1 — idle
    uniform float uMediumCell;      // cell2
    uniform float uMediumFineCell;  // cell3
    uniform float uFineCell;        // cell4 — fully hovered
    uniform float uSample;
    uniform float uPadding;
    uniform float uTime;
    uniform float uJitter;
    uniform vec2  uImageSize;
    uniform float uEdgeStrength;
    uniform float uEdgeMix;
    uniform float uHoverProgress;    // 0..2.4 (or 0..1.8 when uShowGlyphOnHover = 1.0)
    uniform float uShowGlyphOnHover; // 1.0 = stop at fine glyphs, no phase 4 raw mix
    uniform float uStagger;          // 0..1, how spread-out the per-cell stagger is
    uniform float uKeyWhiteToAlpha;  // 1.0 = key out white/near-white backgrounds
    uniform float uInkStroke;        // >0: line width as fraction of poster width (Genre Project)
    uniform float uRevealInk;        // 1.0 = derive glyph ink from uRevealImage (Campfire)
    uniform sampler2D uGlowMap;      // low-res blurred fire brightness map (Campfire)
    uniform float uGlowStrength;     // >0: enable campfire glyph glow
    uniform vec3  uGlowInnerColor;   // linear RGB amber/orange near fire
    uniform vec3  uGlowOuterColor;   // linear RGB paler amber away from fire
    uniform vec3  uBgDotColor;       // linear RGB tint for resting background dots (default black)
    uniform float uBgDotWeight;      // 0 = regular dot weight, >0 = heavier background dots
    uniform float uPrintTexture;     // 0..1, subtle static plate-matched pixel dither anchored to poster pixels
    uniform vec2  uPrintTextureScale; // logical poster coordinates for static print texture

    float hash12(vec2 p) {
        float h = dot(p, vec2(127.1, 311.7));
        return fract(sin(h) * 43758.5453123);
    }

    vec2 hash22(vec2 p) {
        return vec2(hash12(p), hash12(p + 19.19));
    }

    // Match components/print/plate.ts hash so pixel jitter stays crisp and band-free.
    float plateHash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
    }

    vec3 linearToSrgb(vec3 c) {
        vec3 clamped = max(c, vec3(0.0));
        vec3 lo = clamped * 12.92;
        vec3 hi = 1.055 * pow(max(clamped, vec3(0.00001)), vec3(1.0 / 2.4)) - 0.055;
        return mix(lo, hi, step(vec3(0.0031308), clamped));
    }

    vec3 srgbToLinear(vec3 c) {
        vec3 clamped = max(c, vec3(0.0));
        vec3 lo = clamped / 12.92;
        vec3 hi = pow((clamped + 0.055) / 1.055, vec3(2.4));
        return mix(lo, hi, step(vec3(0.04045), clamped));
    }

    vec3 applyPrintTexture(vec3 linearRgb, vec2 uv, float mask) {
        if (uPrintTexture <= 0.0 || mask <= 0.001) return linearRgb;

        vec3 srgb = clamp(linearToSrgb(linearRgb), 0.0, 1.0);
        float luma = dot(srgb, vec3(0.299, 0.587, 0.114));
        float d = clamp(1.0 - luma, 0.0, 1.0);
        // Protect pure white/black edges from stray dots while screening real tones (including #0a0a0a).
        float toneMask = smoothstep(0.0, 0.025, d) * (1.0 - smoothstep(0.975, 1.0, d));
        if (toneMask <= 0.001) return linearRgb;

        // Crisp binary pixel screen matching components/print/plate.ts:
        // same 17.6 deg angle, 1.875 CSS px pitch at 2x logical raster, and jitter.
        vec2 cell = floor(uv * uPrintTextureScale);
        vec2 paper = (cell + 0.5) / 1.5;
        const float cosA = 0.95319067;
        const float sinA = 0.30236989;
        vec2 screen = vec2(cosA * paper.x + sinA * paper.y,
                          -sinA * paper.x + cosA * paper.y) / 2.5;
        float threshold = 0.5 + 0.25 * (cos(6.28318530718 * screen.x) + cos(6.28318530718 * screen.y));
        float jitter = (plateHash12(cell + 7.0) - 0.5) * 0.12;
        float ink = step(threshold, d + jitter);

        // Compensate the plate threshold CDF so average brightness stays unchanged across tones.
        float meanInk = clamp(d - 0.068 * sin(6.28318530718 * d), 0.0, 1.0);
        float delta = (meanInk - ink) * 0.085 * toneMask * uPrintTexture * mask;
        return srgbToLinear(clamp(srgb + delta, 0.0, 1.0));
    }

    float lumaAt(vec2 uv) {
        vec3 c = texture2D(uImage, uv).rgb;
        return dot(c, vec3(0.299, 0.587, 0.114));
    }

    float sobelEdge(vec2 uv) {
        vec2 t = 1.0 / uImageSize;
        float tl = lumaAt(uv + t * vec2(-1.0,  1.0));
        float t0 = lumaAt(uv + t * vec2( 0.0,  1.0));
        float tr = lumaAt(uv + t * vec2( 1.0,  1.0));
        float l  = lumaAt(uv + t * vec2(-1.0,  0.0));
        float r  = lumaAt(uv + t * vec2( 1.0,  0.0));
        float bl = lumaAt(uv + t * vec2(-1.0, -1.0));
        float b0 = lumaAt(uv + t * vec2( 0.0, -1.0));
        float br = lumaAt(uv + t * vec2( 1.0, -1.0));
        float gx = (-tl - 2.0*l - bl) + (tr + 2.0*r + br);
        float gy = (-bl - 2.0*b0 - br) + (tl + 2.0*t0 + tr);
        return clamp(length(vec2(gx, gy)), 0.0, 1.0);
    }

    vec3 rgb2hsv(vec3 c) {
        vec4 K = vec4(0.0, -1.0/3.0, 2.0/3.0, -1.0);
        vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
        vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
        float d = q.x - min(q.w, q.y);
        float e = 1e-10;
        return vec3(
            abs(q.z + (q.w - q.y) / (6.0 * d + e)),
            d / (q.x + e),
            q.x
        );
    }

    vec3 hsv2rgb(vec3 c) {
        vec3 p = abs(fract(c.xxx + vec3(0.0, 2.0/3.0, 1.0/3.0)) * 6.0 - 3.0);
        return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
    }

    void considerInkSample(
        vec3 c,
        inout vec3 bestCol,
        inout float bestScore,
        inout float bestDepth,
        inout bool bestColoured
    ) {
        float mn = min(c.r, min(c.g, c.b));
        float mx = max(c.r, max(c.g, c.b));
        float depth = 1.0 - mn;
        float tone = (mx - mn) / max(depth, 1e-3);
        bool coloured = tone > 0.15 && depth > 0.05;
        float score = depth + (coloured ? tone + depth : 0.0);
        if (score > bestScore) {
            bestScore = score;
            bestCol = c;
            bestDepth = depth;
            bestColoured = coloured;
        }
    }

    // 3-canvas-pixel box idle dot whose total coverage is invariant to grid offset.
    float idleDot(vec2 inner, float cellSz) {
        vec2 d = clamp(2.0 - abs(inner - vec2(0.5)) * cellSz * (1.0 - 2.0 * uPadding), 0.0, 1.0);
        return d.x * d.y;
    }

    // 2-tap diagonal supersample of the font atlas for smooth non-dot glyphs in the fine pass
    // (idle dots are drawn procedurally with zero font fetches).
    float sampleFontFine(vec2 colRow, vec2 inner, float cellSz) {
        float pxInner = 1.0 / (cellSz * (1.0 - 2.0 * uPadding));
        vec2 o = vec2(0.25, 0.25) * pxInner;
        vec2 p1 = clamp(inner + o, vec2(0.0), vec2(1.0));
        vec2 p2 = clamp(inner - o, vec2(0.0), vec2(1.0));
        float a1 = texture2D(uFont, (colRow + p1) / uFontGrid).a * step(0.0, inner.x + o.x) * step(inner.x + o.x, 1.0) * step(0.0, inner.y + o.y) * step(inner.y + o.y, 1.0);
        float a2 = texture2D(uFont, (colRow + p2) / uFontGrid).a * step(0.0, inner.x - o.x) * step(inner.x - o.x, 1.0) * step(0.0, inner.y - o.y) * step(inner.y - o.y, 1.0);
        return 0.5 * (a1 + a2);
    }

    // Render one glyph pass at a given cell size. tStep is the time-quantized
    // jitter step shared between coarse and fine so they don't jitter independently.
    // isFine is 1.0 only for the finest pass of showGlyphOnHover posters; 0.0 everywhere else.
    vec4 renderGlyph(vec2 pix, float cellSz, float tStep, float isFine) {
        vec2 cellId = floor(pix / cellSz);

        vec2 jitterPx = (hash22(cellId + tStep) - 0.5) * uJitter * (1.0 - isFine);

        vec2 cellCenter = (cellId + 0.5) * cellSz;
        vec2 basePix    = floor(cellCenter / uSample) * uSample;
        vec2 samplePix  = clamp(basePix + jitterPx, vec2(0.0), uResolution - vec2(1.0));

        vec2 sampleUV = samplePix / uResolution;
        bool isFineEmotion = (isFine > 0.5) && (uInkStroke <= 0.0) && (uRevealInk <= 0.5) && (uBgDotWeight <= 0.0);
        if (isFineEmotion) {
            // Emotion's source is a 64x64 LED grid: average 4 samples at +-1/4 pitch (1/256)
            // and fade stable G/0/8 glyphs in the light's own hue over the idle dot.
            const float dLed = 1.0 / 256.0;
            vec3 col = 0.25 * (
                texture2D(uImage, clamp(sampleUV + vec2( dLed,  dLed), vec2(0.0), vec2(1.0))).rgb +
                texture2D(uImage, clamp(sampleUV + vec2(-dLed,  dLed), vec2(0.0), vec2(1.0))).rgb +
                texture2D(uImage, clamp(sampleUV + vec2( dLed, -dLed), vec2(0.0), vec2(1.0))).rgb +
                texture2D(uImage, clamp(sampleUV + vec2(-dLed, -dLed), vec2(0.0), vec2(1.0))).rgb
            );
            vec2 local = fract(pix / cellSz);
            vec2 inner = (local - 0.5) / (1.0 - 2.0 * uPadding) + 0.5;
            float inside = step(0.0, inner.x) * step(0.0, inner.y)
                         * step(inner.x, 1.0) * step(inner.y, 1.0);
            vec3 d3 = 1.0 - clamp(col, 0.0, 1.0);
            float m = max(d3.r, max(d3.g, d3.b));
            d3 -= 0.6 * min(d3.r, min(d3.g, d3.b));
            float c3 = max(d3.r, max(d3.g, d3.b));
            vec3 ink = clamp(1.0 - d3 * (0.97 / max(c3, 0.001)), 0.0, 1.0);
            float idx = 10.0 + floor(hash12(cellId + 5.0) * 3.0);
            float cols = uFontGrid.x;
            vec2 colRow = vec2(mod(idx, cols), (uFontGrid.y - 1.0) - floor(idx / cols));
            float a = sampleFontFine(colRow, inner, cellSz) * inside;
            float aa = pow(a, 0.6) * 0.95 * (1.0 - exp(-max(m - 0.012, 0.0) * 5.0));
            float base = idleDot(inner, cellSz) * 0.055 * inside * (1.0 - aa);
            return vec4(ink * aa / max(aa + base, 1e-4), aa + base);
        }

        vec3 col = texture2D(uImage, sampleUV).rgb;

        float gray = dot(col, vec3(0.299, 0.587, 0.114));
        // Skip Sobel in the fine pass: prevents stray dark characters near Genre pills
        // and cuts 8 texture fetches/pixel.
        if (isFine <= 0.5) {
            float e = sobelEdge(sampleUV);
            gray = mix(gray, clamp(gray - uEdgeStrength * e, 0.0, 1.0), uEdgeMix);
        }

        float idx = clamp(floor((1.0 - gray) * (uCharCount - 1.0) + 0.5), 0.0, uCharCount - 1.0);
        vec3 inkFinal;
        float glowAlphaScale = 1.0;
        float dotWeight = 0.0;
        float fineInkPower = 0.85;

        if (uInkStroke > 0.0) {
            float cellW = cellSz / uResolution.x;
            float fillR = (cellW - uInkStroke) * 0.5;
            // In the fine pass keep a tight 5-tap sample inside the cell so pill letters stay sharp
            // and GPU cost stays below baseline.
            float r = (isFine > 0.5)
                ? cellW * 0.18
                : clamp(fillR, 2.0 / 1200.0, 9.0 / 1200.0);
            vec2 stepUV = vec2(r, r * (uResolution.x / uResolution.y));

            vec3 bestCol = col;
            float bestScore = -1.0;
            float bestDepth = 0.0;
            bool bestColoured = false;
            considerInkSample(col, bestCol, bestScore, bestDepth, bestColoured);
            considerInkSample(texture2D(uImage, sampleUV + vec2( stepUV.x, 0.0)).rgb, bestCol, bestScore, bestDepth, bestColoured);
            considerInkSample(texture2D(uImage, sampleUV + vec2(-stepUV.x, 0.0)).rgb, bestCol, bestScore, bestDepth, bestColoured);
            considerInkSample(texture2D(uImage, sampleUV + vec2(0.0,  stepUV.y)).rgb, bestCol, bestScore, bestDepth, bestColoured);
            considerInkSample(texture2D(uImage, sampleUV + vec2(0.0, -stepUV.y)).rgb, bestCol, bestScore, bestDepth, bestColoured);
            if (isFine <= 0.5) {
                vec2 halfUV = stepUV * 0.5;
                considerInkSample(texture2D(uImage, sampleUV + vec2( halfUV.x, 0.0)).rgb, bestCol, bestScore, bestDepth, bestColoured);
                considerInkSample(texture2D(uImage, sampleUV + vec2(-halfUV.x, 0.0)).rgb, bestCol, bestScore, bestDepth, bestColoured);
                considerInkSample(texture2D(uImage, sampleUV + vec2(0.0,  halfUV.y)).rgb, bestCol, bestScore, bestDepth, bestColoured);
                considerInkSample(texture2D(uImage, sampleUV + vec2(0.0, -halfUV.y)).rgb, bestCol, bestScore, bestDepth, bestColoured);
                considerInkSample(texture2D(uImage, sampleUV + vec2( halfUV.x,  halfUV.y)).rgb, bestCol, bestScore, bestDepth, bestColoured);
                considerInkSample(texture2D(uImage, sampleUV + vec2(-halfUV.x,  halfUV.y)).rgb, bestCol, bestScore, bestDepth, bestColoured);
                considerInkSample(texture2D(uImage, sampleUV + vec2( halfUV.x, -halfUV.y)).rgb, bestCol, bestScore, bestDepth, bestColoured);
                considerInkSample(texture2D(uImage, sampleUV + vec2(-halfUV.x, -halfUV.y)).rgb, bestCol, bestScore, bestDepth, bestColoured);
            }

            if (isFine > 0.5) {
                if (bestDepth < 0.14) {
                    idx = 0.0;
                    inkFinal = vec3(0.0);
                } else {
                    float boostIdx = bestColoured
                        ? mix(7.0, 13.0, smoothstep(0.08, 0.52, bestDepth))
                        : mix(7.0, 13.0, smoothstep(0.10, 0.62, bestDepth));
                    idx = max(idx, floor(boostIdx + 0.5));
                    fineInkPower = 0.42;
                    float target = bestColoured ? 0.96 : 0.993;
                    float scale = max(1.0, target / bestDepth);
                    inkFinal = clamp(vec3(1.0) - (vec3(1.0) - bestCol) * scale, 0.0, 1.0);
                    if (bestColoured) {
                        inkFinal *= 0.78;
                    }
                }
            } else {
                if (fillR >= 2.0 / 1200.0 && bestColoured && bestDepth > 0.8) {
                    idx = max(idx, 10.0);
                }
                if (bestDepth < 0.05) {
                    inkFinal = vec3(0.0);
                } else {
                    float target = bestColoured ? 0.88 : 0.993;
                    float scale = max(1.0, target / bestDepth);
                    inkFinal = clamp(vec3(1.0) - (vec3(1.0) - bestCol) * scale, 0.0, 1.0);
                }
            }
        } else if (uRevealInk > 0.5 && uHasRevealImage > 0.5) {
            vec3 bestCol = vec3(0.0);
            float bestLum = -1.0;
            float cachedGlowRaw = -1.0;
            if (isFine > 0.5) {
                // Only run the 5-tap Bayer-bridging cross inside the warm fire envelope (where glow > 0.08);
                // outer background pixels stay single-tap so GPU time stays well below baseline.
                cachedGlowRaw = (uGlowStrength > 0.0) ? texture2D(uGlowMap, cellCenter / uResolution).r : 1.0;
                if (cachedGlowRaw > 0.08) {
                    vec2 stepUV = vec2(cellSz * 0.33) / uResolution;
                    for (int k = 0; k < 5; k++) {
                        vec2 off = (k == 0) ? vec2(0.0)
                                 : (k == 1) ? vec2( stepUV.x, 0.0)
                                 : (k == 2) ? vec2(-stepUV.x, 0.0)
                                 : (k == 3) ? vec2(0.0,  stepUV.y)
                                 :            vec2(0.0, -stepUV.y);
                        vec2 uv = sampleUV + off;
                        vec3 lc = (k == 0) ? col : texture2D(uImage, uv).rgb;
                        if (1.0 - min(lc.r, min(lc.g, lc.b)) > 0.05) {
                            vec3 rc = texture2D(uRevealImage, uv).rgb;
                            float lum = dot(rc, vec3(0.299, 0.587, 0.114));
                            if (lum > bestLum) {
                                bestLum = lum;
                                bestCol = rc;
                            }
                        }
                    }
                }
            } else {
                vec2 stepUV = vec2(cellSz * 0.33) / uResolution;
                for (int dy = -1; dy <= 1; dy++) {
                    for (int dx = -1; dx <= 1; dx++) {
                        vec2 uv = sampleUV + vec2(float(dx), float(dy)) * stepUV;
                        vec3 lc = (dx == 0 && dy == 0) ? col : texture2D(uImage, uv).rgb;
                        if (1.0 - min(lc.r, min(lc.g, lc.b)) > 0.05) {
                            vec3 rc = texture2D(uRevealImage, uv).rgb;
                            float lum = dot(rc, vec3(0.299, 0.587, 0.114));
                            if (lum > bestLum) {
                                bestLum = lum;
                                bestCol = rc;
                            }
                        }
                    }
                }
            }
            if (bestLum > 0.0) {
                float v = max(bestCol.r, max(bestCol.g, bestCol.b));
                vec3 c = bestCol - min(bestCol.r, min(bestCol.g, bestCol.b)) * 0.9;
                c /= max(max(c.r, max(c.g, c.b)), 1e-6);
                c.g = min(c.g, isFine > 0.5 ? 0.37 : 0.42);
                inkFinal = c * mix(0.5, 1.0, smoothstep(0.0, 0.45, v));
                if (isFine > 0.5) {
                    inkFinal *= 0.96;
                    float flameBoost = mix(8.0, 13.0, smoothstep(0.03, 0.35, bestLum));
                    idx = max(idx, floor(flameBoost + 0.5));
                    fineInkPower = 0.42;
                }
            } else {
                idx = 0.0;
                inkFinal = vec3(0.0);
                if (uGlowStrength > 0.0) {
                    float edgeMargin = 3.0 * uCoarseCell;
                    float edgeDist = min(
                        min(cellCenter.x, uResolution.x - cellCenter.x),
                        min(cellCenter.y, uResolution.y - cellCenter.y)
                    );
                    float edgeFade = smoothstep(edgeMargin, edgeMargin + 6.0 * uCoarseCell, edgeDist);
                    float glowRaw = (cachedGlowRaw >= 0.0) ? cachedGlowRaw : texture2D(uGlowMap, cellCenter / uResolution).r;
                    float glow = clamp(glowRaw * uGlowStrength * edgeFade, 0.0, 1.0);
                    if (glow > 0.025) {
                        // Light ramp characters (., : ; i 1 t), capped at 't' (6) so the flames stay dominant.
                        float charLevel = smoothstep(0.05, 0.94, glow) * 6.0;
                        idx = clamp(floor(charLevel + 0.5), 0.0, 6.0);
                        vec3 glowCol = mix(uGlowOuterColor, uGlowInnerColor, smoothstep(0.15, 0.88, glow));
                        if (idx < 0.5) {
                            // Fringe dot cells: softly warm-tint the dot before returning to black
                            // so there is never a pale bleached ring outside the glow.
                            inkFinal = mix(vec3(0.0), glowCol * 0.55, smoothstep(0.025, 0.16, glow));
                        } else {
                            inkFinal = glowCol;
                            glowAlphaScale = mix(0.72, 0.96, smoothstep(0.12, 0.72, glow));
                            if (isFine > 0.5) {
                                // Match resting glow density as cells shrink so the halo never darkens.
                                glowAlphaScale *= 0.54;
                            }
                        }
                    }
                }
            }
        } else {
            vec3 hsv = rgb2hsv(col);
            // Keep saturated fills legible at the fine glyph endpoint only (never at rest).
            if (isFine > 0.5 && uBgDotWeight > 0.0 && hsv.y > 0.35 && hsv.z > 0.1) {
                idx = max(idx, 12.0); // '8' in RAMP for solid orange/blue asterisk
                fineInkPower = 0.42;
            }

            // Color pipeline
            float k = smoothstep(0.08, 0.35, hsv.y) * smoothstep(0.05, 0.20, hsv.z);
            float sBoost = clamp(hsv.y * 2.0, 0.0, 1.0);
            hsv.y = mix(hsv.y, mix(sBoost, 1.0, 0.35), k);
            hsv.z = pow(mix(0.1, 0.65, hsv.z), 0.8);
            if (isFine > 0.5 && uBgDotWeight > 0.0 && hsv.y > 0.35) {
                // Keep orange/blue asterisk deep and saturated at small glyph size.
                hsv.z *= 0.82;
            }
            vec3 ink = hsv2rgb(hsv);

            float tHi = smoothstep(0.80, 0.98, dot(col, vec3(0.299, 0.587, 0.114)));
            float isBgDot = tHi * (1.0 - step(0.5, idx));
            inkFinal = mix(ink, mix(vec3(0.0), uBgDotColor, isBgDot), tHi);
            dotWeight = isBgDot * uBgDotWeight;
        }

        vec2 local = fract(pix / cellSz);
        vec2 inner = (local - 0.5) / (1.0 - 2.0 * uPadding) + 0.5;
        float inside = step(0.0, inner.x) * step(0.0, inner.y)
                     * step(inner.x, 1.0) * step(inner.y, 1.0);

        // In the fine pass draw idle dots as a 3-canvas-pixel box whose total is invariant to grid offset.
        if (isFine > 0.5 && idx < 0.5) {
            float strength = mix(0.055, 0.13, clamp(dotWeight, 0.0, 1.0)) * cellSz * cellSz / 36.0;
            return vec4(inkFinal, idleDot(inner, cellSz) * strength * inside * glowAlphaScale);
        }

        float cols   = uFontGrid.x;
        float colIdx = mod(idx, cols);
        float rowIdx = (uFontGrid.y - 1.0) - floor(idx / cols);
        vec2 colRow  = vec2(colIdx, rowIdx);
        vec2 atlasUV = (colRow + inner) / uFontGrid;
        float a = (isFine > 0.5)
            ? sampleFontFine(colRow, inner, cellSz) * inside
            : texture2D(uFont, atlasUV).a * inside;
        if (dotWeight > 0.0 && isFine <= 0.5) {
            vec2 dUv = vec2(dotWeight * 0.045) / uFontGrid;
            a = max(a, max(
                max(texture2D(uFont, atlasUV + vec2(dUv.x, 0.0)).a, texture2D(uFont, atlasUV - vec2(dUv.x, 0.0)).a),
                max(texture2D(uFont, atlasUV + vec2(0.0, dUv.y)).a, texture2D(uFont, atlasUV - vec2(0.0, dUv.y)).a)
            ) * inside);
        }
        float aa = pow(a, mix(fineInkPower, 0.65, dotWeight)) * glowAlphaScale;

        return vec4(inkFinal, aa);
    }

    void main() {
        vec2 pix = vUv * uResolution;

        // Shared time step so both passes jitter in sync
        float tStep = floor(uTime * 28.0);

        // uHoverProgress runs 0→2.4, with overlapping glyph phases and image reveal:
        //   phase1 = [0.0..1.0]: cell1(coarse) → cell2(medium)
        //   phase2 = [0.4..1.4]: cell2(medium) → cell3(medium-fine)
        //   phase3 = [0.8..1.8]: cell3(medium-fine) → cell4(fine)
        //   phase4 = [0.9..2.4]: cell4(fine) → image
        float phase1 = clamp(uHoverProgress - 0.0,         0.0, 1.0);
        float phase2 = clamp(uHoverProgress - 0.4,         0.0, 1.0);
        float phase3 = clamp(uHoverProgress - 0.8,         0.0, 1.0);
        float phase4 = clamp((uHoverProgress - 0.9) / 1.5, 0.0, 1.0);

        float snapWidth = (1.0 - uStagger) * 0.25;

        // Phase 1 — stagger at coarse cell resolution
        vec2 cellId1 = floor(pix / uCoarseCell);
        float trigger1 = hash12(cellId1) * uStagger;
        float cellPhase1 = smoothstep(trigger1, trigger1 + snapWidth, phase1);

        // Phase 2 — stagger at medium cell resolution
        vec2 cellId2 = floor(pix / uMediumCell);
        float trigger2 = hash12(cellId2 + vec2(37.81, 53.17)) * uStagger;
        float cellPhase2 = smoothstep(trigger2, trigger2 + snapWidth, phase2);

        // Phase 3 — stagger at medium-fine cell resolution
        vec2 cellId3 = floor(pix / uMediumFineCell);
        float trigger3 = hash12(cellId3 + vec2(71.43, 97.29)) * uStagger;
        float cellPhase3 = smoothstep(trigger3, trigger3 + snapWidth, phase3);

        // Phase 4 — stagger at 2px resolution for image reveal
        vec2 cellId4 = floor(pix / 2.0);
        float trigger4 = hash12(cellId4 + vec2(113.51, 137.83)) * uStagger;
        float cellPhase4 = smoothstep(trigger4, trigger4 + snapWidth, phase4) * (1.0 - uShowGlyphOnHover);

        float wGlyph = 1.0 - cellPhase4;
        float w4 = wGlyph * cellPhase3;
        float w3 = wGlyph * (1.0 - cellPhase3) * cellPhase2;
        float w2 = wGlyph * (1.0 - cellPhase3) * (1.0 - cellPhase2) * cellPhase1;
        float w1 = wGlyph * (1.0 - cellPhase3) * (1.0 - cellPhase2) * (1.0 - cellPhase1);

        vec4 cell1 = vec4(0.0);
        vec4 cell2 = vec4(0.0);
        vec4 cell3 = vec4(0.0);
        vec4 cell4 = vec4(0.0);
        if (w1 > 0.0) cell1 = renderGlyph(pix, uCoarseCell,     tStep, 0.0);
        if (w2 > 0.0) cell2 = renderGlyph(pix, uMediumCell,     tStep, 0.0);
        if (w3 > 0.0) cell3 = renderGlyph(pix, uMediumFineCell, tStep, 0.0);
        if (w4 > 0.0) cell4 = renderGlyph(pix, uFineCell,       tStep, uShowGlyphOnHover);

        // Original image at full resolution
        vec4 img = vec4(0.0);
        if (cellPhase4 > 0.0) {
            vec3 imgCol = (uHasRevealImage > 0.5)
                ? texture2D(uRevealImage, vUv).rgb
                : texture2D(uImage, vUv).rgb;
            vec3 imgHsv = rgb2hsv(imgCol);
            float lowSat  = 1.0 - smoothstep(0.03, 0.18, imgHsv.y);
            float highVal = smoothstep(0.86, 0.99, imgHsv.z);
            float imgAlpha = 1.0 - lowSat * highVal * uKeyWhiteToAlpha;
            img = vec4(imgCol, imgAlpha);
        }

        // Premultiplied alpha blends through all four phases
        vec4 pm1   = vec4(cell1.rgb * cell1.a, cell1.a);
        vec4 pm2   = vec4(cell2.rgb * cell2.a, cell2.a);
        vec4 pm3   = vec4(cell3.rgb * cell3.a, cell3.a);
        vec4 pm4   = vec4(cell4.rgb * cell4.a, cell4.a);
        vec4 imgPM = vec4(img.rgb   * img.a,   img.a);

        vec4 step1PM = mix(pm1,    pm2,   cellPhase1);
        vec4 step2PM = mix(step1PM, pm3,  cellPhase2);
        vec4 step3PM = mix(step2PM, pm4,  cellPhase3);
        vec4 outPM   = mix(step3PM, imgPM, cellPhase4);

        vec3 outRgb = outPM.a > 1e-5 ? outPM.rgb / outPM.a : vec3(0.0);
        outRgb = applyPrintTexture(outRgb, vUv, outPM.a);
        gl_FragColor = vec4(outRgb, outPM.a);
        #include <colorspace_fragment>
    }
`;

type HoverNoiseShaderUniforms = {
    uImage: { value: THREE.Texture };
    uRevealImage: { value: THREE.Texture };
    uHasRevealImage: { value: number };
    uFont: { value: THREE.Texture };
    uResolution: { value: THREE.Vector2 };
    uFontGrid: { value: THREE.Vector2 };
    uCharCount: { value: number };
    uCoarseCell: { value: number };
    uMediumCell: { value: number };
    uMediumFineCell: { value: number };
    uFineCell: { value: number };
    uSample: { value: number };
    uPadding: { value: number };
    uTime: { value: number };
    uJitter: { value: number };
    uImageSize: { value: THREE.Vector2 };
    uEdgeStrength: { value: number };
    uEdgeMix: { value: number };
    uHoverProgress: { value: number };
    uShowGlyphOnHover: { value: number };
    uStagger: { value: number };
    uKeyWhiteToAlpha: { value: number };
    uInkStroke: { value: number };
    uRevealInk: { value: number };
    uGlowMap: { value: THREE.Texture };
    uGlowStrength: { value: number };
    uGlowInnerColor: { value: THREE.Vector3 };
    uGlowOuterColor: { value: THREE.Vector3 };
    uBgDotColor: { value: THREE.Vector3 };
    uBgDotWeight: { value: number };
    uPrintTexture: { value: number };
    uPrintTextureScale: { value: THREE.Vector2 };
};

export type GlyphTextureSource = {
    getTexture: () => THREE.Texture | null;
    getVersion: () => number;
    subscribeWake: (wake: () => void) => () => void;
    onFrameConsumed?: (now: number) => void;
};

let cachedFontAtlas: ReturnType<typeof makeFontAtlas> | null = null;

function makeFontAtlas(opts: { chars: string; fontCss: string; cellPx: number; cols: number }) {
    const { chars, fontCss, cellPx, cols } = opts;
    const count = chars.length;
    const rows = Math.ceil(count / cols);

    const canvas = document.createElement("canvas");
    canvas.width = cols * cellPx;
    canvas.height = rows * cellPx;

    const ctx = canvas.getContext("2d")!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = fontCss;
    ctx.fillStyle = "white";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    for (let i = 0; i < count; i++) {
        const x = (i % cols) * cellPx + cellPx * 0.5;
        const y = Math.floor(i / cols) * cellPx + cellPx * 0.52;
        ctx.fillText(chars[i], x, y);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;

    return { texture: tex, cols, rows, count };
}

function getFontAtlas() {
    if (!cachedFontAtlas) {
        cachedFontAtlas = makeFontAtlas({ chars: RAMP, fontCss: FONT_CSS, cellPx: 128, cols: 8 });
    }
    return cachedFontAtlas;
}

export type GlyphImageHoverNoiseMeshProps = {
    imageUrl: string;
    width: number;
    height: number;
    resolutionWidth: number;
    resolutionHeight: number;
    position?: [number, number, number];
    /** Idle cell size in pixels. */
    cellSize?: number;
    /** Second cell size (medium-coarse). */
    mediumCellSize?: number;
    /** Third cell size (medium-fine). */
    mediumFineCellSize?: number;
    /** Cell size on full hover — smaller = finer. */
    hoveredCellSize?: number;
    /** Seconds for full 0→1 hover transition. */
    cellTransitionDuration?: number;
    /** 0..1 — how staggered the per-cell timing is (0 = all at once). */
    stagger?: number;
    isHovered?: boolean;
    showGlyphOnHover?: boolean;
    keyWhiteToAlpha?: boolean;
    uInkStroke?: number;
    uRevealInk?: number;
    glowStrength?: number;
    glowInnerColor?: readonly [number, number, number];
    glowOuterColor?: readonly [number, number, number];
    bgDotColor?: readonly [number, number, number];
    bgDotWeight?: number;
    printTexture?: number;
    printTextureScale?: [number, number];
    textureSource?: GlyphTextureSource | null;
    revealTextureSource?: GlyphTextureSource | null;
    revealImageUrl?: string | null;
    sample?: number;
    jitter?: number;
    padding?: number;
    uEdgeStrength?: number;
    uEdgeMix?: number;
    /** Called inside useFrame when pixels changed and the scene needs a render. */
    onFrameDirty?: () => void;
};

export function GlyphImageHoverNoiseMesh({
    imageUrl,
    width,
    height,
    resolutionWidth,
    resolutionHeight,
    position = [0, 0, 0],
    cellSize = 16,
    mediumCellSize = 11,
    mediumFineCellSize = 8,
    hoveredCellSize = 6,
    cellTransitionDuration = 0.72,
    stagger = 0.6,
    isHovered = false,
    showGlyphOnHover = false,
    keyWhiteToAlpha = false,
    uInkStroke = 0,
    uRevealInk = 0,
    glowStrength = 0,
    glowInnerColor = ZERO_RGB,
    glowOuterColor = ZERO_RGB,
    bgDotColor = ZERO_RGB,
    bgDotWeight = 0,
    printTexture = 0,
    printTextureScale,
    textureSource = null,
    revealTextureSource = null,
    revealImageUrl = null,
    sample = 1,
    jitter = 1,
    padding = 0.005,
    uEdgeStrength = 3.0,
    uEdgeMix = 0.8,
    onFrameDirty,
}: GlyphImageHoverNoiseMeshProps) {
    const imageTex = useLoader(THREE.TextureLoader, imageUrl, undefined, undefined);
    const { gl, invalidate } = useThree();
    const matRef = useRef<THREE.ShaderMaterial>(null!);
    const hoverProgressRef = useRef(0);
    const lastTimeRef = useRef<number | null>(null);
    const lastSignatureRef = useRef("");
    const atlas = useMemo(() => getFontAtlas(), []);

    const configuredImageTex = useMemo(() => {
        const tex = imageTex.clone();
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.needsUpdate = true;
        return tex;
    }, [imageTex]);

    const printScaleX = printTextureScale?.[0] ?? resolutionWidth;
    const printScaleY = printTextureScale?.[1] ?? resolutionHeight;
    const needsGlowMap = glowStrength > 0;
    const glowMap = useMemo(() => (needsGlowMap ? new CampfireGlowMap() : null), [needsGlowMap]);

    useEffect(() => () => { glowMap?.dispose(); }, [glowMap]);

    const [glowInnerR, glowInnerG, glowInnerB] = glowInnerColor;
    const [glowOuterR, glowOuterG, glowOuterB] = glowOuterColor;
    const [bgDotR, bgDotG, bgDotB] = bgDotColor;

    const [uniforms] = useState<HoverNoiseShaderUniforms>(() => ({
        uImage: { value: configuredImageTex },
        uRevealImage: { value: configuredImageTex },
        uHasRevealImage: { value: 0.0 },
        uFont: { value: atlas.texture },
        uResolution: { value: new THREE.Vector2(resolutionWidth, resolutionHeight) },
        uFontGrid: { value: new THREE.Vector2(atlas.cols, atlas.rows) },
        uCharCount: { value: atlas.count },
        uCoarseCell: { value: cellSize },
        uMediumCell: { value: mediumCellSize },
        uMediumFineCell: { value: mediumFineCellSize },
        uFineCell: { value: hoveredCellSize },
        uSample: { value: sample },
        uPadding: { value: padding },
        uTime: { value: 0 },
        uJitter: { value: jitter },
        uImageSize: { value: new THREE.Vector2(1, 1) },
        uEdgeStrength: { value: uEdgeStrength },
        uEdgeMix: { value: uEdgeMix },
        uHoverProgress: { value: 0 },
        uShowGlyphOnHover: { value: showGlyphOnHover ? 1.0 : 0.0 },
        uStagger: { value: stagger },
        uKeyWhiteToAlpha: { value: keyWhiteToAlpha ? 1.0 : 0.0 },
        uInkStroke: { value: uInkStroke },
        uRevealInk: { value: uRevealInk },
        uGlowMap: { value: configuredImageTex },
        uGlowStrength: { value: glowStrength },
        uGlowInnerColor: {
            value: new THREE.Vector3(
                srgbToLinearChannel(glowInnerR),
                srgbToLinearChannel(glowInnerG),
                srgbToLinearChannel(glowInnerB),
            ),
        },
        uGlowOuterColor: {
            value: new THREE.Vector3(
                srgbToLinearChannel(glowOuterR),
                srgbToLinearChannel(glowOuterG),
                srgbToLinearChannel(glowOuterB),
            ),
        },
        uBgDotColor: {
            value: new THREE.Vector3(
                srgbToLinearChannel(bgDotR),
                srgbToLinearChannel(bgDotG),
                srgbToLinearChannel(bgDotB),
            ),
        },
        uBgDotWeight: { value: bgDotWeight },
        uPrintTexture: { value: printTexture },
        uPrintTextureScale: { value: new THREE.Vector2(printScaleX, printScaleY) },
    }));

    useEffect(() => () => { configuredImageTex.dispose(); }, [configuredImageTex]);

    const [staticRevealEntry, setStaticRevealEntry] = useState<{ url: string; tex: THREE.Texture } | null>(null);
    const staticRevealTex = staticRevealEntry && staticRevealEntry.url === revealImageUrl ? staticRevealEntry.tex : null;

    useEffect(() => {
        if (!revealImageUrl) return;
        let cancelled = false;
        let loadedTex: THREE.Texture | null = null;
        const loader = new THREE.TextureLoader();
        loader.load(
            revealImageUrl,
            (tex) => {
                if (cancelled) {
                    tex.dispose();
                    return;
                }
                tex.colorSpace = THREE.SRGBColorSpace;
                tex.minFilter = THREE.LinearFilter;
                tex.magFilter = THREE.LinearFilter;
                tex.wrapS = THREE.ClampToEdgeWrapping;
                tex.wrapT = THREE.ClampToEdgeWrapping;
                tex.needsUpdate = true;
                loadedTex = tex;
                setStaticRevealEntry({ url: revealImageUrl, tex });
                invalidate();
            },
            undefined,
            () => {
                if (!cancelled) setStaticRevealEntry(null);
            },
        );
        return () => {
            cancelled = true;
            if (loadedTex) loadedTex.dispose();
        };
    }, [revealImageUrl, invalidate]);

    useEffect(() => {
        if (!textureSource) return;
        const tex = textureSource.getTexture();
        if (tex) tex.needsUpdate = true;
        invalidate();
        return textureSource.subscribeWake(invalidate);
    }, [textureSource, invalidate]);

    useEffect(() => {
        if (!revealTextureSource) return;
        const tex = revealTextureSource.getTexture();
        if (tex) tex.needsUpdate = true;
        invalidate();
        return revealTextureSource.subscribeWake(invalidate);
    }, [revealTextureSource, invalidate]);

    const [posX, posY, posZ] = position;
    useEffect(() => {
        invalidate();
    }, [
        configuredImageTex,
        textureSource,
        revealTextureSource,
        staticRevealTex,
        width,
        height,
        resolutionWidth,
        resolutionHeight,
        posX,
        posY,
        posZ,
        cellSize,
        mediumCellSize,
        mediumFineCellSize,
        hoveredCellSize,
        cellTransitionDuration,
        stagger,
        isHovered,
        showGlyphOnHover,
        keyWhiteToAlpha,
        uInkStroke,
        uRevealInk,
        glowStrength,
        glowInnerR,
        glowInnerG,
        glowInnerB,
        glowOuterR,
        glowOuterG,
        glowOuterB,
        bgDotR,
        bgDotG,
        bgDotB,
        bgDotWeight,
        printTexture,
        printScaleX,
        printScaleY,
        sample,
        jitter,
        padding,
        uEdgeStrength,
        uEdgeMix,
        invalidate,
    ]);

    useFrame(() => {
        if (!matRef.current) return;
        const u = matRef.current.uniforms as HoverNoiseShaderUniforms;

        const now = performance.now();
        textureSource?.onFrameConsumed?.(now);
        revealTextureSource?.onFrameConsumed?.(now);
        const liveTex = textureSource?.getTexture() ?? null;
        const activeTex = liveTex ?? configuredImageTex;
        const activeTexVersion = liveTex ? (textureSource?.getVersion() ?? 0) : 0;
        const liveRevealTex = revealTextureSource?.getTexture() ?? null;
        const activeRevealTex = liveRevealTex ?? staticRevealTex ?? activeTex;
        const activeRevealTexVersion = liveRevealTex ? (revealTextureSource?.getVersion() ?? 0) : 0;

        u.uImage.value = activeTex;
        u.uRevealImage.value = activeRevealTex;
        u.uHasRevealImage.value = liveRevealTex || staticRevealTex ? 1.0 : 0.0;
        u.uFont.value = atlas.texture;
        u.uResolution.value.set(resolutionWidth, resolutionHeight);
        u.uFontGrid.value.set(atlas.cols, atlas.rows);
        u.uCharCount.value = atlas.count;
        u.uCoarseCell.value = cellSize;
        u.uMediumCell.value = mediumCellSize;
        u.uMediumFineCell.value = mediumFineCellSize;
        u.uFineCell.value = hoveredCellSize;
        u.uSample.value = sample;
        u.uPadding.value = padding;
        u.uJitter.value = jitter;
        u.uEdgeStrength.value = uEdgeStrength;
        u.uEdgeMix.value = uEdgeMix;
        u.uShowGlyphOnHover.value = showGlyphOnHover ? 1.0 : 0.0;
        u.uStagger.value = stagger;
        u.uKeyWhiteToAlpha.value = keyWhiteToAlpha ? 1.0 : 0.0;
        u.uInkStroke.value = uInkStroke;
        u.uRevealInk.value = uRevealInk;
        if (glowMap && glowStrength > 0) {
            glowMap.update(gl, activeTex, `${activeTex.uuid}|${activeTexVersion}`, now);
            u.uGlowMap.value = glowMap.texture;
        } else {
            u.uGlowMap.value = configuredImageTex;
        }
        u.uGlowStrength.value = glowStrength;
        u.uGlowInnerColor.value.set(
            srgbToLinearChannel(glowInnerR),
            srgbToLinearChannel(glowInnerG),
            srgbToLinearChannel(glowInnerB),
        );
        u.uGlowOuterColor.value.set(
            srgbToLinearChannel(glowOuterR),
            srgbToLinearChannel(glowOuterG),
            srgbToLinearChannel(glowOuterB),
        );
        u.uBgDotColor.value.set(
            srgbToLinearChannel(bgDotR),
            srgbToLinearChannel(bgDotG),
            srgbToLinearChannel(bgDotB),
        );
        u.uBgDotWeight.value = bgDotWeight;
        u.uPrintTexture.value = printTexture;
        u.uPrintTextureScale.value.set(printScaleX, printScaleY);

        const image = activeTex.image as { width?: number; height?: number } | undefined;
        const imgW = image?.width ?? 1;
        const imgH = image?.height ?? 1;
        if (image?.width && image?.height) {
            u.uImageSize.value.set(image.width, image.height);
        }

        // Accelerate into the final image (or fine glyphs when showGlyphOnHover is enabled);
        // reversing preserves the current position along the same continuous curve.
        // Track elapsed wall-clock time so demand-rendered wakeups never jump.
        const target = isHovered ? 1 : 0;
        const prevProgress = hoverProgressRef.current;
        if (prevProgress !== target) {
            const dt = lastTimeRef.current === null ? 0 : Math.min((now - lastTimeRef.current) / 1000, 0.1);
            lastTimeRef.current = now;
            const dir = isHovered ? 1 : -1;
            hoverProgressRef.current = THREE.MathUtils.clamp(
                prevProgress + dir * dt / cellTransitionDuration, 0, 1
            );
        } else {
            lastTimeRef.current = null;
        }
        const progress = hoverProgressRef.current;
        u.uHoverProgress.value = glyphHoverProgress(progress, showGlyphOnHover, stagger);

        const signature = `${activeTex.uuid}|${activeTexVersion}|${activeRevealTex.uuid}|${activeRevealTexVersion}|${width}|${height}|${resolutionWidth}|${resolutionHeight}|${posX}|${posY}|${posZ}|${cellSize}|${mediumCellSize}|${mediumFineCellSize}|${hoveredCellSize}|${sample}|${padding}|${jitter}|${imgW}|${imgH}|${uEdgeStrength}|${uEdgeMix}|${showGlyphOnHover ? 1 : 0}|${stagger}|${keyWhiteToAlpha ? 1 : 0}|${uInkStroke}|${uRevealInk}|${glowStrength}|${glowInnerR}|${glowInnerG}|${glowInnerB}|${glowOuterR}|${glowOuterG}|${glowOuterB}|${bgDotR}|${bgDotG}|${bgDotB}|${bgDotWeight}|${printTexture}|${printScaleX}|${printScaleY}|${progress}|${u.uTime.value}`;
        if (signature !== lastSignatureRef.current) {
            lastSignatureRef.current = signature;
            onFrameDirty?.();
        }
        if (progress !== target) {
            invalidate();
        } else {
            lastTimeRef.current = null;
        }
    });

    return (
        <mesh position={position} scale={[width, height, 1]}>
            <planeGeometry args={[1, 1]} />
            <shaderMaterial
                ref={matRef}
                vertexShader={vertexShader}
                fragmentShader={fragmentShader}
                uniforms={uniforms}
                toneMapped={false}
                transparent
            />
        </mesh>
    );
}

function GlyphHoverNoiseCanvasPlane(
    props: Omit<GlyphImageHoverNoiseMeshProps, "width" | "height" | "resolutionWidth" | "resolutionHeight">
) {
    const { gl, size, viewport } = useThree();
    return (
        <GlyphImageHoverNoiseMesh
            {...props}
            width={viewport.width}
            height={viewport.height}
            resolutionWidth={size.width * gl.getPixelRatio()}
            resolutionHeight={size.height * gl.getPixelRatio()}
        />
    );
}

export type GlyphImageHoverNoiseProps = {
    imageUrl: string;
    height?: number;
    width?: number;
    dpr?: number;
    cellSize?: number;
    hoveredCellSize?: number;
    cellTransitionDuration?: number;
    stagger?: number;
    keyWhiteToAlpha?: boolean;
    className?: string;
};

export default function GlyphImageHoverNoise({
    imageUrl,
    height = 700,
    width = 300,
    dpr = 3,
    cellSize = 16,
    hoveredCellSize = 6,
    cellTransitionDuration = 0.72,
    stagger = 0.6,
    keyWhiteToAlpha = false,
    className = "",
}: GlyphImageHoverNoiseProps) {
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
                    frameloop="demand"
                    gl={{ alpha: true }}
                    camera={{ position: [0, 0, 5], zoom: 100 }}
                    onCreated={({ gl }) => {
                        gl.setClearColor("#000000", 0);
                        gl.domElement.addEventListener("webglcontextlost", handleContextLost, { once: true });
                    }}
                >
                    <GlyphHoverNoiseCanvasPlane
                        imageUrl={imageUrl}
                        isHovered={isHovered}
                        cellSize={cellSize}
                        hoveredCellSize={hoveredCellSize}
                        cellTransitionDuration={cellTransitionDuration}
                        stagger={stagger}
                        keyWhiteToAlpha={keyWhiteToAlpha}
                    />
                </Canvas>
            </div>
        </ErrorBoundary>
    );
}
