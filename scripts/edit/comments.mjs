#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function main(argv = process.argv.slice(2)) {
  const args = [...argv];
  function option(name) { const i = args.indexOf(name); if (i < 0) return undefined; if (!args[i + 1]) throw new Error(`${name} needs a value`); return args.splice(i, 2)[1]; }
  function flag(name) { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; }
  const origin = option('--origin') || process.env.EDIT_ORIGIN;
  const json = flag('--json'), all = flag('--all'), force = flag('--force'), done = flag('--done'), question = flag('--question');
  const anchor = option('--anchor'), valueFile = option('--value-file'), textFile = option('--text-file');
  const base = (process.env.EDIT_URL || `http://127.0.0.1:${process.env.PORT || 4321}`).replace(/\/$/, '');
  async function request(route, body) {
    const response = await fetch(base + '/__edit/' + route, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin || new URL(base).origin }, body: JSON.stringify(body) });
    const data = await response.json(); if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`); return data;
  }
  const [command, ...ids] = args;
  const id = encodeURIComponent(ids[0] || '');
  let output;
  if (command === 'list') output = await request('comments/list', { all });
  else if (command === 'show' && ids.length === 1) output = await request(`comments/${id}`);
  else if (command === 'start' && ids.length) {
    output = [];
    for (const i of ids) output.push(await request(`comments/${encodeURIComponent(i)}/agent`, { status: 'working' }));
  } else if (command === 'text' && ids.length === 1 && valueFile && /^\d+$/.test(anchor || '')) {
    output = await request(`comments/${id}/text`, { anchor: Number(anchor), value: fs.readFileSync(valueFile, 'utf8'), force });
  } else if (command === 'reply' && ids.length === 1 && textFile && done !== question) {
    output = await request(`comments/${id}/agent`, { status: done ? 'done' : 'question', text: fs.readFileSync(textFile, 'utf8') });
  } else if (command === 'update') {
    await request('update', {});
    const deadline = Date.now() + 15 * 60 * 1000;
    while (true) {
      const state = await request('state');
      if (!state.updating) { if (state.updateError) throw new Error(state.updateError); output = { commit: state.commit, message: 'The latest build is served' }; break; }
      if (Date.now() > deadline) throw new Error('The editor update timed out');
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  } else throw new Error('Usage: comments.mjs list [--all] | show ID | start ID... | text ID --anchor N --value-file FILE [--force] | reply ID (--done|--question) --text-file FILE | update [--json] [--origin URL]');
  if (json) console.log(JSON.stringify(output, null, 2));
  else if (command === 'list') for (const c of output.comments) console.log(`${c.id}\t${c.page}\t${c.status}\t${c.anchors.map(a => a.kind === 'text' ? a.quote : a.label).join(' / ')}\t${c.messages.at(-1).text}`);
  else if (command === 'show') console.log(JSON.stringify(output.comment, null, 2));
  else if (command === 'text') console.log(`Saved. Previous text:\n${output.previous}`);
  else if (command === 'update') console.log(`${output.message}: ${output.commit}`);
  else console.log('Saved.');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e => { console.error(e.message); process.exitCode = 1; });
