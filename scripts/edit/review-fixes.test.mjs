import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { api, repo, edit, comment, temporary, until, pause } from './test-helpers.mjs';
import { atomic, git } from './workflow.mjs';
import { syncDraft, recoverMerge, designList, commitSelected } from './draft.mjs';
import { ensureDependencies, executable, managedExecutable, processStart, groupAlive, waitForManaged } from './runtime.mjs';
import { ownerError, ownerReason } from './owner-messages.mjs';
function script(root, name, code) { const file = path.join(root, name); fs.writeFileSync(file, `#!${process.execPath}\n${code}\n`, { mode: 0o700 }); return file; }
async function selection(a) { const p = (await a.call('pending')).body; return { head: p.head, text: p.text.map(({ key, updatedAt }) => ({ key, updatedAt })), design: p.design.map(d => d.sha) }; }
async function finished(a) { await until(async () => ['live', 'failed'].includes((await a.call('state')).body.publish.phase)); return (await a.call('state')).body.publish; }
async function fixture(fn, { typecheck = async () => {}, workflowOptions = {}, deployment = 'success' } = {}) {
  const root = temporary(), r = await repo(root);
  const status = script(root, 'status', `process.stdout.write(${JSON.stringify(deployment)});`);
  const a = await api({ root, appDir: r.draft, typecheck: dir => typecheck(dir, r), env: { ...r.env, EDIT_DEPLOY_STATUS_CMD: status }, workflowOptions });
  try { await fn(a, r, root); } finally { await a.close(); fs.rmSync(root, { recursive: true, force: true }); }
}

test('confirmed review fixes', { concurrency: 4 }, async t => {
  await Promise.all([
    t.test('an unreviewed empty commit cannot enter the published parent or target', async () => {
      let other;
      await fixture(async (a, r) => {
        const base = await git(r.draft, 'rev-parse', 'HEAD'); await a.call('edits', { edits: [edit()] });
        const request = await selection(a); assert.equal((await a.call('publish', request)).status, 202);
        const result = await finished(a); assert.equal(result.phase, 'failed'); assert.match(result.message, /Review them again/);
        assert.equal(await git(r.draft, 'rev-parse', 'HEAD'), other); assert.equal(await git(r.draft, 'rev-parse', 'origin/main'), base);
        assert.equal(await git(r.draft, 'status', '--porcelain'), ''); assert.equal((await a.call('pending')).body.text.length, 1);
        // An adversarial move after commit-tree but before update-ref must fail its CAS too.
        const file = 'components/title.tsx', before = fs.readFileSync(path.join(r.draft, file), 'utf8'), after = before.replace('Original text', 'Only selected text');
        fs.writeFileSync(path.join(r.draft, file), after);
        const candidateParent = other;
        let candidate;
        await assert.rejects(commitSelected({ dir: r.draft, branch: 'editor/draft', beforeSha: candidateParent, changes: [{ file, before, after }], message: 'Selected', indexPath: path.join(a.dataDir, 'race.index'), onCommit: sha => {
          candidate = sha;
          execFileSync('git', ['commit', '--allow-empty', '-m', 'Late unreviewed commit'], { cwd: r.draft, stdio: 'pipe' });
        } }), /changed/);
        assert.equal(await git(r.draft, 'rev-parse', candidate + '^'), candidateParent);
        assert.equal(await git(r.draft, 'log', '-1', '--format=%s'), 'Late unreviewed commit');
        assert.equal(await git(r.draft, 'rev-parse', 'origin/main'), base);
      }, { typecheck: async (dir) => { await git(dir, 'commit', '--allow-empty', '-m', 'Unreviewed'); other = await git(dir, 'rev-parse', 'HEAD'); } });
    }),
    t.test('recovery waits for the surviving publish process, checks identity, and kills timed-out groups', async () => {
      const root = temporary(), r = await repo(root), data = path.join(root, 'data'); fs.mkdirSync(data);
      let a, driver;
      try {
        const before = await git(r.draft, 'rev-parse', 'HEAD');
        fs.writeFileSync(path.join(r.draft, 'components/title.tsx'), 'export const title = "Updated text";\n'); await git(r.draft, 'add', '.'); await git(r.draft, 'commit', '-m', 'Selected text');
        const sha = await git(r.draft, 'rev-parse', 'HEAD'), gate = path.join(root, 'release');
        const command = script(root, 'delayed-publish', `let s='';process.stdin.on('data',b=>s+=b);process.stdin.on('end',()=>{const p=JSON.parse(s);const timer=setInterval(()=>{if(require('node:fs').existsSync(${JSON.stringify(gate)})){clearInterval(timer);require('node:child_process').execFileSync('git',['push','origin',p.sha+':main'],{cwd:p.dir});}},30);});`);
        const publishFile = path.join(data, 'publish.json');
        atomic(path.join(data, 'edits.json'), { version: 1, edits: { '/::title': edit() } });
        atomic(publishFile, { state: { phase: 'publishing', sha }, beforeSha: before, textCommit: sha, published: {}, selected: { '/::title': edit() } });
        const runtime = new URL('./runtime.mjs', import.meta.url).href;
        const driverFile = path.join(root, 'driver.mjs');
        fs.writeFileSync(driverFile, `import fs from 'node:fs';import {managedExecutable} from ${JSON.stringify(runtime)};const file=${JSON.stringify(publishFile)};await managedExecutable(${JSON.stringify(command)},${JSON.stringify({ sha, branch: 'editor/draft', dir: r.draft })},{cwd:${JSON.stringify(r.draft)},timeout:15000,resultPath:${JSON.stringify(path.join(data, 'result.json'))},onIdentity:identity=>{const p=JSON.parse(fs.readFileSync(file));p.command=identity;fs.writeFileSync(file,JSON.stringify(p));}});`);
        driver = spawn(process.execPath, [driverFile], { stdio: 'ignore' });
        await until(() => JSON.parse(fs.readFileSync(publishFile)).command); const identity = JSON.parse(fs.readFileSync(publishFile)).command;
        await pause(100); driver.kill('SIGTERM'); await new Promise(resolve => driver.once('close', resolve)); driver = null;
        assert.equal(await groupAlive(identity), true);
        const status = script(root, 'status', "process.stdout.write('success');");
        a = await api({ root, appDir: r.draft, env: { ...r.env, EDIT_DEPLOY_STATUS_CMD: status } });
        await pause(100); assert.equal((await a.call('state')).body.publish.phase, 'publishing'); assert.equal(await git(r.draft, 'rev-parse', 'HEAD'), sha);
        fs.writeFileSync(gate, 'go'); await a.handler.workflow.recovery;
        assert.equal((await a.call('state')).body.publish.phase, 'live'); assert.equal((await a.call('state')).body.publish.pushed, true);
        await waitForManaged({ pid: process.pid, startTime: 'a different process', deadline: Date.now() + 600000 });
        const descendant = path.join(root, 'descendant.json');
        const hang = script(root, 'hang', `const c=require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});require('node:fs').writeFileSync(${JSON.stringify(descendant)},JSON.stringify({pid:c.pid}));setInterval(()=>{},1000);`);
        let timedIdentity;
        await assert.rejects(managedExecutable(hang, {}, { cwd: root, timeout: 2000, resultPath: path.join(data, 'timeout-result.json'), onIdentity: identity => { timedIdentity = identity; } }), /timed out/);
        assert.equal(await groupAlive(timedIdentity), false);
        const pid = JSON.parse(fs.readFileSync(descendant)).pid;
        // A dead or reaped descendant has no live group work left.
        const start = await processStart(pid); if (start) await until(async () => !(await groupAlive({ pid, startTime: start })));
      } finally { if (driver) driver.kill('SIGKILL'); if (a) await a.close(); fs.rmSync(root, { recursive: true, force: true }); }
    }),
    t.test('owner undo before and after publish remains B to A; reconciliation stays deleted', async () => {
      let release, entered = false;
      const gate = new Promise(resolve => { release = resolve; });
      await fixture(async (a) => {
        await a.call('edits', { edits: [edit()] }); const request = await selection(a); await a.call('publish', request); await until(() => entered);
        await a.call('edits', { edits: [{ ...edit('title', 'Original text', 'Original text', 20), deleted: true }] }); release();
        assert.equal((await finished(a)).phase, 'live');
        let record = (await a.call('edits')).body.edits['/::title']; assert.equal(record.deleted, undefined); assert.equal(record.original, 'Updated text'); assert.equal(record.value, 'Original text');
        await a.call('edits', { edits: [{ ...edit('title', 'Original text', 'Original text', 30), deleted: true }] });
        record = (await a.call('edits')).body.edits['/::title']; assert.equal(record.deleted, undefined); assert.equal((await a.call('pending')).body.text[0].before, 'Updated text');
        await a.call('edits', { edits: [{ ...edit('title', 'Original text', 'Original text', 40), deleted: true, reason: 'applied-upstream' }] });
        assert.equal((await a.call('edits')).body.edits['/::title'].deleted, true); assert.equal((await a.call('pending')).body.text.length, 0);
      }, { typecheck: async () => { entered = true; await gate; } });
    }),
    t.test('only a successful install records the draft lockfile hash', async () => {
      const root = temporary(), cwd = path.join(root, 'checkout'), dataDir = path.join(root, 'data'); fs.mkdirSync(cwd); fs.mkdirSync(path.join(cwd, 'node_modules'));
      try {
        const lock = path.join(cwd, 'package-lock.json'); fs.writeFileSync(lock, 'one'); let installs = 0;
        const options = { cwd, dataDir, install: async () => { installs++; } };
        assert.equal(await ensureDependencies(options), true); assert.equal(await ensureDependencies(options), false);
        fs.writeFileSync(lock, 'two'); await assert.rejects(ensureDependencies({ ...options, install: async () => { throw new Error('Install failed'); } }), /failed/);
        assert.equal(await ensureDependencies(options), true); assert.equal(installs, 2); assert.equal(await ensureDependencies(options), false);
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
    }),
    t.test('only the recorded interrupted merge is recovered; foreign merges wake once', async () => {
      const root = temporary(), r = await repo(root), journalPath = path.join(root, 'merge.json'), events = [], wake = { add: (...event) => events.push(event) };
      try {
        fs.writeFileSync(path.join(r.draft, 'design.txt'), 'Design'); await git(r.draft, 'add', '.'); await git(r.draft, 'commit', '-m', 'Design');
        fs.writeFileSync(path.join(r.main, 'main.txt'), 'Main'); await git(r.main, 'add', '.'); await git(r.main, 'commit', '-m', 'Main'); await git(r.main, 'push'); await git(r.draft, 'fetch', 'origin', 'main');
        const before = await git(r.draft, 'rev-parse', 'HEAD'), target = await git(r.draft, 'rev-parse', 'origin/main');
        atomic(journalPath, { completed: [], running: { before, target, branch: 'editor/draft' } }); await git(r.draft, 'merge', '--no-commit', target);
        await recoverMerge({ dir: r.draft, branch: 'editor/draft', journalPath, wake }); assert.equal(await git(r.draft, 'status', '--porcelain'), ''); assert.equal(await git(r.draft, 'rev-parse', 'HEAD'), before);
        await git(r.draft, 'merge', '--no-commit', target);
        await assert.rejects(recoverMerge({ dir: r.draft, branch: 'editor/draft', journalPath, wake })); await assert.rejects(recoverMerge({ dir: r.draft, branch: 'editor/draft', journalPath, wake })); assert.equal(events.length, 1);
        assert.equal(await git(r.draft, 'rev-parse', 'MERGE_HEAD'), target); await git(r.draft, 'merge', '--abort');
        const head = await syncDraft({ dir: r.draft, branch: 'editor/draft', journalPath, wake }); assert.notEqual(head, before);
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
    }),
    t.test('60 edits share source parsing and a single autosave only parses its changed result', async () => {
      const root = temporary(), counts = new Map(); fs.mkdirSync(path.join(root, 'components'));
      const file = path.join(root, 'components', 'many.tsx'), source = Array.from({ length: 60 }, (_, i) => `export const t${i}="Sentence number ${i}";`).join('\n'); fs.writeFileSync(file, source);
      const a = await api({ root, workflowOptions: { onParse: (_file, text) => counts.set(text, (counts.get(text) || 0) + 1) } });
      try {
        const records = Array.from({ length: 60 }, (_, i) => edit(`t${i}`, `Changed number ${i}`, `Sentence number ${i}`, i + 1)); await a.call('edits', { edits: records });
        assert.equal((await a.call('state')).body.pendingCount, 60); assert.equal(counts.get(source), 1); assert.equal([...counts.values()].every(n => n === 1), true);
        const total = counts.size; await a.call('edits', { edits: [{ ...records[25], value: 'Only this changed again', updatedAt: 100 }] }); await a.call('state'); assert.equal(counts.size, total + 1); assert.equal(counts.get(source), 1);
        fs.appendFileSync(file, '\nexport const added = "Another sentence";'); await a.call('pending'); assert.equal(counts.has(fs.readFileSync(file, 'utf8')), true);
      } finally { await a.close(); fs.rmSync(root, { recursive: true, force: true }); }
    }),
    t.test('design omits merges, requires the reviewed head, and permits its own main merge', async () => {
      await fixture(async (a, r) => {
        fs.writeFileSync(path.join(r.draft, 'design.txt'), 'Design'); await git(r.draft, 'add', '.'); await git(r.draft, 'commit', '-m', 'Design');
        const request = await selection(a); assert.equal(request.design.length, 1);
        assert.equal((await a.call('publish', { ...request, head: undefined })).status, 409);
        assert.equal((await a.call('publish', { ...request, head: 'old' })).body.error, 'changed');
        fs.writeFileSync(path.join(r.main, 'main.txt'), 'Main'); await git(r.main, 'add', '.'); await git(r.main, 'commit', '-m', 'Main'); await git(r.main, 'push');
        assert.equal((await a.call('publish', request)).status, 202); assert.equal((await finished(a)).phase, 'live');
        assert.equal((await git(r.draft, 'show', '-s', '--format=%P', 'HEAD')).split(' ').length, 2); assert.deepEqual(await designList(r.draft), []);
      });
    }),
    t.test('unsafe text reasons use one short owner sentence', async () => {
      assert.equal(ownerReason('Matched 2 times (across components/title.tsx); refusing ambiguous edit'), "This sentence appears twice on the site, so I can't tell which one to change.");
      assert.equal(ownerReason('Found in components/title.tsx but syntactic context cannot be determined'), 'This text is put together by code. Leave a comment on it and Claude can change it.');
      await fixture(async a => { await a.call('edits', { edits: [edit('absent', 'New text', 'Missing old text')] }); const pending = (await a.call('pending')).body.text[0]; assert.equal(pending.publishable, false); assert.equal(pending.reason, ownerReason('No exact match')); assert.doesNotMatch(pending.reason, /\.tsx|AST|offset|git/); });
    }),
    t.test('deployment command wins over URL, gets only sha on stdin and bounded stdout', async () => {
      await fixture(async (a, r, root) => {
        const log = path.join(root, 'status-input.json');
        const status = script(root, 'checked-status', `let s='';process.stdin.on('data',b=>s+=b);process.stdin.on('end',()=>{require('node:fs').writeFileSync(${JSON.stringify(log)},JSON.stringify({argv:process.argv.slice(2),payload:JSON.parse(s)}));process.stdout.write('success');});`);
        await a.close();
        const b = await api({ root, appDir: r.draft, env: { ...r.env, EDIT_DEPLOY_STATUS_CMD: status, EDIT_DEPLOY_STATUS_URL: 'http://127.0.0.1:1/never' }, typecheck: async () => {} });
        try { await b.call('edits', { edits: [edit()] }); await b.call('publish', await selection(b)); assert.equal((await finished(b)).phase, 'live'); const input = JSON.parse(fs.readFileSync(log)); assert.deepEqual(input.argv, []); assert.deepEqual(Object.keys(input.payload), ['sha']); }
        finally { await b.close(); }
        const tooMuch = script(root, 'overflow', "process.stdout.write('x'.repeat(5000));"); await assert.rejects(executable(tooMuch, {}), /4 KB/);
      });
    }),
    t.test('pushed deployment failures are distinct from nothing being published', async () => {
      await fixture(async a => { await a.call('edits', { edits: [edit()] }); await a.call('publish', await selection(a)); const state = await finished(a); assert.equal(state.pushed, true); assert.match(state.message, /saved to the site's source/); assert.doesNotMatch(state.message, /Nothing.*published/); }, { deployment: 'failure' });
    }),
    t.test('owner-facing failures keep commands and filenames in detail only', async () => {
      const error = new Error('git fetch origin main failed in components/title.tsx');
      const fields = ownerError(error, { publish: true }); assert.doesNotMatch(fields.message, /git|\.tsx|origin/); assert.equal(fields.detail, error.message);
      await fixture(async (a, r) => { fs.writeFileSync(r.publish, `#!${process.execPath}\nprocess.stderr.write('git route failed in components/title.tsx');process.exit(1);\n`, { mode: 0o700 }); await a.call('edits', { edits: [edit()] }); await a.call('publish', await selection(a)); const result = await finished(a); assert.doesNotMatch(result.message, /git|\.tsx/); assert.match(result.detail, /git route/); assert.equal(a.handler.workflow.wake.s.events.at(-1).detail, result.detail); });
    }),
    t.test('OWNER stderr first line is used verbatim and other lines stay diagnostic', async () => {
      await fixture(async (a, r) => { fs.writeFileSync(r.publish, `#!${process.execPath}\nprocess.stderr.write('OWNER: There is unfinished work in this paragraph.\\nlock components/title.tsx held');process.exit(1);\n`, { mode: 0o700 }); await a.call('edits', { edits: [edit()] }); await a.call('publish', await selection(a)); const result = await finished(a); assert.equal(result.message, 'There is unfinished work in this paragraph.'); assert.match(result.detail, /lock components\/title\.tsx/); });
    }),
    t.test('the owner can resolve a working or question comment; delete still refuses', async () => {
      const root = temporary(), a = await api({ root });
      try { for (const status of ['working', 'question', 'done', 'open']) { const c = comment(status); await a.call('comments', c); await a.call(`comments/${status}/agent`, { status: status === 'open' ? 'working' : status }); assert.equal((await a.call(`comments/${status}`, {}, 'DELETE')).status, 409); assert.equal((await a.call(`comments/${status}/status`, { status: 'resolved' })).status, 200); } assert.equal((await a.call('comments')).body.comments.length, 0); }
      finally { await a.close(); fs.rmSync(root, { recursive: true, force: true }); }
    }),
  ]);
});
