import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { atomic, WakeQueue, loadComments, validateComment, git, syncDraft, designList } from './workflow.mjs';
import { exec, pause, until, temporary, comment, edit, api, repo, statusServer } from './test-helpers.mjs';

test('comments persistence, fail closed, CLI and every write origin', async () => {
  const root = temporary(); fs.mkdirSync(path.join(root, 'components')); fs.writeFileSync(path.join(root, 'components', 'title.tsx'), 'export const x = "Original text";');
  const a = await api({ root });
  try {
    for (const [route, body, method] of [['comments', comment()], ['comments/c1/messages', { id: 'm2', text: 'Reply' }], ['comments/c1/status', { status: 'resolved' }], ['comments/c1/agent', { status: 'working' }], ['comments/c1/text', { anchor: 0, value: 'Text' }], ['comments/list', {}], ['discard', {}], ['publish', {}], ['update', {}], ['comments/c1', {}, 'DELETE'], ['edits', {}], ['report', {}]]) {
      assert.equal((await a.call(route, body, method, 'https://bad.invalid')).status, 403, route);
      assert.equal((await a.call(route, body, method, '')).status, 403, route);
    }
    assert.equal((await a.call('comments', comment())).status, 200);
    assert.equal((await a.call('comments', comment())).status, 200);
    assert.equal(fs.readFileSync(path.join(a.dataDir, 'comments-history.jsonl'), 'utf8').trim().split('\n').length, 1);
    const cli = (...args) => exec(process.execPath, ['scripts/edit/comments.mjs', ...args], { env: { ...process.env, EDIT_URL: a.base } });
    assert.match((await cli('list')).stdout, /c1\s+\/\s+open.*Original text/);
    assert.equal(JSON.parse((await cli('show', 'c1', '--json')).stdout).comment.anchors[0].block.value, 'Original text');
    await cli('start', 'c1'); assert.equal((await a.call('comments/c1', {}, 'DELETE')).status, 409);
    const value = path.join(root, 'value.txt'); fs.writeFileSync(value, 'Agent text');
    await cli('text', 'c1', '--anchor', '0', '--value-file', value);
    assert.equal((await a.call('edits')).body.edits['/::title'].value, 'Agent text');
    await assert.rejects(cli('text', 'c1', '--anchor', '0', '--value-file', value), /changed since/);
    assert.match((await cli('text', 'c1', '--anchor', '0', '--value-file', value, '--force')).stdout, /Agent text/);
    const reply = path.join(root, 'reply.txt'); fs.writeFileSync(reply, 'Done'); await cli('reply', 'c1', '--done', '--text-file', reply);
    await cli('update');
    assert.equal((await a.call('comments/c1/status', { status: 'resolved' })).status, 200);
    assert.equal((await a.call('comments')).body.comments.length, 0);
    assert.equal(JSON.parse((await cli('list', '--all', '--json')).stdout).comments.length, 1);
    assert.equal(loadComments(path.join(a.dataDir, 'comments.json')).comments.c1.status, 'resolved');
    assert.throws(() => validateComment({ ...comment(), anchors: Array(201).fill(comment().anchors[0]) }), /200/);
    assert.throws(() => validateComment({ ...comment(), messages: [{ id: 'm', from: 'owner', text: 'x'.repeat(5001), at: 1 }] }), /message/);
    assert.equal((await a.call('publish', { text: [], design: [] })).status, 501);
  } finally { await a.close(); }
  fs.writeFileSync(path.join(root, 'data', 'comments.json'), '{broken');
  const b = await api({ root });
  try { assert.equal((await b.call('comments', comment())).status, 503); assert.equal(fs.readFileSync(path.join(b.dataDir, 'comments.json'), 'utf8'), '{broken'); } finally { await b.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('wake batches, blocks until listing, retries, and survives restart', async () => {
  const root = temporary(), file = path.join(root, 'wake.json'); let calls = [], failures = 1;
  const run = async (_command, data) => { calls.push(data); if (failures-- > 0) throw new Error('Wake unavailable'); };
  let q = new WakeQueue({ file, command: '/stub', batchMs: 10, retries: [20], staleMs: 60, run });
  try {
    q.add('comment', ['a'], 'A'); q.add('comment', ['b'], 'B');
    await until(() => q.s.error); assert.match(q.s.error, /unavailable/); q.close();
    q = new WakeQueue({ file, command: '/stub', batchMs: 10, retries: [20], staleMs: 60, run });
    await until(() => calls.length === 2); assert.deepEqual(calls[1].comments, ['a', 'b']);
    q.add('comment', ['c'], 'C'); await pause(80); assert.equal(calls.length, 2);
    q.close(); q = new WakeQueue({ file, command: '/stub', batchMs: 10, retries: [20], staleMs: 60, run });
    await until(() => calls.length === 3); await pause(80); assert.equal(calls.length, 3);
    q.ack(); q.add('comment', ['d'], 'D'); await until(() => calls.length === 4); assert.deepEqual(calls[3].comments, ['d']);
  } finally { q.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('draft serves its head, merges main, fast-forwards, refuses dirty and aborts conflicts', async () => {
  const root = temporary();
  try {
    const r = await repo(root); const base = await git(r.draft, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(r.draft, 'design.txt'), 'Draft'); await git(r.draft, 'add', '.'); await git(r.draft, 'commit', '-m', 'Design');
    const design = await syncDraft({ dir: r.draft, branch: 'editor/draft' }); assert.notEqual(design, base); assert.equal((await designList(r.draft)).length, 1);
    fs.writeFileSync(path.join(r.main, 'main.txt'), 'Main'); await git(r.main, 'add', '.'); await git(r.main, 'commit', '-m', 'Main changes'); await git(r.main, 'push');
    await syncDraft({ dir: r.draft, branch: 'editor/draft' }); assert.equal(fs.readFileSync(path.join(r.draft, 'main.txt'), 'utf8'), 'Main');
    fs.writeFileSync(path.join(r.draft, 'main.txt'), 'Dirty'); await assert.rejects(syncDraft({ dir: r.draft, branch: 'editor/draft' }), /Claude is still working on a change/); await git(r.draft, 'restore', 'main.txt');
    fs.writeFileSync(path.join(r.main, 'components', 'title.tsx'), 'export const title = "Main title";'); await git(r.main, 'add', '.'); await git(r.main, 'commit', '-m', 'Main title'); await git(r.main, 'push');
    fs.writeFileSync(path.join(r.draft, 'components', 'title.tsx'), 'export const title = "Draft title";'); await git(r.draft, 'add', '.'); await git(r.draft, 'commit', '-m', 'Draft title');
    const before = await git(r.draft, 'rev-parse', 'HEAD'), events = [];
    await assert.rejects(syncDraft({ dir: r.draft, branch: 'editor/draft', wake: { add: (...args) => events.push(args) } }), /need attention/);
    assert.equal(await git(r.draft, 'rev-parse', 'HEAD'), before); assert.equal(await git(r.draft, 'status', '--porcelain'), ''); assert.equal(events[0][0], 'draft-conflict');
    // A clean draft with no unique commits fast-forwards to main.
    await git(r.draft, 'reset', '--hard', base); await syncDraft({ dir: r.draft, branch: 'editor/draft' }); assert.equal(await git(r.draft, 'rev-parse', 'HEAD'), await git(r.main, 'rev-parse', 'HEAD'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('publish text, design, both and subset; exact revision; concurrent typing; failure recovery', async () => {
  const status = await statusServer();
  try {
    // Independent throwaway repositories execute concurrently; API ports stay isolated.
    await Promise.all(['text', 'design', 'both'].map(async (mode) => {
      const root = temporary(), r = await repo(root);
      const env = { ...r.env, EDIT_DEPLOY_STATUS_URL: status.url };
      let release, entered = false;
      const gate = new Promise(resolve => { release = resolve; });
      const a = await api({ root, appDir: r.draft, env, typecheck: async () => { entered = true; await gate; } });
      try {
        if (mode !== 'text') { fs.writeFileSync(path.join(r.draft, 'design.txt'), 'Design'); await git(r.draft, 'add', '.'); await git(r.draft, 'commit', '-m', 'Design'); }
        if (mode !== 'design') await a.call('edits', { edits: [edit(), edit('other', 'Other changed', 'Other text', 11)] });
        const pending = (await a.call('pending')).body;
        const selection = { head: pending.head, text: pending.text.filter(e => e.key === '/::title').map(({ key, updatedAt }) => ({ key, updatedAt })), design: pending.design.map(e => e.sha) };
        if (mode !== 'text') assert.equal((await a.call('publish', { ...selection, design: [] })).status, 409);
        if (mode !== 'design') assert.equal((await a.call('publish', { ...selection, text: [{ key: '/::title', updatedAt: 9 }] })).status, 409);
        assert.equal((await a.call('publish', selection)).status, 202);
        await until(() => entered);
        assert.equal((await a.call('publish', selection)).status, 409);
        if (mode !== 'design') await a.call('edits', { edits: [edit('title', 'Typed during publish', 'Original text', 20)] });
        release();
        await until(async () => ['live', 'failed'].includes((await a.call('state')).body.publish.phase));
        assert.equal((await a.call('state')).body.publish.phase, 'live', JSON.stringify((await a.call('state')).body));
        const head = await git(r.draft, 'rev-parse', 'HEAD');
        assert.equal(await git(r.main, 'ls-remote', 'origin', 'refs/heads/main'), `${head}\trefs/heads/main`);
        if (mode !== 'design') {
          const source = fs.readFileSync(path.join(r.draft, 'components', 'title.tsx'), 'utf8'); assert.match(source, /Updated text/); assert.match(source, /Other text/);
          const now = (await a.call('pending')).body.text; assert.equal(now.length, 2); assert.equal(now.find(e => e.key === '/::title').after, 'Typed during publish');
          await a.call('edits', { edits: [edit('title', 'Typed after publish', 'Original text', 30)] }); assert.equal((await a.call('pending')).body.text.find(e => e.key === '/::title').updatedAt, 30); assert.equal((await a.call('edits')).body.edits['/::title'].original, 'Updated text'); assert.equal((await a.call('pending')).body.text.find(e => e.key === '/::title').publishable, true);
        } else assert.equal((await git(r.draft, 'log', '-1', '--format=%s')), 'Design');
      } finally { release(); await a.close(); fs.rmSync(root, { recursive: true, force: true }); }
    }));
    const root = temporary(), r = await repo(root);
    fs.writeFileSync(r.publish, `#!${process.execPath}\nprocess.stderr.write('Publish route unavailable');process.exit(1);\n`, { mode: 0o700 });
    const a = await api({ root, appDir: r.draft, env: { ...r.env, EDIT_DEPLOY_STATUS_URL: status.url }, typecheck: async () => {} });
    try {
      await a.call('edits', { edits: [edit()] });
      const select = async () => a.call('publish', { head: (await a.call('pending')).body.head, text: [{ key: '/::title', updatedAt: 10 }], design: [] });
      const before = await git(r.draft, 'rev-parse', 'HEAD'); await select();
      await until(async () => (await a.call('state')).body.publish.phase === 'failed');
      assert.match((await a.call('state')).body.publish.detail, /route unavailable/); assert.equal(await git(r.draft, 'rev-parse', 'HEAD'), before); assert.equal((await a.call('pending')).body.text.length, 1);
      await a.call('edits', { edits: [edit('title', 'Missing changed', 'Cannot locate', 50)] });
      assert.equal((await a.call('pending')).body.text[0].publishable, false);
      assert.equal((await a.call('publish', { head: (await a.call('pending')).body.head, text: [{ key: '/::title', updatedAt: 50 }], design: [] })).status, 202);
      await until(async () => (await a.call('state')).body.publish.phase === 'failed');
      assert.match((await a.call('state')).body.publish.detail, /Cannot locate/); assert.equal(await git(r.draft, 'status', '--porcelain'), '');
    } finally { await a.close(); fs.rmSync(root, { recursive: true, force: true }); }
  } finally { await status.close(); }
});

test('restart after push resumes deployment and retains published overlay', async () => {
  const root = temporary(), r = await repo(root), data = path.join(root, 'data'); fs.mkdirSync(data);
  const status = await statusServer();
  let a;
  try {
    const e = edit(); atomic(path.join(data, 'edits.json'), { version: 1, edits: { '/::title': e } });
    fs.writeFileSync(path.join(r.draft, 'components', 'title.tsx'), 'export const title = "Updated text";\n'); await git(r.draft, 'add', '.'); await git(r.draft, 'commit', '-m', 'Update portfolio text');
    const sha = await git(r.draft, 'rev-parse', 'HEAD'); await git(r.draft, 'push', 'origin', `${sha}:main`);
    atomic(path.join(data, 'publish.json'), { state: { phase: 'publishing', sha }, selected: { '/::title': e }, published: {} });
    a = await api({ root, appDir: r.draft, env: { ...r.env, EDIT_DEPLOY_STATUS_URL: status.url } }); await a.handler.workflow.recovery;
    assert.equal((await a.call('state')).body.publish.phase, 'live'); assert.equal((await a.call('pending')).body.text.length, 0); assert.equal((await a.call('edits')).body.edits['/::title'].value, 'Updated text');
    await a.close(); a = await api({ root, appDir: r.draft, env: r.env }); assert.equal((await a.call('pending')).body.text.length, 0);
    await a.call('report', { dropped: [{ key: '/::title', updatedAt: 10 }] }); assert.equal((await a.call('edits')).body.edits['/::title'].deleted, true);
  } finally { if (a) await a.close(); await status.close(); fs.rmSync(root, { recursive: true, force: true }); }
});


test('real wake executable, owner replies, browser reads and atomic agent listing', async () => {
  const root = temporary(), log = path.join(root, 'calls.jsonl'), cmd = path.join(root, 'wake');
  fs.writeFileSync(cmd, `#!${process.execPath}\nlet s='';process.stdin.on('data',b=>s+=b);process.stdin.on('end',()=>require('node:fs').appendFileSync(${JSON.stringify(log)},JSON.stringify({argv:process.argv.slice(2),data:JSON.parse(s)})+'\\n'));\n`, { mode: 0o700 });
  const a = await api({ root, env: { EDIT_WAKE_CMD: cmd }, wakeOptions: { batchMs: 500 } });
  const calls = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(s => JSON.parse(s)) : [];
  try {
    await Promise.all([a.call('comments', comment('first')), a.call('comments', comment('second'))]);
    await until(() => calls().length === 1);
    assert.deepEqual(calls()[0].argv, []); assert.deepEqual(calls()[0].data.comments, ['first', 'second']);
    await a.call('comments/first/messages', { id: 'reply1', text: 'A private reply' });
    await a.call('comments'); await pause(80); assert.equal(calls().length, 1);
    assert.equal((await a.call('comments/list', {})).body.comments.length, 2);
    await a.call('comments/first/messages', { id: 'reply2', text: 'Another reply' });
    await until(() => calls().length === 2); assert.deepEqual(calls()[1].data.comments, ['first']);
    assert.equal(calls()[1].data.reason, 'comment'); assert.equal((await a.call('health')).body.wakeError, null);
    await a.call('comments/list', {});
    fs.writeFileSync(cmd, `#!${process.execPath}\nprocess.stderr.write('Wake broke');process.exit(1);\n`, { mode: 0o700 });
    await a.call('comments', comment('failure'));
    await until(async () => (await a.call('health')).body.wakeError);
    assert.match((await a.call('health')).body.wakeError, /Wake broke/);
  } finally { await a.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('CLI source conflict reads current text and force uses it as the new base', async () => {
  const root = temporary(), r = await repo(root);
  const a = await api({ root, appDir: r.draft });
  try {
    const c = comment(); c.commit = await git(r.draft, 'rev-parse', 'HEAD'); c.anchors[0].block.commit = c.commit;
    await a.call('comments', c);
    fs.writeFileSync(path.join(r.draft, 'components', 'title.tsx'), 'export const title = "Changed source";\nexport const other = "Other text";\n');
    await git(r.draft, 'add', '.'); await git(r.draft, 'commit', '-m', 'Changed source');
    const denied = await a.call('comments/c1/text', { anchor: 0, value: 'Replacement' }); assert.equal(denied.status, 409); assert.match(denied.body.error, /Current text: Changed source/);
    const forced = await a.call('comments/c1/text', { anchor: 0, value: 'Replacement', force: true }); assert.equal(forced.status, 200); assert.equal(forced.body.previous, 'Changed source');
    assert.equal((await a.call('edits')).body.edits['/::title'].original, 'Changed source'); assert.equal((await a.call('pending')).body.text[0].publishable, true);
  } finally { await a.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('restart before push restores only transaction files and leaves edits pending', async () => {
  const root = temporary(), r = await repo(root), data = path.join(root, 'data'); fs.mkdirSync(data);
  const file = 'components/title.tsx', before = fs.readFileSync(path.join(r.draft, file), 'utf8'), after = before.replace('Original text', 'Updated text');
  const base = await git(r.draft, 'rev-parse', 'HEAD');
  atomic(path.join(data, 'edits.json'), { version: 1, edits: { '/::title': edit() } });
  atomic(path.join(data, 'publish.json'), { state: { phase: 'checking' }, beforeSha: base, changes: [{ file, before, after }], selected: { '/::title': edit() }, published: {} });
  fs.writeFileSync(path.join(r.draft, file), after);
  let a = await api({ root, appDir: r.draft, env: r.env });
  try {
    await a.handler.workflow.recovery; assert.equal((await a.call('state')).body.publish.phase, 'failed'); assert.equal(fs.readFileSync(path.join(r.draft, file), 'utf8'), before); assert.equal((await a.call('pending')).body.text.length, 1);
    await a.close();
    atomic(path.join(data, 'publish.json'), { state: { phase: 'checking' }, beforeSha: base, changes: [{ file, before, after }], selected: { '/::title': edit() }, published: {} });
    fs.writeFileSync(path.join(r.draft, file), 'Independently edited after crash');
    a = await api({ root, appDir: r.draft, env: r.env }); await a.handler.workflow.recovery; assert.match((await a.call('state')).body.publish.detail, /left untouched/); assert.equal(fs.readFileSync(path.join(r.draft, file), 'utf8'), 'Independently edited after crash');
  } finally { await a.close(); fs.rmSync(root, { recursive: true, force: true }); }
});


test('TypeScript failure restores text; deployment failure after push keeps the published commit', async () => {
  const root = temporary(), r = await repo(root), status = http.createServer((_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end('{"state":"failure"}'); });
  await new Promise(resolve => status.listen(0, '127.0.0.1', resolve));
  let rejectTypes = true;
  const a = await api({ root, appDir: r.draft, env: { ...r.env, EDIT_DEPLOY_STATUS_URL: `http://127.0.0.1:${status.address().port}/{sha}` }, typecheck: async () => { if (rejectTypes) throw new Error('TypeScript check failed'); } });
  try {
    const before = await git(r.draft, 'rev-parse', 'HEAD'); await a.call('edits', { edits: [edit()] });
    const publish = async () => a.call('publish', { head: (await a.call('pending')).body.head, text: [{ key: '/::title', updatedAt: 10 }], design: [] });
    await publish(); await until(async () => (await a.call('state')).body.publish.phase === 'failed');
    assert.match((await a.call('state')).body.publish.detail, /TypeScript/); assert.equal(await git(r.draft, 'rev-parse', 'HEAD'), before); assert.equal(await git(r.draft, 'status', '--porcelain'), ''); assert.equal((await a.call('pending')).body.text.length, 1);
    rejectTypes = false; await publish(); await until(async () => (await a.call('state')).body.publish.phase === 'failed');
    assert.match((await a.call('state')).body.publish.detail, /public deployment failed/); assert.notEqual(await git(r.draft, 'rev-parse', 'HEAD'), before); assert.equal((await a.call('pending')).body.text.length, 0); assert.equal((await a.call('edits')).body.edits['/::title'].value, 'Updated text');
    assert.equal(a.handler.workflow.wake.s.events.at(-1).reason, 'publish-failed');
  } finally { await a.close(); await new Promise(resolve => status.close(resolve)); fs.rmSync(root, { recursive: true, force: true }); }
});

test('empty published paragraphs remain reversible and reconciliation reasons never follow fresh typing', async () => {
  const root=temporary(),r=await repo(root),status=await statusServer();
  const file=path.join(r.draft,'components','title.tsx');
  fs.writeFileSync(file,'export const title = <div>\n<p>Original text</p>\n<p>Other text</p>\n</div>;\n');
  await git(r.draft,'add','.');await git(r.draft,'commit','-m','Paragraphs');
  const a=await api({root,appDir:r.draft,env:{...r.env,EDIT_DEPLOY_STATUS_URL:status.url},typecheck:async()=>{}});
  const publish=async()=>{const p=(await a.call('pending')).body;assert.equal(p.text.length,1);assert.equal(p.text[0].publishable,true);assert.equal((await a.call('publish',{head:p.head,text:p.text.map(({key,updatedAt})=>({key,updatedAt})),design:p.design.map(e=>e.sha)})).status,202);await until(async()=>['live','failed'].includes((await a.call('state')).body.publish.phase));assert.equal((await a.call('state')).body.publish.phase,'live');};
  try {
    const e={...edit('title','','Original text',10),source:'title:p'};
    await a.call('edits',{edits:[e]});await publish();assert.doesNotMatch(fs.readFileSync(file,'utf8'), /<p>Original text/);
    assert.equal((await a.call('pending')).body.text.length,0);
    await a.call('report',{reason:'applied-upstream',dropped:[{key:'/::title',updatedAt:10,reason:'applied-upstream'}]});
    assert.equal((await a.call('edits')).body.edits['/::title'].reason,'applied-upstream');
    await a.call('edits',{edits:[{...e,deleted:true,value:e.original,updatedAt:Date.now()+1,reason:undefined}]});
    await publish();assert.match(fs.readFileSync(file,'utf8'),/<p>Original text/);
    await a.call('edits',{edits:[{...e,original:'Original text',value:'Fresh typing',updatedAt:Date.now()+10,reason:'applied-upstream'}]});
    assert.equal((await a.call('edits')).body.edits['/::title'].reason,undefined);
  } finally {await a.close();await status.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('agent text reads published paragraph sequences and line breaks as one block', async () => {
  const root=temporary(),r=await repo(root),status=await statusServer();
  const file=path.join(r.draft,'components','title.tsx');fs.writeFileSync(file,'export const title = <div><p>Original text</p><p>Other text</p></div>;\n');await git(r.draft,'add','.');await git(r.draft,'commit','-m','Paragraphs');
  const a=await api({root,appDir:r.draft,env:{...r.env,EDIT_DEPLOY_STATUS_URL:status.url},typecheck:async()=>{}});
  try{
    const c=comment();c.commit=await git(r.draft,'rev-parse','HEAD');c.anchors[0].block.source='title:p';await a.call('comments',c);
    const value='First line\nSecond line\n\nNext paragraph';await a.call('edits',{edits:[{...edit('title',value),source:'title:p'}]});const p=(await a.call('pending')).body;await a.call('publish',{head:p.head,text:p.text.map(({key,updatedAt})=>({key,updatedAt})),design:p.design.map(e=>e.sha)});await until(async()=>(await a.call('state')).body.publish.phase==='live');
    await a.call('report',{dropped:[{key:'/::title',updatedAt:10}],reason:'applied-upstream'});
    const next=await a.call('comments/c1/text',{anchor:0,value:'Agent replacement',force:true});assert.equal(next.status,200);assert.equal(next.body.previous,value);assert.equal((await a.call('edits')).body.edits['/::title'].original,value);
  }finally{await a.close();await status.close();fs.rmSync(root,{recursive:true,force:true});}
});
