import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createEditApiHandler, buildAllowedOrigins } from './server.mjs';
import { git } from './workflow.mjs';
export const exec = promisify(execFile);
export const pause = ms => new Promise(r => setTimeout(r, ms));
export async function until(check, ms = 15000) { const end = Date.now() + ms; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await pause(20); } }
export function temporary() { return fs.mkdtempSync(path.join(os.tmpdir(), 'edit-workflow-')); }
export function comment(id = 'c1') { return { id, page: '/', anchors: [{ kind: 'text', quote: 'Original text', prefix: '', suffix: '', path: 'h1', block: { page: '/', id: 'title', kind: 'text', source: 'h1', original: 'Original text', value: 'Original text', commit: 'base' } }], viewport: { width: 800, height: 600 }, top: 5, status: 'open', messages: [{ id: 'm1', from: 'owner', text: 'Please change this', at: 1 }], commit: 'base', createdAt: 1, updatedAt: 1 }; }
export function edit(id = 'title', value = 'Updated text', original = 'Original text', updatedAt = 10) { return { page: '/', id, kind: 'text', original, value, source: id, updatedAt }; }
export async function api({ root, appDir = root, port = 0, env = {}, typecheck, wakeOptions, requestUpdate, workflowOptions = {} } = {}) {
  const dataDir = path.join(root, 'data'); fs.mkdirSync(dataDir, { recursive: true });
  const meta = { ready: true, commit: 'base', updating: false };
  const allowedOrigins = buildAllowedOrigins({ port });
  const handler = createEditApiHandler({ editsPath: path.join(dataDir, 'edits.json'), historyPath: path.join(dataDir, 'history.jsonl'), allowedOrigins, getMeta: () => meta, workflowOptions: { appDir, env, typecheck, wakeOptions, requestUpdate: requestUpdate || (async () => {}), ...workflowOptions } });
  const server = http.createServer((req, res) => void handler(req, res, new URL(req.url, `http://127.0.0.1:${port}`)));
  await new Promise(r => server.listen(port, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`; allowedOrigins.add(base);
  async function call(route, body, method = body === undefined ? 'GET' : 'POST', origin = base) {
    const res = await fetch(`${base}/__edit/${route}`, { method, headers: { Connection: 'close', 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, ...(method === 'GET' ? {} : { body: JSON.stringify(body || {}) }) });
    return { status: res.status, body: await res.json() };
  }
  return { call, dataDir, handler, meta, base, close: async () => { handler.workflow.close(); await new Promise(r => server.close(r)); } };
}
export async function repo(root) {
  const origin = path.join(root, 'origin.git'), draft = path.join(root, 'draft'), main = path.join(root, 'main');
  fs.mkdirSync(origin); await git(origin, 'init', '--bare', '--initial-branch=main');
  await git(root, 'clone', origin, main);
  await git(main, 'config', 'user.name', 'Test'); await git(main, 'config', 'user.email', 'test@example.invalid');
  fs.mkdirSync(path.join(main, 'components')); fs.writeFileSync(path.join(main, 'components', 'title.tsx'), 'export const title = "Original text";\nexport const other = "Other text";\n');
  await git(main, 'add', '.'); await git(main, 'commit', '-m', 'Base'); await git(main, 'push', 'origin', 'main');
  await git(root, 'clone', origin, draft); await git(draft, 'config', 'user.name', 'Test'); await git(draft, 'config', 'user.email', 'test@example.invalid'); await git(draft, 'checkout', '-b', 'editor/draft');
  const publish = path.join(root, 'publish');
  fs.writeFileSync(publish, `#!${process.execPath}\nlet raw='';process.stdin.on('data',b=>raw+=b);process.stdin.on('end',()=>{const p=JSON.parse(raw);require('node:child_process').execFileSync('git',['push','origin',p.sha+':refs/heads/main'],{cwd:p.dir,stdio:'pipe'});});\n`, { mode: 0o700 });
  return { main, draft, origin, publish, env: { EDIT_DRAFT_DIR: draft, EDIT_DRAFT_BRANCH: 'editor/draft', EDIT_PUBLISH_CMD: publish } };
}
export async function statusServer(port = 0) { const s = http.createServer((_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end('{"state":"success"}'); }); await new Promise(r => s.listen(port, '127.0.0.1', r)); return { url: `http://127.0.0.1:${s.address().port}/{sha}`, close: () => new Promise(r => s.close(r)) }; }
