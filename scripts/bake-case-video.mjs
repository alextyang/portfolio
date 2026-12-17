// macOS: npm run bake:case-video [-- --clip home-stage1 --qp 26]
// Inputs and encodes never leave this machine. See the phase 2 report.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import { PAPER_SEED, risoFragment } from "../components/print/riso.ts";

const { values } = parseArgs({ options: {
    clip: { type: "string" }, width: { type: "string" }, qp: { type: "string", default: "26" }, all: { type: "boolean" },
    resume: { type:"boolean" }, retry: { type:"boolean" },
} });
const qp = Number(values.qp);
if (!Number.isInteger(qp) || qp < 1 || qp > 51) throw Error("Invalid QP");
const root = "out/case-video";
await mkdir(root, { recursive: true });
const ink = root + "/ink", avc = root + "/avc", shader = root + "/riso.frag";
const cc = ["-O3", "-Wall", "-Wextra"];
execFileSync("cc", [...cc, "-framework", "OpenGL", "scripts/case-ink.c", "-o", ink]);
const flags = execFileSync("pkg-config", ["--cflags", "--libs", "x264"], { encoding: "utf8" });
execFileSync("cc", [...cc, "-o", avc, "scripts/print-avc.c", ...flags.trim().split(/\s+/)]);
await writeFile(shader, "#version 120\n#define RISO_BAKE\n" + risoFragment.replace("precision highp float;", ""));

// Rounded 2x content widths. First two: phone (390), desktop (1440).
// --all adds 430/768/1024/1280, where a layout has additional keys.
// AVC 4:2:0 needs even dimensions. Crop the spare edge, never stretch.
const tall = [706,1290,786], slide = [578,1290,658];
const widths = {
    "combined-schedules": tall, "backlog-home-site": tall,
    "eta-template-population": [...tall,578,658], "eta-schedule": slide, "eta-automation-assistant": slide,
    "eta-demo-ac-popup": [706,1330,786,1462,1169,1333],
    "eta-demo-publisher": [706,1330,786,1462,1169,1333],
    "eta-demo-dynamic-form": [706,794,786,1290,698,796],
    "eta-demo-html-editor": [706,2190,786,1462,1918],
    "eta-demo-email-saves": [706,705,786,1290,619],
    "eta-demo-email-card": [706,1419,786,1462,1248,1423],
    "eta-demo-schedule-entry": [706,1419,786,1462,1248,1423],
    "backlog-bundle-navigation": [706,1062,786,1462,934,1064],
    "backlog-speaking": [706,1062,786,1462,934,1064],
};
const ff = ["-v","error","-nostdin","-y"];
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const probe = path => JSON.parse(execFileSync("ffprobe", ["-v","error","-select_streams","v:0",
    "-show_streams","-of","json",path])).streams[0];
const fps = 30;
async function bake(src, meta, key, sourceBytes, qp) {
    const w = key + key % 2;
    const h = 2 * Math.ceil(key * meta.height / meta.width / 2);
    const frames = Math.max(1,Math.round(+meta.duration * fps));
    const name = src.split("/").pop().slice(0,-4) + "-" + key + "-q" + qp;
    const base = root + "/" + name;
    if (values.resume && existsSync(base+".json")) {
        const cached = JSON.parse(await readFile(base+".json"));
        if (cached.sourceBytes === sourceBytes && cached.w === w && cached.h === h &&
            cached.frames === frames && existsSync(cached.grey.path) && existsSync(cached.rgb.path)) return cached;
    }
    const children = [];
    const checks = [];
    function run(cmd,args) {
        const proc = spawn(cmd,args.map(String),{stdio:["pipe","pipe","inherit"]});
        children.push(proc);
        checks.push(once(proc, "exit").then(([code]) => {
            if (code !== 0) throw Error(cmd + " exited " + code + ": " + name);
        }));
        return proc;
    }
    const outputs = ["grey","rgb"].map(kind => {
        const file = base + "-" + kind;
        const config = [w,h,qp,frames,fps,1,file+".blocks"];
        return { kind, config, path:file+".mp4" };
    });
    try {
        const decode = run("ffmpeg", [...ff,"-threads",4,"-filter_threads",2,"-i","public"+src,
            "-vf","fps="+fps+",scale="+w+":"+h+":flags=bilinear,tpad=stop_mode=clone:stop_duration=1",
            "-frames:v",frames,"-pix_fmt","rgb24","-threads",1,"-f","rawvideo","pipe:1"]);
        const render = run(ink,[w,h,frames,shader,PAPER_SEED]);
        checks.push(pipeline(decode.stdout,render.stdin));
        for (const {kind,config,path} of outputs) {
            const encode = run(avc,[...config,kind]);
            const mux = run("ffmpeg",[...ff,"-r",fps,"-f","h264","-i","pipe:0","-c:v","copy","-movflags","+faststart",path]);
            render.stdout.pipe(encode.stdin);
            checks.push(pipeline(encode.stdout,mux.stdin));
        }
        await Promise.all(checks);
        const data = { src,key,w,h,frames,qp,sourceBytes };
        for (const {kind,config,path} of outputs) {
            const stream = probe(path);
            if (+stream.nb_frames !== frames || stream.width !== w || stream.height !== h ||
                Math.abs(+stream.duration - frames/fps) > 0.001) throw Error("Bad mux " + path);
            const play = run("ffmpeg",[...ff,"-threads",4,"-i",path,"-threads",1,"-pix_fmt","yuv420p","-f","rawvideo","pipe:1"]);
            const test = run(avc,[...config,"verify"]);
            checks.push(pipeline(play.stdout,test.stdin));
            await Promise.all(checks);
            const start = performance.now();
            execFileSync("ffmpeg",[...ff,"-threads","4","-i",path,"-f","null","-"]);
            const decodeMs = (performance.now()-start)/frames;
            const bytes = (await stat(path)).size;
            const sha256 = hash(await readFile(path));
            const stationary = (await readFile(config[6])).reduce((a,b)=>a+b,0);
            if (!stationary) throw Error("No stationary blocks in " + path);
            data[kind] = {path,bytes,kbps:bytes*8*fps/frames/1000,decodeMs,stationary,sha256,
                url:"https://assets.alexya.ng/about/case-print-"+sha256+".mp4"};
        }
        await writeFile(base+".json", JSON.stringify(data,null,2)+"\n");
        console.log(name,w,h,frames,sourceBytes,data.grey.bytes,data.rgb.bytes);
        return data;
    } finally {
        for (const child of children) if (child.exitCode === null) child.kill();
    }
}

let count = 0;
for (const group of ["cache","emails"]) {
    for (const file of (await readdir("public/case/"+group)).sort()) {
        if (!file.endsWith(".mp4") || (values.clip && !file.includes(values.clip))) continue;
        const src = "/case/"+group+"/"+file;
        const keys = widths[file.slice(0,-4)] ?? (/^(home|cohort)-stage[123]-page[12]\.mp4$/.test(file)
            ? file.endsWith("1.mp4") ? [706,965,786,1290,848,967] : [706,1159,786,1462,1019,1162] : null);
        if (!keys) throw Error("Measure plate widths for "+src);
        const meta = probe("public"+src);
        const sourceBytes = (await stat("public"+src)).size;
        for (const key of values.all ? keys : file==="eta-template-population.mp4" ? [706,1290,578] : keys.slice(0,2)) {
            if (values.width && +values.width !== key) continue;
            const first = await bake(src,meta,key,sourceBytes,qp);
            if (values.retry && first.grey.bytes > 2*sourceBytes && qp < 34) {
                const retry = await bake(src,meta,key,sourceBytes,34);
                if (retry.grey.bytes > 2*sourceBytes) {
                    for (const q of [40,44,46]) {
                        const step = await bake(src,meta,key,sourceBytes,q);
                        if (Math.min(step.grey.bytes,step.rgb.bytes) <= 2*sourceBytes) break;
                    }
                }
            }
            count++;
        }
    }
}
if (!count) throw Error("No matching case files");
