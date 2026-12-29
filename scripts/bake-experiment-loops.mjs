// Usage: node scripts/bake-experiment-loops.mjs [campfire|emotion] (local hardware WebGL; uses ops browser).
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ts from 'typescript';
import sharp from 'sharp';

const exec = promisify(execFile);
const root = new URL('../', import.meta.url);
const output = new URL('out/experiments-print/', root);
const tabs = `experiment-bake-${process.pid}`;
const allKinds = ['campfire', 'emotion'];
const requested = process.argv.slice(2);
const kinds = requested.length ? requested : allKinds;
for (const kind of kinds) {
    if (!allKinds.includes(kind)) throw Error(`Unknown kind: ${kind}`);
}
const count = 24, size = 300, columns = 6;
await mkdir(output, { recursive: true });
const modules = new Map(await Promise.all(kinds.map(async kind => [kind, ts.transpileModule(
    await readFile(new URL(`components/content/${kind}Shader.ts`, root), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } },
).outputText])));
const html = `<body><div id="anchor" style="width:300px;height:300px"></div><script type="module">
${kinds.map(k => `import { create${k[0].toUpperCase()}${k.slice(1)}Controller } from '/${k}.js';`).join('\n')}
HTMLMediaElement.prototype.play = function(){ return Promise.resolve(); };
window.controllers = { ${kinds.map(k => `${k}:create${k[0].toUpperCase()}${k.slice(1)}Controller()`).join(', ')} };
for(const c of Object.values(controllers)) { if(!c) throw Error('Hardware WebGL required'); c.attachElement(document.querySelector('#anchor')); }
window.capture = async function(kind, time) {
 const c=controllers[kind], v=document.querySelector('video[data-experiment-video="'+kind+'"]');
 if(v.readyState<2) await new Promise(r=>v.addEventListener('loadeddata',r,{once:true}));
 if(v.currentTime!==time) await new Promise(r=>{v.addEventListener('seeked',r,{once:true});v.currentTime=time});
 const raw=c.frameCanvas, canvas=document.createElement('canvas'); canvas.width=raw.width;canvas.height=raw.height;
 const ctx=canvas.getContext('2d');ctx.drawImage(raw,0,0);const image=ctx.getImageData(0,0,canvas.width,canvas.height);
 for(let i=0;i<image.data.length;i+=4){const d=image.data, lum=(.299*d[i]+.587*d[i+1]+.114*d[i+2])/255;
 d[i+3]=Math.round(255*(kind==='emotion'?Math.min(1,2*Math.pow(lum,.9)):Math.min(1,(1-lum)*1.085)));d[i]=d[i+1]=d[i+2]=0;}
 ctx.putImageData(image,0,0);return canvas.toDataURL('image/png');
};window.ready=true;
</script>`;
const server = createServer(async (req, res) => {
    try {
        const path = new URL(req.url, 'http://localhost').pathname;
        let data, type;
        if (path === '/') { data = Buffer.from(html); type = 'text/html'; }
        else if (/^\/(campfire|emotion)\.js$/.test(path)) { data = Buffer.from(modules.get(path.slice(1, -3))); type = 'text/javascript'; }
        else if (/^\/experiments\/(campfire-loop|emotion-s1)\.mp4$/.test(path)) {
            data = await readFile(new URL(`components/content${path}`, root)); type = 'video/mp4';
        } else { res.writeHead(404).end(); return; }
        const range = req.headers.range?.match(/bytes=(\d+)-(\d*)/);
        if (range) {
            const start = Number(range[1]), end = Math.min(data.length - 1, range[2] ? Number(range[2]) : data.length - 1);
            res.writeHead(206, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${data.length}`, 'Content-Length': end-start+1 });
            res.end(data.subarray(start, end+1));
        } else { res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length }); res.end(data); }
    } catch { res.writeHead(500).end(); }
});
await new Promise(resolve => server.listen(0, resolve));
async function browser(...args) {
    const { stdout } = await exec('ops', ['browser', ...args, '--tabs', tabs], { maxBuffer: 16 * 1024 * 1024 });
    return stdout.trim();
}
try {
    await browser('open', `http://localhost:${server.address().port}/?track=off`, '--viewport', '1280x900');
    await browser('wait', '1000');
    for (const kind of kinds) {
        const still = await sharp(new URL(`components/content/${kind}-print-poster.png`, root).pathname).resize(size, size).ensureAlpha().raw().toBuffer();
        const frames = [];
        for (let index = 0; index < count; index++) {
            const { result:length } = JSON.parse(await browser('script', `return capture(${JSON.stringify(kind)}, ${index / 8 + (kind === 'campfire' ? .5 : 0)}).then(data=>{window.captureData=data;return data.length})`));
            let dataUrl = '';
            for (let offset = 0; offset < length; offset += 20000) {
                dataUrl += JSON.parse(await browser('script', `return captureData.slice(${offset},${offset+20000})`)).result;
            }
            const raw = await sharp(Buffer.from(dataUrl.split(',')[1], 'base64')).resize(size, size).ensureAlpha().raw().toBuffer();
            // Blend both boundaries to the exact existing still; last and first frames coincide.
            const weight = Math.min(1, index / 4, (count - 1 - index) / 4);
            for (let p = 0; p < raw.length; p++) raw[p] = Math.round(still[p] * (1-weight) + raw[p] * weight);
            // 32 alpha levels keep the LED pixels crisp while bounding atlas transfer size.
            for (let p = 0; p < raw.length; p += 4) {
                raw[p+3] = Math.min(255, Math.round(raw[p+3] / 8) * 8);
            }
            frames.push(raw);
        }
        const composite = frames.map((input, index) => ({ input, raw: { width:size, height:size, channels:4 }, left:(index%columns)*size, top:Math.floor(index/columns)*size }));
        const sheet = sharp({ create:{ width:columns*size, height:count/columns*size, channels:4, background:'#00000000' } }).composite(composite);
        const file = new URL(`components/print/${kind}-print-loop.webp`, root);
        await sheet.clone().webp({ quality:80, alphaQuality:100, effort:6 }).toFile(file.pathname);
        const encoded = await readFile(file);
        if (encoded.length > 400 * 1024) throw Error(`${kind}: exceeds 400 KB (${encoded.length})`);
        await sheet.clone().flatten({ background:'#ffffff' }).png().toFile(new URL(`${kind}-loop-contact.png`, output).pathname);
        await sharp({create:{width:size*4,height:size,channels:4,background:'#00000000'}}).composite([count-2,count-1,0,1].map((i,x)=>({input:frames[i],raw:{width:size,height:size,channels:4},left:x*size,top:0}))).flatten({ background:'#ffffff' }).png().toFile(new URL(`${kind}-loop-point.png`,output).pathname);
        console.log(`${kind}: ${encoded.length} bytes; ${count} frames, 3 seconds, ${(columns*size*(count/columns)*size*4/1024/1024).toFixed(2)} MiB decoded; first/last raw frames identical=${frames[0].equals(frames[count-1])}`);
    }
} finally {
    await browser('close').catch(() => {});
    await new Promise(resolve => server.close(resolve));
}
