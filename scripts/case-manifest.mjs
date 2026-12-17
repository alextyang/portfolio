// Build the staging list and browser manifest only from measured, verified
// local encodes. Do not contact or write to the asset host.
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile, stat } from "node:fs/promises";

const dir = "out/case-video/";
const measured = new Map();
for (const name of (await readdir(dir)).sort()) {
    if (!/-\d+-q\d+\.json$/.test(name)) continue;
    const row = JSON.parse(await readFile(dir + name));
    if (row.sourceBytes !== (await stat("public" + row.src)).size) throw Error("Stale " + name);
    const key = row.src + ":" + row.key;
    if (!measured.has(key)) measured.set(key, []);
    measured.get(key).push(row);
}
if (!measured.size) throw Error("Run bake:case-video first");
const files = {}, stage = [], rejected = [];
for (const choices of measured.values()) {
    // The two archival-only clips were tested too, not routed into the app.
    choices.sort((a,b) => a.qp - b.qp);
    // Aim for <= 2x the original. Keep small files under 1 Mb/s and
    // 1.5 MB even if AVC row headers alone would nearly exhaust 2x.
    const fits = (r, kind) => r[kind].stationary && r[kind].decodeMs < 1000/30 &&
        (r[kind].bytes <= 2*r.sourceBytes || (r[kind].bytes <= 1500000 && r[kind].kbps < 1000));
    const grey = choices.find(r => fits(r, "grey"));
    const row = grey ?? choices.find(r => fits(r, "rgb"));
    if (!row) {
        rejected.push(choices.at(-1));
        continue;
    }
    const { src, key, w, h, frames, qp } = row;
    const kind = grey ? "grey" : "rgb";
    const file = row[kind];
    if (src.endsWith("/backlog-home-site.mp4") || src.endsWith("/eta-demo-ac-popup.mp4")) continue;
    const bytes = await readFile(file.path);
    if (!file.stationary || file.bytes !== bytes.length ||
        createHash("sha256").update(bytes).digest("hex") !== file.sha256) throw Error("Unverified " + file.path);
    (files[src] ??= {})[key] = { w, h, sha256: file.sha256, ...(grey ? {} : {rgb:true}) };
    stage.push({ src, key, w, h, frames, qp, kind, ...file });
}
const json = value => JSON.stringify(value,null,2) + "\n";
await writeFile(dir+"stage.json",json(stage));
await writeFile(dir+"rejected.json",json(rejected));
// Keep one diffable line per raster in the browser lookup.
const records = Object.entries(files).map(([src, sizes]) => {
    const rows = Object.entries(sizes).map(([key, entry]) => '    ' + JSON.stringify(key) + ': ' + JSON.stringify(entry));
    return '  ' + JSON.stringify(src) + ': {\n' + rows.join(',\n') + '\n  }';
});
await writeFile("components/print/caseVideoSizes.json", "{\n" + records.join(",\n") + "\n}\n");
console.log(measured.size,"measured;",stage.length,"to stage;",rejected.length,"over budget");
