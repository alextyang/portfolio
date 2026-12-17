// npm run bake:video [-- --samples 60] [--width 780] [--chrome]. Requires ffmpeg/ffprobe,
// cc, pkg-config, x264 headers/library, Node 22.13+ and Playwright WebKit (or installed Chrome with --chrome).
// No upload or Next server. --samples writes lossless format-test inputs only.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, readFile, rename, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { pipeline } from "node:stream/promises";
import { PassThrough, Readable } from "node:stream";
import { parseArgs } from "node:util";
import { chromium, webkit } from "playwright-core";
import ts from "typescript";
import chapters from "../components/media/homeVideoChapters.json" with { type: "json" };
import sizes from "../components/media/homeVideoSizes.json" with { type: "json" };

const { values } = parseArgs({ options: {
    samples: { type: "string" }, limit: { type: "string" },
    width: { type: "string" }, input: { type: "string" }, chrome: { type: "boolean" },
} });
if (values.samples && values.limit) throw Error("Use --samples or --limit, not both.");
const selected = sizes.filter(([w]) => !values.width || w === Number(values.width));
if (!selected.length) throw Error("Unknown raster width " + values.width);
const dir = "out/home-video";
await mkdir(dir + "/candidate", { recursive: true });
const file = "about-loop-print-900p-v2.mp4";
const source = values.input ?? dir + "/" + file;
if (!existsSync(source) && !values.input) {
    const download = await fetch("https://assets.alexya.ng/about/" + file);
    if (!download.ok) throw Error("Video download: " + download.status);
    await pipeline(Readable.fromWeb(download.body), createWriteStream(source + ".part"));
    await rename(source + ".part", source);
}
const [meta] = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0",
    "-show_streams", "-of", "json", source])).streams;
const count = Number(values.samples ?? values.limit ?? meta.nb_frames);
const [fpsNum, fpsDen] = meta.avg_frame_rate.split("/").map(Number);
const budget = (await stat(source)).size * 2;
const packetFrames = 8;
if (!values.samples && fpsNum !== fpsDen * 30)
    throw Error("The home video seek map requires the 30 fps master.");
if (!Number.isInteger(count) || count < 1 || count > +meta.nb_frames || meta.avg_frame_rate !== meta.r_frame_rate)
    throw Error("Expected a constant frame rate and a known number of frames.");

const helper = dir + "/print-avc";
if (!values.samples) {
    const flags = execFileSync("pkg-config", ["--cflags", "--libs", "x264"], { encoding: "utf8" });
    execFileSync("cc", ["-O3", "-Wall", "-Wextra", "-o", helper, "scripts/print-avc.c", ...flags.trim().split(/\s+/)]);
}

// Compile the real renderer and its shader modules, including the live crop,
// margin, plate dimensions, sRGB conversion, paper seed and colour uniforms.
// During the experiment use the otherwise unused alpha byte to store the
// screen value: projection of the result onto the ink-to-paper colour ramp.
const scripts = [];
for (const path of ["media/printFragment", "print/plate", "print/riso", "print/printGL"]) {
    const src = await readFile("components/" + path + ".ts", "utf8");
    const js = ts.transpileModule(src, { compilerOptions: {
        target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    } }).outputText;
    const body = js.replace(/^import .*;|^export /gm, "");
    if (!values.samples || path !== "media/printFragment") {
        scripts.push(body);
        continue;
    }
    scripts.push(body.replace("#include <colorspace_fragment>", `
        #include <colorspace_fragment>
        vec3 white = 1.055 * pow(uPaper, vec3(1.0/2.4)) - 0.055;
        vec3 blue = 1.055 * pow(uPaper * uInk, vec3(1.0/2.4)) - 0.055;
        vec3 ramp = white - blue;
        gl_FragColor.a = clamp(dot(gl_FragColor.rgb - blue, ramp) / dot(ramp, ramp), 0.0, 1.0);
    `));
}

async function render({ paper, width, height, sw, sh, frames, sample, codec, fps, bitrate, packetFrames }) {
    const gl = document.createElement("canvas").getContext("webgl2", {
        alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false,
    });
    if (!gl) throw Error("WebGL 2 unavailable");
    const atlas = new Image();
    atlas.src = "data:image/webp;base64," + paper;
    await atlas.decode();
    const gpu = new window.PrintGL(gl, atlas);
    while (!gpu.ready()) await new Promise(r => setTimeout(r, 10));
    const texture = gpu.texture();
    const rect = new DOMRect(0, 0, width / 2, height / 2);
    const ratio = (width / height) / (sw / sh);
    const w = Math.min(1, ratio), h = Math.min(1, 1 / ratio);
    const layers = [{ rect, texture, crop: [(1 - w) / 2, (1 - h) / 2, w, h] }];
    const draw = () => gpu.draw(layers, rect, 2, null);
    // Measure *before* lossy capture: one bit of information per aligned
    // AVC macroblock. Compare the final printed pixels, not just source
    // luma: the shader's sampling footprint crosses the block boundary.
    const cols = Math.ceil(width / 16), rows = Math.ceil(height / 16);
    const mask = new Uint8Array(cols * rows);
    function staticBlocks() {
        const make = (w, h) => {
            const texture = gpu.texture(gl.NEAREST);
            gpu.allocate(texture, w, h);
            return texture;
        };
        let prior = make(width, height), current = make(width, height);
        const target = make(cols, rows);
        const fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
            throw Error("Cannot allocate static mask");
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        const pass = window.blockComparison(gl);
        if (!gl.getProgramParameter(pass.handle, gl.LINK_STATUS))
            throw Error(gl.getProgramInfoLog(pass.handle));
        gl.useProgram(pass.handle);
        gl.uniform4f(pass.uniform("uRect"), 0, 0, 1, 1);
        gl.uniform2f(pass.uniform("uSize"), width, height);
        gl.uniform1i(pass.uniform("uPrior"), 3);
        gl.uniform1i(pass.uniform("uCurrent"), 0);
        const rgba = new Uint8Array(mask.length * 4);
        return i => {
            gl.bindTexture(gl.TEXTURE_2D, current);
            gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, width, height);
            if (i) {
                gl.activeTexture(gl.TEXTURE3);
                gl.bindTexture(gl.TEXTURE_2D, prior);
                gl.activeTexture(gl.TEXTURE0);
                gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
                gl.viewport(0, 0, cols, rows);
                gl.useProgram(pass.handle);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
                gl.readPixels(0, 0, cols, rows, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                for (let m = 0; m < mask.length; ++m) mask[m] = rgba[4 * m] === 255 ? 1 : 0;
            }
            [prior, current] = [current, prior];
            return mask.slice();
        };
    }
    const compare = !sample && staticBlocks();
    const src = new Uint8Array(sw * sh);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: false });
    const pixels = sample && new Uint8Array(width * height * 4);
    let sends = Promise.resolve(), error, index = 0;
    const send = (bytes, n = 1) => fetch("/out?frames=" + n, { method: "POST", body: bytes }).then(res => {
        if (!res.ok) throw Error("Output rejected: " + res.status);
    });
    let batch = [];
    const flags = [];
    const encoder = !sample && new VideoEncoder({
        error: e => { console.error(e.name, e.message); error = e; },
        output(chunk) {
            const bytes = new Uint8Array(chunk.byteLength);
            chunk.copyTo(bytes);
            if (Math.abs(chunk.timestamp - Math.round(index++ * 1e6 / fps)) > 2) {
                error = Error("Frame reordering during real-time encode");
                return;
            }
            const still = flags.shift();
            if (!still) {
                error = Error("No shader mask for capture");
                return;
            }
            batch.push({ bytes, still });
            if (batch.length === 16 || index === frames) {
                const packets = batch;
                batch = [];
                sends = sends.then(async () => {
                    const res = await fetch("/blocks", { method: "POST", body: new Blob(packets.map(p => p.still)) });
                    if (!res.ok) throw Error("Mask upload failed");
                    await send(new Blob(packets.map(p => p.bytes)), packets.length);
                }).catch(e => { error = e; });
            }
        },
    });
    if (encoder) encoder.configure({
        codec: codec === "av1" ? "av01.0.16M.08" : "avc1.640034",
        width, height, bitrate, framerate: fps, latencyMode: "realtime",
        ...(codec !== "h264" ? {} : { avc: { format: "annexb" } }),
    });
    let packet;
    const get = async i => new Uint8Array(await (await fetch("/source?frame=" + i)).arrayBuffer());
    let next = get(0);
    for (let i = 0; i < frames; ++i) {
        if (i % packetFrames === 0) {
            packet = await next;
            if (i + packetFrames < frames) next = get(i + packetFrames);
            if (packet.length !== Math.min(packetFrames, frames - i) * src.length)
                throw Error("Short input at frame " + i);
        }
        const offset = i % packetFrames * src.length;
        src.set(packet.subarray(offset, offset + src.length));
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, sw, sh, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, src);
        draw();
        if (sample) {
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            await send(pixels);
        } else {
            // Like the live path, transfer synchronously before the browser
            // discards the drawing buffer. Read back just the block mask.
            ctx.drawImage(gl.canvas, 0, 0);
            flags.push(compare(i));
            const frame = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / fps), alpha: "discard" });
            try {
                if (error) throw error;
                encoder.encode(frame, { keyFrame: i % Math.round(3 * fps) === 0 });
            } finally {
                frame.close();
            }
            while (encoder.encodeQueueSize > 4 && !error) await new Promise(r => setTimeout(r, 2));
            if (error) throw error;
        }
        const glError = i % 32 && i + 1 < frames ? 0 : gl.getError();
        if (glError || gl.isContextLost()) throw Error("WebGL error " + glError + " at frame " + i);
    }
    if (encoder) {
        await encoder.flush();
        encoder.close();
        await sends;
        if (error) throw error;
        if (index !== frames) throw Error("Short encode: " + index);
    }
    gpu.dispose();
}

function verify(output, width, height) {
    const [v] = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0",
        "-show_streams", "-of", "json", output])).streams;
    if (+v.nb_frames !== count || v.width !== width || v.height !== height ||
        Math.abs(+v.duration - count * fpsDen / fpsNum) > 0.001) throw Error("Mux verification failed: " + output);
}

// VideoToolbox changes quantizers as its buffer fills. Supply true
// unchanged-block flags to the final encoder, turn off cross-block filtering,
// and put seek points just before safe chapter starts. A keyframe
// discards the reference frame, so only insert one where all macroblocks
// move. print-avc verifies this against the freshly rendered mask.
async function stabilize(capture, width, height) {
    const qp = { 780: 36, 860: 36, 2880: 44, 3840: 46, 5120: 46 }[width];
    const output = dir + "/candidate/" + width + "x" + height + "-h264" + (values.limit ? "-test" : "") + ".mp4";
    // Pairs of [keyframe index, playback position in seconds] measured
    // on the 30 fps master. The rejected 5K test uses frame zero alone.
    const starts = width < 1000 ? chapters.phone : chapters.desktop;
    const keys = width === 5120 ? [0] : starts.map(([n]) => n).filter(n => n < count);
    const ff = ["-nostdin", "-y", "-v", "error"];
    const config = [width, height, qp, count, fpsNum, fpsDen, capture + ".blocks"].map(String);
    const children = [];
    function run(command, args) {
        const child = spawn(command, args, { stdio: ["pipe", "pipe", "inherit"] });
        children.push(child);
        return child;
    }
    try {
        const decode = run("ffmpeg", [...ff, "-threads", "4", "-filter_threads", "2", "-i", capture,
            "-vf", "scale=in_range=auto:out_range=tv:out_color_matrix=bt709,format=yuv420p",
            "-threads", "1", "-f", "rawvideo", "pipe:1"]);
        const encode = run(helper, [...config, ...keys.map(String)]);
        const mux = run("ffmpeg", [...ff, "-r", meta.avg_frame_rate, "-f", "h264", "-i", "pipe:0",
            "-c:v", "copy", "-movflags", "+faststart", "-f", "mp4", output + ".part"]);
        async function check(child) {
            const [code] = await once(child, "exit");
            if (code !== 0) throw Error(child.spawnfile + " exited " + code + ": " + output);
        }
        await Promise.all([
            pipeline(decode.stdout, encode.stdin), pipeline(encode.stdout, mux.stdin),
            check(decode), check(encode), check(mux),
        ]);
        const playback = run("ffmpeg", [...ff, "-threads", "4", "-i", output + ".part",
            "-threads", "1", "-pix_fmt", "yuv420p", "-f", "rawvideo", "pipe:1"]);
        const audit = run(helper, [...config, "verify"]);
        await Promise.all([pipeline(playback.stdout, audit.stdin), check(playback), check(audit)]);
    } finally {
        for (const child of children) if (child.exitCode === null) child.kill();
    }
    verify(output + ".part", width, height);
    await rename(output + ".part", output);
    const bytes = (await stat(output)).size;
    console.log(output, bytes, "bytes", bytes > budget ? "OVER 2x: use smaller integer fallback" : "",
        width === 5120 ? "5K: check decoder support before enabling" : "");
}

async function bake(browser, width, height) {
    const name = dir + "/" + width + "x" + height;
    const sample = !!values.samples;
    // VideoToolbox rejects 5K AVC on this host. Still bake that bucket
    // in AV1 so its full-loop cost can be rechecked after a shader change.
    const codec = width === 5120 ? "av1" : "h264";
    const bitrate = width < 1000 ? 42_000_000 : width === 2880 ? 86_000_000 : width === 3840 ? 96_000_000 : 16_000_000;
    const output = name + (sample ? ".rgba" : "-" + codec + (values.limit ? "-test" : "") + ".mp4");
    const children = [];
    const run = args => {
        const child = spawn("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args], { stdio: ["pipe", "pipe", "inherit"] });
        children.push(child);
        return child;
    };
    const decoder = run(["-threads", "4", "-filter_threads", "2", "-i", source, "-frames:v", String(count),
        "-threads", "1", "-f", "rawvideo", "-pix_fmt", "gray", "pipe:1"]);
    const encoder = sample ? null : run([
        "-r", meta.avg_frame_rate, "-f", codec === "av1" ? "obu" : codec, "-i", "pipe:0",
        "-c:v", "copy", "-tag:v", codec === "av1" ? "av01" : "avc1", "-movflags", "+faststart",
        "-f", "mp4", output + ".part"]);
    const masks = !sample && createWriteStream(output + ".blocks.part");
    const sink = encoder?.stdin ?? createWriteStream(output + ".part");
    const exits = Promise.all(children.map(child => once(child, "exit")));
    const began = Date.now();
    let sent = 0, decoded = 0;
    // A tiny --samples input can finish before the first browser GET. Drain
    // the child immediately into a bounded stream so exit cannot discard it.
    const data = decoder.stdout.pipe(new PassThrough())[Symbol.asyncIterator]();
    let pending = Buffer.alloc(0);
    const server = createServer(async (req, res) => {
        if (req.headers.host !== "127.0.0.1:" + server.address().port ||
            (req.headers.origin && req.headers.origin !== "http://" + req.headers.host))
            return res.writeHead(403).end();
        if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html><link rel=icon href=data:,>");
        if (req.url.startsWith("/source?frame=")) {
            const first = Number(req.url.split("=")[1]);
            if (first !== decoded || first >= count) return res.writeHead(400).end();
            decoded += Math.min(packetFrames, count - first);
            let left = (decoded - first) * meta.width * meta.height;
            res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": left });
            while (left > 0) {
                if (!pending.length) pending = (await data.next()).value;
                if (!pending) return res.destroy();
                const n = Math.min(pending.length, left);
                res.write(pending.subarray(0, n));
                pending = pending.subarray(n);
                left -= n;
            }
            if (decoded === count) await data.next();
            return res.end();
        }
        if (req.url === "/blocks" && masks && req.method === "POST") {
            for await (const chunk of req) if (!masks.write(chunk)) await once(masks, "drain");
            return res.end();
        }
        if (!req.url.startsWith("/out?frames=") || req.method !== "POST" ||
            (sample && +req.headers["content-length"] !== width * height * 4)) return res.writeHead(400).end();
        try {
            for await (const chunk of req) if (!sink.write(chunk)) await once(sink, "drain");
            sent += Number(req.url.split("=")[1]);
            if (sent % 160 === 0 || sent === count)
                console.log(width, sent + "/" + count, (sent * 1000 / (Date.now() - began)).toFixed(2) + " fps");
            res.end();
        } catch (error) {
            console.error(error);
            res.writeHead(500).end();
        }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    console.log("Rendering", output);
    const page = await browser.newPage();
    try {
        page.on("console", msg => console.log(msg.text()));
        await page.goto("http://127.0.0.1:" + server.address().port);
        await page.evaluate(scripts.join("\n") + `
            window.PrintGL = PrintGL;
            window.blockComparison = gl => program(gl, \`
                precision highp float;
                uniform highp sampler2D uPrior;
                uniform highp sampler2D uCurrent;
                uniform vec2 uSize;
                void main() {
                    // Input textures are bottom-up. Read mask rows in
                    // top-down encoder order. Clamp at partial edge blocks.
                    vec2 corner = floor(gl_FragCoord.xy) * 16.0 + 0.5;
                    for (int y = 0; y < 16; ++y) {
                        for (int x = 0; x < 16; ++x) {
                            vec2 uv = (corner + vec2(x, y)) / uSize;
                            uv.y = 1.0 - uv.y;
                            if (texture2D(uPrior, uv).rgb != texture2D(uCurrent, uv).rgb) {
                                gl_FragColor = vec4(0.0);
                                return;
                            }
                        }
                    }
                    gl_FragColor = vec4(1.0);
                }
            \`);
        `);
        await page.evaluate(render, {
            paper: (await readFile("components/print/paper.webp")).toString("base64"),
            width, height, sw: meta.width, sh: meta.height, frames: count,
            codec, sample, fps: fpsNum / fpsDen, bitrate, packetFrames,
        });
        sink.end();
        if (!sink.writableFinished) await once(sink, "finish");
        if ((await exits).some(([code]) => code !== 0) || sent !== count) throw Error("Incomplete bake: " + output);
        if (!sample) {
            masks.end();
            if (!masks.writableFinished) await once(masks, "finish");
            if (masks.bytesWritten !== count * Math.ceil(width / 16) * Math.ceil(height / 16))
                throw Error("Short mask");
            verify(output + ".part", width, height);
            await rename(output + ".blocks.part", output + ".blocks");
        }
        await rename(output + ".part", output);
    } finally {
        await page.close();
        server.closeAllConnections();
        server.close();
        for (const child of children) if (child.exitCode === null) child.kill();
    }
    if (!sample) await stabilize(output, width, height);
}

// Use a fresh headless Chrome when WebKit loses its WebGL context.
// Keep the shader, frame checks and decoded stationary-block audit identical.
const browser = values.chrome ? await chromium.launch({ channel: "chrome" }) : await webkit.launch();
try {
    for (const [width, height] of selected) await bake(browser, width, height);
} finally {
    await browser.close();
}
