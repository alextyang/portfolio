// Private editor workflow. No routes or imports from this module enter public builds.
import fs from 'node:fs';
import crypto from 'node:crypto';
import ts from 'typescript';
import { SourceCache } from './source-cache.mjs';
import { ownerReason, ownerError } from './owner-messages.mjs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { executable, managedExecutable, waitForManaged } from './runtime.mjs';
import { git, ancestor, ancestorState, cleanDraft, syncDraft, designList, recoverMerge, commitSelected } from './draft.mjs';
import { editorPageName } from '../../components/edit/pageName.mjs';
export function recordLabel(e) {
  const phrase = /^home:phrase:(\d+)$/.exec(e.id || '');
  const poster = /^poster:.*-caption:(sub|title)$/.exec(e.id || '');
  return (e.label || e.heading || (phrase ? `Intro line ${Number(phrase[1]) + 1}` :
    poster ? `Poster ${poster[1] === 'sub' ? 'subtitle' : 'title'}` :
    e.kind === 'caption' ? 'Caption' : e.kind === 'case-body' ? 'Body text' :
    e.kind === 'abbr-title' ? 'Abbreviation title' : /:h[1-6]$/.test(e.source || '') ? 'Heading' : 'Text')).slice(0, 120);
}

export { executable, git, cleanDraft, syncDraft, designList };
import { applyEdits, collectCandidateFiles, extractAstTextSlots, findContentTemplateLiteral, findSequenceAlreadyAppliedFile } from './apply.mjs';
const exec = promisify(execFile);
export function atomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, file);
}
function fail(message, statusCode = 400) { throw Object.assign(new Error(message), { statusCode }); }
function str(v, max, name, empty = false) {
  if (typeof v !== 'string' || v.length > max || (!empty && !v.length)) fail(`Invalid ${name}`);
}
function num(v, name) { if (!Number.isFinite(v) || v < 0) fail(`Invalid ${name}`); }
const statuses = ['open', 'working', 'done', 'question', 'resolved'];
export function validateComment(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) fail('Invalid comment');
  str(c.id, 200, 'comment id'); str(c.page, 1000, 'page'); str(c.commit, 200, 'commit', true);
  if (!statuses.includes(c.status)) fail('Invalid status');
  num(c.createdAt, 'createdAt'); num(c.updatedAt, 'updatedAt'); num(c.top, 'top');
  num(c.viewport?.width, 'viewport width'); num(c.viewport?.height, 'viewport height');
  if (!Array.isArray(c.anchors) || !c.anchors.length || c.anchors.length > 200) fail('A comment needs 1–200 anchors');
  for (const a of c.anchors) {
    if (!a || !['text', 'element'].includes(a.kind)) fail('Invalid anchor');
    str(a.path, 4000, 'anchor path', true);
    if (a.kind === 'text') { str(a.quote, 2000, 'quote', true); str(a.prefix, 60, 'prefix', true); str(a.suffix, 60, 'suffix', true); }
    else { str(a.tag, 100, 'tag'); str(a.label, 2000, 'label', true); str(a.text, 2000, 'element text', true); }
    if (a.block) {
      for (const k of ['id', 'page', 'kind', 'source', 'original', 'value', 'commit']) str(a.block[k], k === 'value' || k === 'original' ? 100000 : 2000, `block ${k}`, true);
      if (a.block.page !== c.page) fail('Block belongs to another page');
      if (a.block.slug !== undefined && !/^[\w-]+$/.test(a.block.slug)) fail('Invalid block slug');
      for (const k of ['start', 'end']) if (a.block[k] !== undefined) num(a.block[k], `block ${k}`);
    }
  }
  if (!Array.isArray(c.messages) || !c.messages.length || c.messages.length > 10000) fail('Invalid messages');
  for (const m of c.messages) {
    str(m?.id, 200, 'message id'); str(m.text, 5000, 'message'); num(m.at, 'message time');
    if (!['owner', 'agent'].includes(m.from)) fail('Invalid message author');
  }
  if (c.reveal !== undefined) {
    if (typeof c.reveal !== 'object' || c.reveal === null || Array.isArray(c.reveal) || JSON.stringify(c.reveal).length > 20000) fail('Invalid reveal');
    for (const key of ['carouselKey', 'segmentedKey', 'disclosureKey', 'abbrKey']) if (c.reveal[key] !== undefined) str(c.reveal[key], 2000, `reveal ${key}`, true);
    for (const key of ['phraseIndex', 'carouselIndex', 'segmentedIndex']) if (c.reveal[key] !== undefined) num(c.reveal[key], `reveal ${key}`);
    if (c.reveal.subPage !== undefined && !['intro', 'resume', 'contact'].includes(c.reveal.subPage)) fail('Invalid reveal page');
    if (c.reveal.captionView !== undefined && !['desktop', 'mobile'].includes(c.reveal.captionView)) fail('Invalid reveal caption');
    if (c.reveal.printerNotesOpen !== undefined && typeof c.reveal.printerNotesOpen !== 'boolean') fail('Invalid reveal printer notes');
  }
  return c;
}
export function loadComments(file) {
  if (!fs.existsSync(file)) return { version: 1, rev: 0, comments: {} };
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!s || !Number.isSafeInteger(s.rev) || !s.comments || typeof s.comments !== 'object' || Array.isArray(s.comments)) fail('Invalid comments.json');
  for (const [id, c] of Object.entries(s.comments)) { validateComment(c); if (id !== c.id) fail('Invalid comment key'); }
  return s;
}
// A successful delivery remains outstanding until an explicit agent list acknowledges it.
export class WakeQueue {
  constructor({ file, command, batchMs = 4000, retries = [10000, 30000, 120000, 600000], staleMs = 1800000, run = executable }) {
    Object.assign(this, { file, command, batchMs, retries, staleMs, run });
    this.s = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { seq: 0, events: [], outstanding: null, attempt: 0, error: '' };
    if (this.s.outstanding) {
      // Keep a recent delivery outstanding; replay an old delivery once per restart window.
      this.replayAt = Math.max(Date.now(), this.s.outstanding.at + staleMs);
    }
    this.schedule();
  }
  save() { atomic(this.file, this.s); }
  add(reason, comments, message, detail) {
    this.s.events.push({ seq: ++this.s.seq, reason, comments, message, detail });
    if (!this.s.nextAt && !this.s.outstanding) this.s.nextAt = Date.now() + this.batchMs;
    this.save(); this.schedule();
  }
  ack() {
    // Includes deliveries currently in flight: a list has observed all events up to this point.
    const through = this.s.seq;
    this.s.events = this.s.events.filter(e => e.seq > through);
    this.s.outstanding = null; this.s.attempt = 0; this.s.error = ''; this.s.nextAt = 0;
    this.acked = through; this.replayAt = 0; this.save(); this.schedule();
  }
  schedule() {
    clearTimeout(this.timer);
    if (!this.command || !this.s.events.length || this.running) return;
    if (this.s.outstanding && !this.replayAt) return;
    const at = this.s.outstanding ? this.replayAt : this.s.nextAt || Date.now() + this.batchMs;
    this.timer = setTimeout(() => void this.deliver(), Math.max(0, at - Date.now())); this.timer.unref();
  }
  async deliver() {
    if (this.running || !this.command || !this.s.events.length) return;
    this.running = true; this.replayAt = 0;
    const events = [...this.s.events], through = events.at(-1).seq;
    this.s.outstanding = { through, at: Date.now() }; this.save();
    try {
      await this.run(this.command, { reason: events.at(-1).reason, comments: [...new Set(events.flatMap(e => e.comments))], message: events.map(e => e.message).join('\n'), detail: events.map(e => e.detail).filter(Boolean).join('\n') || undefined });
      this.s.attempt = 0; this.s.error = '';
    } catch (e) {
      if ((this.acked || 0) < through) {
        this.s.outstanding = null; this.s.error = e.message;
        this.s.nextAt = Date.now() + this.retries[Math.min(this.s.attempt++, this.retries.length - 1)];
      }
    } finally { this.running = false; this.save(); this.schedule(); }
  }
  close() { clearTimeout(this.timer); }
}
// Read source through the comment-time record; never guess a changed block from its old offsets.
async function blockSource(root, block, commit) {
  if (block.slug && ['case-body', 'caption'].includes(block.kind)) {
    const rel = `content/${block.slug}/content.tsx`;
    const current = findContentTemplateLiteral(fs.readFileSync(path.join(root, rel), 'utf8'))?.runtime;
    if (current === undefined) fail('The current block source could not be read', 409);
    for (const value of [block.value, block.original]) if (value && current.indexOf(value) === current.lastIndexOf(value) && current.includes(value)) return value;
    const old = findContentTemplateLiteral(await git(root, 'show', `${commit}:${rel}`))?.runtime;
    if (!old || !Number.isInteger(block.start) || !Number.isInteger(block.end)) fail('The changed block cannot be located safely', 409);
    const prefix = old.slice(Math.max(0, block.start - 80), block.start), suffix = old.slice(block.end, block.end + 80);
    const start = prefix ? current.indexOf(prefix) + prefix.length : 0;
    const end = suffix ? current.indexOf(suffix, start) : current.length;
    if ((prefix && (!current.includes(prefix) || current.indexOf(prefix) !== current.lastIndexOf(prefix))) || (suffix && (end < start || current.indexOf(suffix) !== current.lastIndexOf(suffix)))) fail('The changed block cannot be located safely', 409);
    return current.slice(start, end);
  }
  const files = collectCandidateFiles(root);
  const contents = new Map(files.map(file => [file, fs.readFileSync(file, 'utf8')]));
  if (findSequenceAlreadyAppliedFile(block, contents)) return block.value;
  const current = files.flatMap(file => extractAstTextSlots(file, contents.get(file)).map(slot => slot.decoded));
  for (const value of [block.value, block.original]) if (current.filter(text => text === value).length === 1) return value;
  const candidates = [];
  for (const file of files) {
    const rel = path.relative(root, file);
    let old;
    try { old = extractAstTextSlots(file, await git(root, 'show', `${commit}:${rel}`)); } catch { continue; }
    const slots = extractAstTextSlots(file, fs.readFileSync(file, 'utf8'));
    const index = old.findIndex(slot => slot.decoded === block.original);
    if (index < 0 || old.filter(slot => slot.decoded === block.original).length !== 1 || slots.length !== old.length) continue;
    if (old.some((slot, i) => i !== index && slot.decoded !== slots[i]?.decoded)) continue;
    if (slots[index]?.context === old[index].context) candidates.push(slots[index].decoded);
  }
  if (candidates.length !== 1) fail('The source changed and this block cannot be located safely; refresh the comment before replacing it', 409);
  return candidates[0];
}

function pageTitles(root, sourceCache, snapshot) {
  const titles = {};
  const file = path.join(root, 'content', 'cases.tsx');
  if (!fs.existsSync(file)) return titles;
  const text = snapshot?.contents.get(file) ?? fs.readFileSync(file, 'utf8');
  const source = sourceCache.parse(file, text).sourceFile;
  function visit(node) {
    if (ts.isObjectLiteralExpression(node)) {
      const values = {};
      for (const prop of node.properties) if (ts.isPropertyAssignment(prop) && ts.isStringLiteral(prop.initializer)) values[prop.name.getText(source)] = prop.initializer.text;
      if (values.slug) titles[`/case/${values.slug}`] = values.title || values.previewTitle;
    }
    ts.forEachChild(node, visit);
  }
  visit(source); return titles;
}

export function createWorkflow({ dataDir, appDir, getMeta, getEdits, setEdits, reconcileEdits, requestUpdate, env = process.env, wakeOptions = {}, typecheck, onParse, checkAncestor = ancestorState, publishTimeoutMs = 600000, deployPollMs = 10000 }) {
  const commentsPath = path.join(dataDir, 'comments.json'), historyPath = path.join(dataDir, 'comments-history.jsonl');
  const publishPath = path.join(dataDir, 'publish.json');
  const wake = new WakeQueue({ file: path.join(dataDir, 'wake.json'), command: env.EDIT_WAKE_CMD, ...wakeOptions });
  let comments, commentsError = '';
  try { comments = loadComments(commentsPath); } catch (e) { commentsError = e.message; }
  const draftDir = env.EDIT_DRAFT_DIR, draftBranch = env.EDIT_DRAFT_BRANCH;
  let pub = fs.existsSync(publishPath) ? JSON.parse(fs.readFileSync(publishPath, 'utf8')) : { state: { phase: 'idle' }, published: {} };
  let busy = ['checking', 'publishing', 'deploying'].includes(pub.state.phase);
  const needsRecovery = busy;
  const sourceCache = new SourceCache({ onParse });
  const editChecks = new Map();
  const ancestorCache = new Map();
  let reconcilePromise = null;
  let pendingMemo;
  let recoveryTimer;
  let waitingForFetch = false;
  function persist() { atomic(publishPath, pub); }
  async function servedContains(sha, servedCommit) {
    if (!sha || !servedCommit || servedCommit === 'building' || servedCommit === 'local') return false;
    if (servedCommit === sha) return true;
    const cacheKey = `${servedCommit}::${sha}`;
    if (ancestorCache.has(cacheKey)) return ancestorCache.get(cacheKey);
    const state = await checkAncestor(draftDir || appDir, sha, servedCommit);
    if (state === null) return false;
    ancestorCache.set(cacheKey, state);
    return state;
  }
  async function reconcilePublished(servedCommit = getMeta().commit) {
    if (!reconcileEdits || !servedCommit || servedCommit === 'building' || servedCommit === 'local') return [];
    const run = async () => {
      let edits;
      try { edits = readEdits(); } catch { return []; }
      const dropped = [];
      for (const [key, published] of Object.entries(pub.published || {})) {
        const existing = edits[key];
        if (!existing || existing.deleted || existing.updatedAt !== published?.updatedAt) continue;
        if (await servedContains(published.sha, servedCommit)) {
          dropped.push({ key, updatedAt: existing.updatedAt });
        }
      }
      return dropped.length ? reconcileEdits(dropped, servedCommit) : [];
    };
    const next = (reconcilePromise || Promise.resolve()).then(run, run);
    reconcilePromise = next.catch(() => []);
    return next;
  }
  async function deployingSources(servedCommit = getMeta().commit) {
    let edits;
    try { edits = readEdits(); } catch { return {}; }
    const out = {};
    for (const [key, published] of Object.entries(pub.published || {})) {
      const existing = edits[key];
      if (!existing || existing.deleted || !published?.sources?.length) continue;
      if (existing.updatedAt <= published.updatedAt) continue;
      if (!(await servedContains(published.sha, servedCommit))) {
        out[key] = published.sources;
      }
    }
    return out;
  }
  function normalizeEdits(body) {
    const edits = [...(Array.isArray(body?.edits) ? body.edits : [])];
    for (const deletion of body?.deletes || []) {
      const key = typeof deletion === 'string' ? deletion : deletion.key;
      const existing = readEdits()[key];
      if (existing) edits.push({ ...existing, deleted: true, value: existing.original, updatedAt: deletion.updatedAt || Date.now(), reason: deletion.reason });
    }
    return { ...body, deletes: [], edits: edits.map(record => {
      const e = { ...record, page: editorPageName(record.page) };
      delete e.restoration;
      if (!e.deleted) delete e.reason;
      const published = pub.published[`${e.page}::${e.id}`];
      if (published?.value === '' && published.restoration && e.reason !== 'dismissed') e.restoration = published.restoration;
      if (published && e.updatedAt > published.updatedAt && e.original !== published.value && published.sources?.includes(e.original)) {
        if (e.deleted && e.reason !== 'applied-upstream' && e.reason !== 'dismissed') return { ...e, original: published.value, value: e.original, deleted: undefined };
        if (!e.deleted) {
          if (e.value === published.value) return { ...e, original: published.value, value: published.value, deleted: true, reason: 'applied-upstream' };
          return { ...e, original: published.value };
        }
      }
      return e;
    }) };
  }
  function awaitFetch(e) {
    waitingForFetch = true;
    state('publishing', { message: 'I’m checking whether your changes were published. Your saved work has been kept safe.', detail: e.message });
    wake.add('publish-failed', [], pub.state.message, e.message);
    clearTimeout(recoveryTimer);
    recoveryTimer = setTimeout(() => { waitingForFetch = false; void recover(); }, 30000); recoveryTimer.unref();
  }
  function state(phase, fields = {}) { pub.state = { ...pub.state, phase, ...fields }; persist(); }
  function ensureComments() {
    if (!comments) { try { comments = loadComments(commentsPath); commentsError = ''; } catch (e) { fail(`comments.json unreadable or invalid: ${e.message}`, 503); } }
  }
  function saveComment(c, action) {
    const next = { version: 1, rev: comments.rev + 1, comments: { ...comments.comments, [c.id]: c } };
    fs.appendFileSync(historyPath, JSON.stringify({ at: Date.now(), action, rev: next.rev, comment: c }) + '\n');
    atomic(commentsPath, next);
    comments = next;
  }
  function withTrustedRestoration(key, edit) {
    const published = pub.published[key];
    const clean = { ...edit };
    delete clean.restoration;
    if (published?.value === '' && published.restoration) clean.restoration = published.restoration;
    return clean;
  }
  function readEdits() { return getEdits(); }
  async function pending({ cache = false } = {}) {
    const edits = readEdits(), root = draftDir || appDir;
    const head = draftDir && draftBranch ? await git(draftDir, 'rev-parse', 'HEAD') : getMeta().commit;
    const design = draftDir && draftBranch ? await designList(draftDir) : [];
    const snapshot = sourceCache.snapshot(root);
    const signature = crypto.createHash('sha256').update(JSON.stringify([head, snapshot.fingerprint, edits, pub.published, design])).digest('hex');
    if (cache && pendingMemo?.signature === signature) return pendingMemo.value;
    const titles = pageTitles(root, sourceCache, snapshot);
    const entries = Object.entries(edits).filter(([k, e]) => !e.deleted && e.value !== e.original && pub.published[k]?.updatedAt !== e.updatedAt);
    const text = entries.map(([key, rawEdit]) => {
      const e = withTrustedRestoration(key, rawEdit);
      const checkKey = JSON.stringify([snapshot.fingerprint, { ...e, updatedAt: undefined }]);
      let checked = editChecks.get(key);
      if (checked?.key !== checkKey) {
        checked = { key: checkKey, result: applyEdits({ edits: { [key]: e }, rootDir: root, check: true, sourceCache, snapshot }) };
        editChecks.set(key, checked);
      }
      const result = checked.result;
      if (result.alreadyApplied.length) return null;
      const issue = result.unsure[0];
      const publishable = result.applied.length + result.alreadyApplied.length === 1;
      const pageTitle = titles[e.page] || (e.page === '/' || e.page === '/portfolio' ? 'Home' : e.page.split('/').filter(Boolean).at(-1)?.replace(/[-_]/g, ' ') || e.page);
      let label = recordLabel(e);
      if (e.slug && !e.label) {
        try {
          const file = path.join(root, 'content', e.slug, 'content.tsx');
          const source = snapshot.contents.get(file) ?? fs.readFileSync(file, 'utf8');
          const at = source.indexOf(e.original);
          const headings = source.slice(0, at < 0 ? 0 : at).match(/^#{1,6}\s+.+$/gm);
          if (headings?.length) label = headings.at(-1).replace(/^#+\s+/, '').slice(0, 120);
        } catch { /* Use text kind when no heading exists. */ }
      }
      return { key, updatedAt: e.updatedAt, page: e.page, pageTitle, label, before: e.original, after: e.value, publishable, ...(publishable ? {} : { reason: ownerReason(issue?.reason) }), position: e.start ?? result.applied[0]?.position ?? 0 };
    }).filter(Boolean).sort((a, b) => a.page.localeCompare(b.page) || a.position - b.position || a.key.localeCompare(b.key)).map(e => { delete e.position; return e; });
    const value = { text, design, head }; pendingMemo = { signature, value }; return value;
  }
  async function failed(e) {
    const fields = ownerError(e, { pushed: pub.state.pushed, publish: true });
    state('failed', { ...fields, finishedAt: Date.now() });
    wake.add('publish-failed', [], fields.message, fields.detail);
  }
  async function deploy() {
    const sha = pub.state.sha;
    void requestUpdate();
    if (!env.EDIT_DEPLOY_STATUS_CMD && !env.EDIT_DEPLOY_STATUS_URL) throw new Error('Deployment status is not configured');
    const deadline = (pub.deployStartedAt || Date.now()) + 600000;
    while (Date.now() < deadline) {
      try {
        let result;
        if (env.EDIT_DEPLOY_STATUS_CMD) result = await executable(env.EDIT_DEPLOY_STATUS_CMD, { sha }, { timeout: Math.max(1, Math.min(10000, deadline - Date.now())) });
        else {
          const response = await fetch(env.EDIT_DEPLOY_STATUS_URL.replaceAll('{sha}', sha), { signal: AbortSignal.timeout(Math.max(1, Math.min(10000, deadline - Date.now()))) });
          if (response.ok) result = (await response.json()).state;
        }
        if (result === 'success') { state('live', { message: 'Your changes are live.', detail: undefined, finishedAt: Date.now() }); return; }
        if (['failure', 'error', 'failed'].includes(result)) throw Object.assign(new Error('The public deployment failed'), { terminal: true });
      } catch (e) { if (e.terminal) throw e; }
      await new Promise(r => setTimeout(r, Math.max(0, Math.min(deployPollMs, deadline - Date.now()))));
    }
    throw new Error('The public deployment did not finish within 10 minutes');
  }
  function markPublished() {
    for (const [key, edit] of Object.entries(pub.selected || {})) {
      pub.published[key] = { updatedAt: edit.updatedAt, sha: pub.state.sha, sources: [...new Set([...(pub.published[key]?.sources || []), edit.original])], value: edit.value, restoration: pub.restorations?.[key] };
      const current = readEdits()[key];
      if (current && current.updatedAt > edit.updatedAt && current.original === edit.original) {
        if (current.deleted && (current.reason === 'applied-upstream' || current.reason === 'dismissed')) continue;
        setEdits({ edits: [current.deleted
          ? { ...current, original: edit.value, value: current.original, deleted: undefined }
          : { ...current, original: edit.value }] });
      }
    }
    pub.deployStartedAt ||= Date.now(); state('deploying', { pushed: true, message: 'Your changes are saved. The new version is getting ready.' });
  }
  async function restoreChanges() {
    // Refuse recovery if an agent touched any transaction file after the crash.
    const changes = pub.changes || [];
    for (const c of changes) {
      const current = fs.readFileSync(path.join(draftDir, c.file), 'utf8');
      if (current !== c.before && current !== c.after) throw new Error('The draft was edited after the interrupted publish; it was left untouched');
    }
    for (const c of changes) fs.writeFileSync(path.join(draftDir, c.file), c.before);
    if (changes.length) await git(draftDir, 'restore', '--staged', '--source=' + pub.beforeSha, '--', ...changes.map(c => c.file));
  }
  async function rollback() {
    const head = await git(draftDir, 'rev-parse', 'HEAD');
    if (!pub.textCommit || head !== pub.textCommit) {
      if (pub.textCommit && await ancestor(draftDir, pub.textCommit, head)) return;
      for (const c of pub.changes || []) {
        const currentSource = (await exec('git', ['show', `${head}:${c.file}`], { cwd: draftDir })).stdout;
        if (currentSource !== c.before) throw new Error('changed');
      }
      await restoreChanges(); return;
    }
    await cleanDraft(draftDir, draftBranch);
    await git(draftDir, 'update-ref', `refs/heads/${draftBranch}`, pub.beforeSha, pub.textCommit);
    if (pub.changes?.length) await git(draftDir, 'restore', '--source=' + pub.beforeSha, '--staged', '--worktree', '--', ...pub.changes.map(c => c.file));
  }
  async function pipeline(selection) {
    let mutated = false;
    try {
      const target = await syncDraft({ dir: draftDir, branch: draftBranch, wake, journalPath: path.join(dataDir, 'draft-merge.json'), expectedHead: selection.head });
      const designs = await designList(draftDir);
      if (JSON.stringify(designs.map(d => d.sha)) !== JSON.stringify(selection.design)) fail('changed', 409);
      // Freeze exactly the records accepted by the request, including their original timestamps.
      for (const [key, edit] of Object.entries(pub.selected)) {
        const live = readEdits()[key]; if (!live || live.deleted || live.updatedAt !== edit.updatedAt) fail('changed', 409);
      }
      if (await git(draftDir, 'rev-parse', 'HEAD') !== target) fail('changed', 409);
      pub.beforeSha = target; persist();
      const trustedSelected = Object.fromEntries(
        Object.entries(pub.selected).map(([key, edit]) => [key, withTrustedRestoration(key, edit)]),
      );
      const file = path.join(dataDir, 'publish-edits.json'); atomic(file, { version: 1, edits: trustedSelected });
      const preview = applyEdits({ editsPath: file, rootDir: draftDir, keys: Object.keys(pub.selected), check: true });
      pub.changes = preview.changes;
      pub.restorations = Object.fromEntries(preview.applied.filter(item => item.restoration).map(item => [`${item.edit.page}::${item.edit.id}`, item.restoration])); persist();
      mutated = true;
      const result = applyEdits({ editsPath: file, rootDir: draftDir, keys: Object.keys(pub.selected) });
      const applied = new Set([...result.applied, ...result.alreadyApplied].map(x => `${x.edit.page}::${x.edit.id}`));
      for (const [key, edit] of Object.entries(pub.selected)) if (!applied.has(key)) throw Object.assign(new Error(`Could not apply ${edit.page}: ${edit.original}. ${result.unsure.find(x => x.edit.id === edit.id)?.reason || 'The source changed.'}`), { ownerMessage: `The change to “${edit.original.slice(0, 100)}” could not be published. Leave a comment and Claude can help.` });
      if (typecheck) await typecheck(draftDir);
      else await exec(process.execPath, [path.join(draftDir, 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '--incremental', 'false'], { cwd: draftDir, timeout: 120000 });
      const changedFiles = (await git(draftDir, 'diff', '--name-only', '-z', pub.beforeSha)).split('\0').filter(Boolean);
      const untracked = await git(draftDir, 'ls-files', '--others', '--exclude-standard');
      if (untracked || changedFiles.some(file => !pub.changes.some(c => c.file === file)) || pub.changes.some(c => fs.readFileSync(path.join(draftDir, c.file), 'utf8') !== c.after)) throw new Error('The draft changed during publishing; save those changes and review again');
      const pages = [...new Set(Object.values(pub.selected).map(e => e.page))].sort();
      pub.commitMessage = `Update portfolio text\n\n${pages.join(', ')}${env.EDIT_COMMIT_TRAILERS ? '\n\n' + env.EDIT_COMMIT_TRAILERS : ''}`;
      persist();
      const sha = await commitSelected({ dir: draftDir, branch: draftBranch, beforeSha: pub.beforeSha, changes: pub.changes, message: pub.commitMessage, indexPath: pub.indexPath, onCommit: candidate => { pub.textCommit = candidate === pub.beforeSha ? undefined : candidate; persist(); } });
      state('publishing', { sha });
      await managedExecutable(env.EDIT_PUBLISH_CMD, { sha, branch: draftBranch, dir: draftDir }, {
        cwd: draftDir, timeout: publishTimeoutMs, resultPath: path.join(dataDir, `publish-result-${crypto.randomUUID()}.json`),
        onIdentity: identity => { pub.command = identity; persist(); },
      });
      await git(draftDir, 'fetch', 'origin', 'main');
      if (!(await ancestor(draftDir, sha, 'origin/main'))) throw new Error('The publish command succeeded but main does not contain the selected commit');
      markPublished(); await deploy();
    } catch (e) {
      // Never roll back a commit that reached main, even if the command or connection failed.
      let pushed = false, confirmed = true;
      if (pub.state.sha) {
        try { await git(draftDir, 'fetch', 'origin', 'main'); pushed = await ancestor(draftDir, pub.state.sha, 'origin/main'); } catch (fetchError) { confirmed = false; awaitFetch(fetchError); }
      }
      if (!confirmed) return;
      if (pushed) { markPublished(); await failed(e); }
      else {
        if (mutated) {
          try {
            await rollback();
          } catch (restoreError) { e = new Error(`${e.message}. Restore: ${restoreError.message}`); }
        }
        await failed(e);
      }
    } finally { busy = waitingForFetch; }
  }
  async function recover() {
    if (!busy) return;
    let fetched = false;
    try {
      if (!draftDir || !draftBranch) throw new Error('Cannot resume publishing without the draft configuration');
      if (pub.command) await waitForManaged(pub.command);
      await git(draftDir, 'fetch', 'origin', 'main'); fetched = true;
      // Crash between commit and writing its SHA: identify only our exact recorded commit.
      if (!pub.textCommit && pub.beforeSha && pub.commitMessage) {
        const head = await git(draftDir, 'rev-parse', 'HEAD');
        if (await git(draftDir, 'rev-parse', 'HEAD^') === pub.beforeSha && await git(draftDir, 'log', '-1', '--format=%B') === pub.commitMessage.trim()) { pub.textCommit = head; pub.state.sha ||= head; persist(); }
      }
      if (pub.state.sha && await ancestor(draftDir, pub.state.sha, 'origin/main')) { markPublished(); await deploy(); }
      else {
        if (pub.beforeSha) {
          if (pub.textCommit) await rollback();
          else if (await git(draftDir, 'rev-parse', 'HEAD') === pub.beforeSha) {
            // Only restore files changed by applyEdits, recorded before applying.
            await restoreChanges();
          }
        }
        throw new Error('Publishing was interrupted before the push; edits remain pending');
      }
    } catch (e) { if (!fetched && draftDir && draftBranch) awaitFetch(e); else await failed(e); } finally { busy = waitingForFetch; }
  }
  // Start recovery only after the caller has installed the update callback.
  const recovery = new Promise(r => setTimeout(r, 0)).then(async () => { if (draftDir && draftBranch) { try { await recoverMerge({ dir: draftDir, branch: draftBranch, wake, journalPath: path.join(dataDir, 'draft-merge.json') }); } catch { /* Only the recorded merge may be recovered. Normal update paths keep refusing other merges. */ } } if (needsRecovery) await recover(); await reconcilePublished(); });
  async function route(req, url, body) {
    const p = url.pathname, method = req.method;
    if (p === '/__edit/state' && method === 'GET') {
      await reconcilePublished();
      const edits = readEdits(), list = await pending({ cache: true });
      return { commit: getMeta().commit, updating: getMeta().updating, editsRev: Number.parseInt(crypto.createHash('sha256').update(JSON.stringify(edits)).digest('hex').slice(0, 12), 16), commentsRev: comments?.rev || 0, pendingCount: list.text.length + list.design.length, openComments: Object.values(comments?.comments || {}).filter(c => c.status !== 'resolved').length, publish: pub.state, updateError: getMeta().updateError || null, updateDetail: getMeta().updateDetail || undefined };
    }
    if (p === '/__edit/pending' && method === 'GET') { await reconcilePublished(); return pending(); }
    if (p === '/__edit/update' && method === 'POST') { if (busy && pub.state.phase !== 'deploying') fail('Publishing is running; wait before checking for an update', 409); void requestUpdate(); return { ok: true }; }
    if (p === '/__edit/discard' && method === 'POST') {
      const e = readEdits()[body.key];
      if (!e || e.deleted || e.updatedAt !== body.updatedAt) fail('changed', 409);
      setEdits({ edits: [{ ...e, value: e.original, deleted: true, updatedAt: Math.max(Date.now(), e.updatedAt + 1) }] });
      return { ok: true };
    }
    if (p === '/__edit/publish' && method === 'POST') {
      if (!draftDir || !draftBranch || !env.EDIT_PUBLISH_CMD) fail('Publishing is not configured on this editor', 501);
      if (busy || getMeta().updating) fail('Another publish or update is running', 409);
      if (!Array.isArray(body.text) || !Array.isArray(body.design) || body.text.length > 10000 || body.design.some(x => typeof x !== 'string')) fail('Invalid publish selection');
      busy = true;
      try {
        const current = await pending(), edits = readEdits(), selected = {};
        if (current.head !== body.head || JSON.stringify(current.design.map(d => d.sha)) !== JSON.stringify(body.design)) fail('changed', 409);
        for (const item of body.text) {
          const found = current.text.find(e => e.key === item.key && e.updatedAt === item.updatedAt);
          if (!found || selected[item.key]) fail('changed', 409);
          selected[item.key] = structuredClone(edits[item.key]);
        }
        if (!body.text.length && !body.design.length) fail('There are no selected changes');
        pub = { state: { phase: 'checking', count: body.text.length + body.design.length, startedAt: Date.now() }, selected, selection: body, published: pub.published, indexPath: path.join(dataDir, `publish-${crypto.randomUUID()}.index`) }; persist();
        void pipeline(body); return { statusCode: 202, ok: true };
      } catch (e) { busy = false; throw e; }
    }
    if (!p.startsWith('/__edit/comments')) return null;
    ensureComments();
    if (p === '/__edit/comments/list' && method === 'POST') { const list = Object.values(comments.comments).filter(c => body.all || c.status !== 'resolved'); wake.ack(); return { rev: comments.rev, comments: list }; }
    if (p === '/__edit/comments' && method === 'GET') return { rev: comments.rev, comments: Object.values(comments.comments).filter(c => url.searchParams.get('all') === '1' || c.status !== 'resolved') };
    if (p === '/__edit/comments' && method === 'POST') {
      body.page = editorPageName(body.page);
      for (const anchor of body.anchors || []) if (anchor.block) anchor.block.page = editorPageName(anchor.block.page);
      validateComment(body);
      if (Object.hasOwn(comments.comments, body.id)) return { ok: true, comment: comments.comments[body.id] };
      if (body.status !== 'open' || body.messages.length !== 1 || body.messages[0].from !== 'owner') fail('A new comment must have one owner request');
      saveComment(body, 'create'); wake.add('comment', [body.id], 'New owner comments are ready'); return { ok: true, comment: body };
    }
    const match = /^\/__edit\/comments\/([^/]+)(?:\/(messages|status|agent|text))?$/.exec(p);
    if (!match) return null;
    const commentId = decodeURIComponent(match[1]);
    const c = structuredClone(Object.hasOwn(comments.comments, commentId) ? comments.comments[commentId] : null);
    if (!c) fail('Comment not found', 404);
    const action = match[2];
    if (method === 'GET' && !action) return { comment: c };
    if (method === 'DELETE' && !action) {
      if (c.status !== 'open' || c.messages.some(m => m.from === 'agent')) fail('This comment has already been picked up', 409);
      c.status = 'resolved'; saveComment(c, 'delete'); return { ok: true, comment: c };
    }
    if (method !== 'POST') return null;
    if (action === 'text') {
      if (!Number.isInteger(body.anchor) || !c.anchors[body.anchor]?.block) fail('This anchor has no editable block');
      str(body.value, 100000, 'block text', true);
      const block = c.anchors[body.anchor].block, key = `${block.page}::${block.id}`, live = readEdits()[key];
      const published = pub.published[key];
      const sourceBlock = published && published.sources?.includes(block.value) ? { ...block, value: published.value } : block;
      const source = live && !live.deleted ? null : await blockSource(draftDir || appDir, sourceBlock, c.commit);
      const current = live && !live.deleted ? live : { ...block, original: source, value: source };
      const changed = current.value !== block.value;
      if (changed && !body.force) fail(`The block changed since this comment. Current text: ${current.value}`, 409);
      setEdits({ edits: [{ ...current, value: body.value, updatedAt: Math.max(Date.now(), (live?.updatedAt || 0) + 1), commit: getMeta().commit }] });
      return { ok: true, previous: current.value };
    }
    if (action === 'messages') {
      str(body.id, 200, 'message id'); str(body.text, 5000, 'message');
      if (c.messages.some(m => m.id === body.id)) return { ok: true, comment: c };
      c.messages.push({ id: body.id, from: 'owner', text: body.text, at: Date.now() }); c.status = 'open';
    } else if (action === 'status') {
      if (!['done', 'resolved'].includes(body.status)) fail('Invalid status'); c.status = body.status;
    } else if (action === 'agent') {
      if (!['working', 'done', 'question'].includes(body.status)) fail('Invalid agent status');
      if (body.text !== undefined) { str(body.text, 5000, 'message'); c.messages.push({ id: crypto.randomUUID(), from: 'agent', text: body.text, at: Date.now() }); }
      c.status = body.status;
    } else return null;
    c.updatedAt = Math.max(Date.now(), c.updatedAt + 1); validateComment(c); saveComment(c, action);
    if (action === 'messages') wake.add('comment', [c.id], 'An owner replied to a comment');
    return { ok: true, comment: c };
  }
  return { route, pending, normalizeEdits, reconcilePublished, deployingSources, wake, recovery, busy: () => busy, publishPhase: () => pub.state.phase, health: () => ({ commentsOk: Boolean(comments), commentsError: commentsError || null, wakeError: wake.s.error || null }), close: () => { clearTimeout(recoveryTimer); wake.close(); } };
}
