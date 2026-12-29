import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { api, repo, edit, temporary, until } from './test-helpers.mjs';
import { atomic, git } from './workflow.mjs';
import { applyEdits } from './apply.mjs';

async function selection(a) {
  const p = (await a.call('pending')).body;
  return {
    head: p.head,
    text: p.text.map(({ key, updatedAt }) => ({ key, updatedAt })),
    design: p.design.map(d => d.sha),
  };
}

async function finished(a) {
  await until(async () => ['live', 'failed'].includes((await a.call('state')).body.publish.phase));
  return (await a.call('state')).body.publish;
}

function statusCmd(root, result = 'success') {
  const file = path.join(root, 'status');
  fs.writeFileSync(file, `#!${process.execPath}\nprocess.stdout.write(${JSON.stringify(result)});\n`, { mode: 0o700 });
  return file;
}

function readHistory(dataDir) {
  const file = path.join(dataDir, 'history.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
}

test('server clears published blank field and blank case paragraph once served build contains commit', async () => {
  const root = temporary(), r = await repo(root);
  const status = statusCmd(root);
  fs.writeFileSync(
    path.join(r.draft, 'components', 'title.tsx'),
    'export const title = <div>\n<p>Field to blank</p>\n<p>Keep me</p>\n</div>;\n',
  );
  fs.mkdirSync(path.join(r.draft, 'content', 'demo'), { recursive: true });
  const caseContent = 'export default `First paragraph.\n\nParagraph to blank.\n\nThird paragraph.\n`;\n';
  fs.writeFileSync(path.join(r.draft, 'content', 'demo', 'content.tsx'), caseContent);
  await git(r.draft, 'add', '.');
  await git(r.draft, 'commit', '-m', 'Add blankable content');
  await git(r.draft, 'push', 'origin', 'editor/draft:main');
  await git(r.draft, 'fetch', 'origin', 'main');
  const baseSha = await git(r.draft, 'rev-parse', 'HEAD');

  const a = await api({ root, appDir: r.draft, env: { ...r.env, EDIT_DEPLOY_STATUS_CMD: status }, typecheck: async () => {} });
  a.meta.commit = baseSha;
  try {
    const start = 'First paragraph.\n\n'.length;
    const origPara = 'Paragraph to blank.';
    const fieldEdit = { ...edit('home:work', '', 'Field to blank', 10), source: 'homePageClient:work' };
    const caseEdit = {
      page: '/case/demo',
      id: `demo:${start}:${start + origPara.length}`,
      kind: 'case-body',
      slug: 'demo',
      start,
      end: start + origPara.length,
      original: origPara,
      value: '',
      source: `demo:${start}:${start + origPara.length}`,
      updatedAt: 11,
    };

    await a.call('edits', { edits: [fieldEdit, caseEdit] });
    const req = await selection(a);
    assert.equal(req.text.length, 2);
    assert.equal((await a.call('publish', req)).status, 202);
    const pub = await finished(a);
    assert.equal(pub.phase, 'live');
    assert.ok(pub.sha);

    // Before the served build updates, both edits remain active as overlays on the old build.
    let edits = (await a.call('edits')).body.edits;
    assert.equal(edits['/::home:work'].deleted, undefined);
    assert.equal(edits[`/case/demo::${caseEdit.id}`].deleted, undefined);

    // Once the served build contains the published commit, the server itself clears both as applied-upstream.
    a.meta.commit = pub.sha;
    edits = (await a.call('edits')).body.edits;
    assert.equal(edits['/::home:work'].deleted, true);
    assert.equal(edits['/::home:work'].reason, 'applied-upstream');
    assert.equal(edits[`/case/demo::${caseEdit.id}`].deleted, true);
    assert.equal(edits[`/case/demo::${caseEdit.id}`].reason, 'applied-upstream');
    assert.equal((await a.call('pending')).body.text.length, 0);

    const history = readHistory(a.dataDir);
    assert.ok(history.some(h => h.action === 'applied-upstream' && h.key === '/::home:work' && h.value === ''));
    assert.ok(history.some(h => h.action === 'applied-upstream' && h.key === `/case/demo::${caseEdit.id}` && h.value === ''));
  } finally {
    await a.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('server clears hashed-id field and duplicated new text when served build contains published commit', async () => {
  const root = temporary(), r = await repo(root);
  const status = statusCmd(root);
  fs.writeFileSync(
    path.join(r.draft, 'components', 'title.tsx'),
    'export const a = "Unique hashed text";\nexport const b = "Duplicate target";\nexport const c = "Will match duplicate";\n',
  );
  await git(r.draft, 'add', '.');
  await git(r.draft, 'commit', '-m', 'Add hashed and duplicate texts');
  await git(r.draft, 'push', 'origin', 'editor/draft:main');
  await git(r.draft, 'fetch', 'origin', 'main');
  const baseSha = await git(r.draft, 'rev-parse', 'HEAD');

  const a = await api({ root, appDir: r.draft, env: { ...r.env, EDIT_DEPLOY_STATUS_CMD: status }, typecheck: async () => {} });
  a.meta.commit = baseSha;
  try {
    const hashed = { ...edit('header:abc123', 'Renamed hashed text', 'Unique hashed text', 10), source: 'landingHeader:p' };
    const dup = { ...edit('chart:rf:label:xyz789', 'Duplicate target', 'Will match duplicate', 11), source: 'chart:rf' };
    await a.call('edits', { edits: [hashed, dup] });
    assert.equal((await a.call('publish', await selection(a))).status, 202);
    const pub = await finished(a);
    assert.equal(pub.phase, 'live');

    // Make a descendant commit on draft to prove ancestor checks (not just strict SHA equality) work too.
    fs.writeFileSync(path.join(r.draft, 'components', 'extra.tsx'), 'export const extra = "Later";\n');
    await git(r.draft, 'add', '.');
    await git(r.draft, 'commit', '-m', 'Later commit');
    const newerSha = await git(r.draft, 'rev-parse', 'HEAD');

    a.meta.commit = newerSha;
    const edits = (await a.call('edits')).body.edits;
    assert.equal(edits['/::header:abc123'].deleted, true);
    assert.equal(edits['/::header:abc123'].reason, 'applied-upstream');
    assert.equal(edits['/::chart:rf:label:xyz789'].deleted, true);
    assert.equal(edits['/::chart:rf:label:xyz789'].reason, 'applied-upstream');
    assert.equal((await a.call('pending')).body.text.length, 0);
  } finally {
    await a.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Dismiss before, during, and after publish never creates a reverse edit; plain delete still undoes', async () => {
  const root = temporary(), r = await repo(root);
  const status = statusCmd(root);
  fs.writeFileSync(
    path.join(r.draft, 'components', 'title.tsx'),
    [
      'export const beforeText = "Before original";',
      'export const duringText = "During original";',
      'export const afterText = "After original";',
      'export const undoText = "Undo original";',
    ].join('\n') + '\n',
  );
  await git(r.draft, 'add', '.');
  await git(r.draft, 'commit', '-m', 'Add dismiss fixtures');
  await git(r.draft, 'push', 'origin', 'editor/draft:main');
  await git(r.draft, 'fetch', 'origin', 'main');
  const baseSha = await git(r.draft, 'rev-parse', 'HEAD');

  let releaseGate;
  let enteredTypecheck = false;
  let holdTypecheck = false;
  const gate = new Promise(resolve => { releaseGate = resolve; });

  const a = await api({
    root,
    appDir: r.draft,
    env: { ...r.env, EDIT_DEPLOY_STATUS_CMD: status },
    typecheck: async () => {
      if (holdTypecheck) {
        enteredTypecheck = true;
        await gate;
      }
    },
  });
  a.meta.commit = baseSha;

  try {
    // 1. Dismiss BEFORE publish: stays deleted, never creates any other edit, not pending.
    const eBefore = edit('before', '', 'Before original', 10);
    await a.call('edits', { edits: [eBefore] });
    await a.call('edits', { edits: [{ ...eBefore, deleted: true, reason: 'dismissed', updatedAt: 15 }] });
    let all = (await a.call('edits')).body.edits;
    assert.equal(all['/::before'].deleted, true);
    assert.equal(all['/::before'].reason, 'dismissed');
    assert.equal((await a.call('pending')).body.text.length, 0);

    // 2. Dismiss DURING publish (while typecheck is running, before markPublished):
    //    must stay deleted with reason: 'dismissed', never turn into a reverse edit.
    const eDuring = edit('during', '', 'During original', 20);
    const eAfter = edit('after', '', 'After original', 21);
    const eUndo = edit('undo', '', 'Undo original', 22);
    await a.call('edits', { edits: [eDuring, eAfter, eUndo] });
    holdTypecheck = true;
    assert.equal((await a.call('publish', await selection(a))).status, 202);
    await until(() => enteredTypecheck);
    await a.call('edits', { edits: [{ ...eDuring, deleted: true, reason: 'dismissed', updatedAt: 30 }] });
    releaseGate();
    holdTypecheck = false;
    assert.equal((await finished(a)).phase, 'live');

    all = (await a.call('edits')).body.edits;
    assert.equal(all['/::during'].deleted, true);
    assert.equal(all['/::during'].reason, 'dismissed');
    assert.equal(all['/::during'].original, 'During original');

    // 3. Dismiss AFTER publish: must stay deleted with reason: 'dismissed', never create reverse edit.
    await a.call('edits', { edits: [{ ...eAfter, deleted: true, reason: 'dismissed', updatedAt: 40 }] });
    all = (await a.call('edits')).body.edits;
    assert.equal(all['/::after'].deleted, true);
    assert.equal(all['/::after'].reason, 'dismissed');
    assert.equal((await a.call('pending')).body.text.length, 0);

    // 4. Plain delete (legacy/owner Undo, no reason) AFTER publish keeps today's meaning: reverse edit!
    await a.call('edits', { edits: [{ ...eUndo, deleted: true, value: eUndo.original, updatedAt: 50 }] });
    all = (await a.call('edits')).body.edits;
    assert.equal(all['/::undo'].deleted, undefined);
    assert.equal(all['/::undo'].original, '');
    assert.equal(all['/::undo'].value, 'Undo original');
    assert.equal((await a.call('pending')).body.text.length, 1);
  } finally {
    releaseGate?.();
    await a.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('edit changed during deploying is kept after build updates, rebased, and stays publishable', async () => {
  const root = temporary(), r = await repo(root);
  const status = statusCmd(root);
  const baseSha = await git(r.draft, 'rev-parse', 'HEAD');
  const a = await api({ root, appDir: r.draft, env: { ...r.env, EDIT_DEPLOY_STATUS_CMD: status }, typecheck: async () => {} });
  a.meta.commit = baseSha;
  try {
    const first = { ...edit('header:oldhash', 'First published text', 'Original text', 10), source: 'landingHeader:p' };
    await a.call('edits', { edits: [first] });
    assert.equal((await a.call('publish', await selection(a))).status, 202);
    const pub1 = await finished(a);
    assert.equal(pub1.phase, 'live');

    // Owner edits again while old build is still served (before build updates to pub1.sha).
    await a.call('edits', { edits: [{ ...first, value: 'Edited while deploying', updatedAt: 20 }] });

    // Now the served build switches to pub1.sha. The newer edit MUST NOT be cleared!
    a.meta.commit = pub1.sha;
    const saved = (await a.call('edits')).body.edits['/::header:oldhash'];
    assert.equal(saved.deleted, undefined);
    assert.equal(saved.original, 'First published text');
    assert.equal(saved.value, 'Edited while deploying');
    assert.equal(saved.updatedAt, 20);

    // And it must remain pending and publishable!
    const pend = (await a.call('pending')).body.text;
    assert.equal(pend.length, 1);
    assert.equal(pend[0].key, '/::header:oldhash');
    assert.equal(pend[0].publishable, true);
    assert.equal(pend[0].before, 'First published text');
    assert.equal(pend[0].after, 'Edited while deploying');

    // Publishing the newer edit succeeds and updates source, then clears when the next build serves it.
    assert.equal((await a.call('publish', await selection(a))).status, 202);
    const pub2 = await finished(a);
    assert.equal(pub2.phase, 'live');
    assert.match(fs.readFileSync(path.join(r.draft, 'components', 'title.tsx'), 'utf8'), /Edited while deploying/);

    a.meta.commit = pub2.sha;
    const afterSecond = (await a.call('edits')).body.edits['/::header:oldhash'];
    assert.equal(afterSecond.deleted, true);
    assert.equal(afterSecond.reason, 'applied-upstream');
  } finally {
    await a.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Undo of a published blank restores the old text even after server auto-clears it', async () => {
  const root = temporary(), r = await repo(root);
  const status = statusCmd(root);
  const file = path.join(r.draft, 'components', 'title.tsx');
  fs.writeFileSync(file, 'export const title = <div>\n<p>Original text</p>\n<p>Other text</p>\n</div>;\n');
  await git(r.draft, 'add', '.');
  await git(r.draft, 'commit', '-m', 'Paragraphs');
  await git(r.draft, 'push', 'origin', 'editor/draft:main');
  await git(r.draft, 'fetch', 'origin', 'main');
  const baseSha = await git(r.draft, 'rev-parse', 'HEAD');

  const a = await api({ root, appDir: r.draft, env: { ...r.env, EDIT_DEPLOY_STATUS_CMD: status }, typecheck: async () => {} });
  a.meta.commit = baseSha;
  try {
    const blankEdit = { ...edit('title', '', 'Original text', 10), source: 'title:p' };
    await a.call('edits', { edits: [blankEdit] });
    assert.equal((await a.call('publish', await selection(a))).status, 202);
    const pub1 = await finished(a);
    assert.equal(pub1.phase, 'live');
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /<p>Original text/);

    // Server serves the new build and automatically clears the published blank.
    a.meta.commit = pub1.sha;
    const cleared = (await a.call('edits')).body.edits['/::title'];
    assert.equal(cleared.deleted, true);
    assert.equal(cleared.reason, 'applied-upstream');

    // Owner presses Undo -> sends plain delete with newer timestamp -> server turns into restoration edit.
    const undoTs = Math.max(Date.now(), cleared.updatedAt + 10);
    await a.call('edits', {
      edits: [{ ...blankEdit, deleted: true, value: blankEdit.original, updatedAt: undoTs, reason: undefined }],
    });
    const pend = (await a.call('pending')).body.text;
    assert.equal(pend.length, 1);
    assert.equal(pend[0].before, '');
    assert.equal(pend[0].after, 'Original text');
    assert.equal(pend[0].publishable, true);

    assert.equal((await a.call('publish', await selection(a))).status, 202);
    const pub2 = await finished(a);
    assert.equal(pub2.phase, 'live');
    assert.match(fs.readFileSync(file, 'utf8'), /<p>Original text<\/p>/);
  } finally {
    await a.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('server restart between push and update clears published edits once build updates, and startup clears already-served edits', async () => {
  const root = temporary(), r = await repo(root);
  const status = statusCmd(root);
  const data = path.join(root, 'data');
  fs.mkdirSync(data, { recursive: true });
  const baseSha = await git(r.draft, 'rev-parse', 'HEAD');

  const blankEdit = edit('title', '', 'Original text', 10);
  atomic(path.join(data, 'edits.json'), { version: 1, edits: { '/::title': blankEdit } });
  fs.writeFileSync(path.join(r.draft, 'components', 'title.tsx'), 'export const title = "";\nexport const other = "Other text";\n');
  await git(r.draft, 'add', '.');
  await git(r.draft, 'commit', '-m', 'Update portfolio text');
  const pushedSha = await git(r.draft, 'rev-parse', 'HEAD');
  await git(r.draft, 'push', 'origin', `${pushedSha}:main`);
  await git(r.draft, 'fetch', 'origin', 'main');
  atomic(path.join(data, 'publish.json'), {
    state: { phase: 'publishing', sha: pushedSha },
    selected: { '/::title': blankEdit },
    published: {},
  });

  // Restart #1: still serving old build (baseSha) between push and update.
  let a = await api({ root, appDir: r.draft, env: { ...r.env, EDIT_DEPLOY_STATUS_CMD: status } });
  a.meta.commit = baseSha;
  try {
    await a.handler.workflow.recovery;
    assert.equal((await a.call('state')).body.publish.phase, 'live');
    // Still on old build: edit stays active as overlay so old page stays consistent.
    assert.equal((await a.call('edits')).body.edits['/::title'].deleted, undefined);
    await a.close();

    // Restart #2: server starts up already serving pushedSha (simulating edits already in that state on first run).
    a = await api({ root, appDir: r.draft, env: { ...r.env, EDIT_DEPLOY_STATUS_CMD: status } });
    a.meta.commit = pushedSha;
    await a.handler.workflow.reconcilePublished();
    const edits = (await a.call('edits')).body.edits;
    assert.equal(edits['/::title'].deleted, true);
    assert.equal(edits['/::title'].reason, 'applied-upstream');
    assert.equal((await a.call('pending')).body.text.length, 0);
  } finally {
    await a.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('genuinely unplaceable edit stays pending until dismissed, and Dismiss removes it for good across restart', async () => {
  const root = temporary(), r = await repo(root);
  const status = statusCmd(root);
  const baseSha = await git(r.draft, 'rev-parse', 'HEAD');
  let a = await api({ root, appDir: r.draft, env: { ...r.env, EDIT_DEPLOY_STATUS_CMD: status }, typecheck: async () => {} });
  a.meta.commit = baseSha;
  try {
    const stale = edit('gone-field', 'New value', 'Text removed upstream', 10);
    await a.call('edits', { edits: [stale] });
    const pend = (await a.call('pending')).body.text;
    assert.equal(pend.length, 1);
    assert.equal(pend[0].publishable, false);

    // Dismiss removes it with reason: 'dismissed' and creates no reverse or other edit.
    await a.call('edits', { edits: [{ ...stale, deleted: true, reason: 'dismissed', updatedAt: 20 }] });
    assert.equal((await a.call('pending')).body.text.length, 0);
    let edits = (await a.call('edits')).body.edits;
    assert.equal(Object.keys(edits).length, 1);
    assert.equal(edits['/::gone-field'].deleted, true);
    assert.equal(edits['/::gone-field'].reason, 'dismissed');

    // Restart server (simulating reload / restart): still gone, nothing new saved.
    await a.close();
    a = await api({ root, appDir: r.draft, env: { ...r.env, EDIT_DEPLOY_STATUS_CMD: status }, typecheck: async () => {} });
    a.meta.commit = baseSha;
    edits = (await a.call('edits')).body.edits;
    assert.equal(Object.keys(edits).length, 1);
    assert.equal(edits['/::gone-field'].deleted, true);
    assert.equal(edits['/::gone-field'].reason, 'dismissed');
    assert.equal((await a.call('pending')).body.text.length, 0);
  } finally {
    await a.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('blanking a poster subtitle in cases.tsx or experimentsSection.tsx applies cleanly and stays idempotent', () => {
  const root = temporary();
  fs.mkdirSync(path.join(root, 'content'), { recursive: true });
  fs.mkdirSync(path.join(root, 'components'), { recursive: true });
  const casesFile = path.join(root, 'content', 'cases.tsx');
  const expFile = path.join(root, 'components', 'experimentsSection.tsx');
  fs.writeFileSync(
    casesFile,
    `export const cases = [\n  { slug: "emails", previewTitle: "Emails", title: "Emails", previewSubtitle: "Shared subtitle", subtitle: "Shared subtitle", emptyNote: "" },\n];\n`,
  );
  fs.writeFileSync(
    expFile,
    `export const experiments = [{ key: "campfire", title: "Campfire", subtitle: "Unique experiment subtitle" }];\n`,
  );
  try {
    const emailBlank = { ...edit('poster:emails-caption:sub', '', 'Shared subtitle', 10), page: '/', source: 'emails-caption:subtitle' };
    const expBlank = { ...edit('poster:campfire-caption:sub', '', 'Unique experiment subtitle', 11), page: '/', source: 'campfire-caption:subtitle' };
    const res1 = applyEdits({ rootDir: root, edits: { '/::poster:emails-caption:sub': emailBlank, '/::poster:campfire-caption:sub': expBlank } });
    assert.equal(res1.unsure.length, 0, JSON.stringify(res1.unsure));
    assert.equal(res1.applied.length, 2);
    assert.match(fs.readFileSync(casesFile, 'utf8'), /previewSubtitle: "", subtitle: "Shared subtitle"/);
    assert.match(fs.readFileSync(expFile, 'utf8'), /subtitle: ""/);

    // Re-running recognises the blanked case poster subtitle as already applied.
    const res2 = applyEdits({ rootDir: root, edits: { '/::poster:emails-caption:sub': emailBlank } });
    assert.equal(res2.alreadyApplied.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Undo then publish then Redo then publish works for poster subtitle string, intro line string, in-place JSX text, and removed paragraph', async () => {
  const root = temporary(), r = await repo(root);
  const status = statusCmd(root);
  const casesFile = path.join(r.draft, 'content', 'cases.tsx');
  const introFile = path.join(r.draft, 'components', 'intro.tsx');
  const jsxFile = path.join(r.draft, 'components', 'title.tsx');
  fs.mkdirSync(path.join(r.draft, 'content'), { recursive: true });
  const casesOrig = `export const cases = [\n  { slug: "emails", previewTitle: "Emails", title: "Emails", previewSubtitle: "Shared subtitle", subtitle: "Shared subtitle", blankField: "" },\n];\n`;
  const introOrig = `export const phrases = [\n  "First rotating line.",\n  "Second rotating line.",\n];\n`;
  const jsxOrig = `export const page = <div>\n  <h2>Only Heading</h2>\n  <section><p>Removable paragraph</p><p>Keep sibling</p></section>\n</div>;\n`;
  fs.writeFileSync(casesFile, casesOrig);
  fs.writeFileSync(introFile, introOrig);
  fs.writeFileSync(jsxFile, jsxOrig);
  await git(r.draft, 'add', '.');
  await git(r.draft, 'commit', '-m', 'Add four blankable targets');
  await git(r.draft, 'push', 'origin', 'editor/draft:main');
  await git(r.draft, 'fetch', 'origin', 'main');
  const baseSha = await git(r.draft, 'rev-parse', 'HEAD');

  const a = await api({ root, appDir: r.draft, env: { ...r.env, EDIT_DEPLOY_STATUS_CMD: status }, typecheck: async () => {} });
  a.meta.commit = baseSha;
  try {
    const items = [
      { ...edit('poster:emails-caption:sub', '', 'Shared subtitle', 10), source: 'emails-caption:subtitle' },
      { ...edit('home:phrase:0', '', 'First rotating line.', 11), source: 'landingHeader:phrase:0' },
      { ...edit('home:name', '', 'Only Heading', 12), source: 'landingHeader:name' },
      { ...edit('header:rem1', '', 'Removable paragraph', 13), source: 'landingHeader:p' },
    ];

    // 1. Blank all four and publish -> server clears all four when build updates.
    await a.call('edits', { edits: items });
    const req1 = await selection(a);
    assert.equal(req1.text.length, 4);
    assert.equal((await a.call('publish', req1)).status, 202);
    const pub1 = await finished(a);
    assert.equal(pub1.phase, 'live');
    assert.match(fs.readFileSync(casesFile, 'utf8'), /previewSubtitle: "", subtitle: "Shared subtitle"/);
    assert.match(fs.readFileSync(introFile, 'utf8'), /"",\n  "Second rotating line."/);
    assert.match(fs.readFileSync(jsxFile, 'utf8'), /<h2><\/h2>/);
    assert.doesNotMatch(fs.readFileSync(jsxFile, 'utf8'), /Removable paragraph/);

    a.meta.commit = pub1.sha;
    const cleared = (await a.call('edits')).body.edits;
    for (const item of items) {
      assert.equal(cleared[`/::${item.id}`].deleted, true);
      assert.equal(cleared[`/::${item.id}`].reason, 'applied-upstream');
    }

    // 2. Owner presses Undo on all four after reload -> all four become publishable restoration edits!
    const undoTs = Math.max(Date.now(), ...Object.values(cleared).map(e => e.updatedAt)) + 10;
    await a.call('edits', {
      edits: items.map((item, idx) => ({
        ...item,
        deleted: true,
        value: item.original,
        reason: undefined,
        updatedAt: undoTs + idx,
      })),
    });
    const pendingUndo = (await a.call('pending')).body.text;
    assert.equal(pendingUndo.length, 4);
    for (const entry of pendingUndo) {
      assert.equal(entry.before, '', entry.key);
      assert.equal(entry.publishable, true, `${entry.key}: ${entry.reason}`);
    }

    // Publish the Undo -> exact original source text is back in the same spots!
    assert.equal((await a.call('publish', await selection(a))).status, 202);
    const pub2 = await finished(a);
    assert.equal(pub2.phase, 'live');
    assert.equal(fs.readFileSync(casesFile, 'utf8'), casesOrig);
    assert.equal(fs.readFileSync(introFile, 'utf8'), introOrig);
    assert.equal(fs.readFileSync(jsxFile, 'utf8'), jsxOrig);

    a.meta.commit = pub2.sha;
    const clearedUndo = (await a.call('edits')).body.edits;
    for (const item of items) {
      assert.equal(clearedUndo[`/::${item.id}`].deleted, true);
      assert.equal(clearedUndo[`/::${item.id}`].reason, 'applied-upstream');
    }

    // 3. Owner presses Redo on all four -> blanks them again and publishes cleanly!
    const redoTs = Math.max(Date.now(), ...Object.values(clearedUndo).map(e => e.updatedAt)) + 10;
    await a.call('edits', {
      edits: items.map((item, idx) => ({ ...item, updatedAt: redoTs + idx })),
    });
    const pendingRedo = (await a.call('pending')).body.text;
    assert.equal(pendingRedo.length, 4);
    for (const entry of pendingRedo) {
      assert.equal(entry.after, '', entry.key);
      assert.equal(entry.publishable, true, `${entry.key}: ${entry.reason}`);
    }
    assert.equal((await a.call('publish', await selection(a))).status, 202);
    const pub3 = await finished(a);
    assert.equal(pub3.phase, 'live');
    assert.match(fs.readFileSync(casesFile, 'utf8'), /previewSubtitle: "", subtitle: "Shared subtitle"/);
    assert.match(fs.readFileSync(introFile, 'utf8'), /"",\n  "Second rotating line."/);
    assert.match(fs.readFileSync(jsxFile, 'utf8'), /<h2><\/h2>/);
    assert.doesNotMatch(fs.readFileSync(jsxFile, 'utf8'), /Removable paragraph/);

    // 4. Changed surroundings refuse restoration; untrusted client restoration is ignored;
    //    blanks published without a restoration record stay unpublishable with "Ask Claude to put this text back."
    fs.writeFileSync(introFile, 'export const phrases = [\n  "",\n  "Completely changed neighbor.",\n];\n');
    await git(r.draft, 'add', '.');
    await git(r.draft, 'commit', '-m', 'Change surroundings around blank');
    await git(r.draft, 'push', 'origin', 'editor/draft:main');
    await git(r.draft, 'fetch', 'origin', 'main');
    const changedSha = await git(r.draft, 'rev-parse', 'HEAD');
    a.meta.commit = changedSha;
    const changedUndoTs = Math.max(Date.now(), redoTs) + 100;
    await a.call('edits', {
      edits: [{ ...items[1], deleted: true, value: items[1].original, reason: undefined, updatedAt: changedUndoTs }],
    });
    const refusedPending = (await a.call('pending')).body.text.find(e => e.key === '/::home:phrase:0');
    assert.ok(refusedPending);
    assert.equal(refusedPending.publishable, false);
    assert.equal(refusedPending.reason, 'Ask Claude to put this text back.');

    const a2Root = temporary();
    const a2 = await api({ root: a2Root, appDir: r.draft, env: { ...r.env, EDIT_DEPLOY_STATUS_CMD: status }, typecheck: async () => {} });
    try {
      await a2.call('edits', {
        edits: [
          {
            ...edit('legacy-blank', 'Put back', '', 100),
            restoration: {
              file: 'components/intro.tsx',
              originalValue: 'Put back',
              removed: 'Put back',
              prefix: 'export const phrases = [\n  "',
              suffix: '",\n  "Completely changed neighbor."',
            },
          },
        ],
      });
      const legacyPending = (await a2.call('pending')).body.text;
      assert.equal(legacyPending.length, 1);
      assert.equal(legacyPending[0].publishable, false);
      assert.equal(legacyPending[0].reason, 'Ask Claude to put this text back.');
      assert.equal((await a2.call('edits')).body.edits['/::legacy-blank'].restoration, undefined);
    } finally {
      await a2.close();
      fs.rmSync(a2Root, { recursive: true, force: true });
    }
  } finally {
    await a.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Discard in Publish window during a running publish becomes a pending reversal', async () => {
  const root = temporary(), r = await repo(root);
  const status = statusCmd(root);
  let releaseGate;
  let enteredTypecheck = false;
  const gate = new Promise(resolve => { releaseGate = resolve; });
  const a = await api({
    root,
    appDir: r.draft,
    env: { ...r.env, EDIT_DEPLOY_STATUS_CMD: status },
    typecheck: async () => {
      enteredTypecheck = true;
      await gate;
    },
  });
  try {
    await a.call('edits', { edits: [edit('title', 'Updated text', 'Original text', 10)] });
    assert.equal((await a.call('publish', await selection(a))).status, 202);
    await until(() => enteredTypecheck);

    // Owner clicks Discard in the Publish window while the publish is running.
    const discardRes = await a.call('discard', { key: '/::title', updatedAt: 10 });
    assert.equal(discardRes.status, 200);
    releaseGate();
    assert.equal((await finished(a)).phase, 'live');

    // Discard during publish must become the pending reversal back to Original text.
    const rec = (await a.call('edits')).body.edits['/::title'];
    assert.equal(rec.deleted, undefined);
    assert.equal(rec.original, 'Updated text');
    assert.equal(rec.value, 'Original text');
    const pend = (await a.call('pending')).body.text;
    assert.equal(pend.length, 1);
    assert.equal(pend[0].before, 'Updated text');
    assert.equal(pend[0].after, 'Original text');
  } finally {
    releaseGate?.();
    await a.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('servedContains does not cache a failed or timed-out git lookup as not contained', async () => {
  const root = temporary(), r = await repo(root);
  const status = statusCmd(root);
  const baseSha = await git(r.draft, 'rev-parse', 'HEAD');
  let calls = 0;
  let mode = 'fail'; // First lookup fails (null), second returns true.
  const a = await api({
    root,
    appDir: r.draft,
    env: { ...r.env, EDIT_DEPLOY_STATUS_CMD: status },
    typecheck: async () => {},
    workflowOptions: {
      checkAncestor: async () => {
        calls++;
        if (mode === 'fail') return null;
        return true;
      },
    },
  });
  a.meta.commit = baseSha;
  try {
    await a.call('edits', { edits: [edit('title', 'Updated text', 'Original text', 10)] });
    assert.equal((await a.call('publish', await selection(a))).status, 202);
    const pub = await finished(a);
    assert.equal(pub.phase, 'live');

    // Make a descendant commit so servedCommit !== pub.sha and git ancestry lookup is invoked.
    fs.writeFileSync(path.join(r.draft, 'components', 'extra.tsx'), 'export const extra = "Later";\n');
    await git(r.draft, 'add', '.');
    await git(r.draft, 'commit', '-m', 'Descendant');
    const descendant = await git(r.draft, 'rev-parse', 'HEAD');
    calls = 0;
    a.meta.commit = descendant;

    // First lookup fails/times out -> edit is NOT cleared, and failure is NOT cached.
    let edits = (await a.call('edits')).body.edits;
    assert.equal(edits['/::title'].deleted, undefined);
    assert.equal(calls, 1);

    // Next lookup succeeds -> server retries, sees true, and clears the published edit.
    mode = 'ok';
    edits = (await a.call('edits')).body.edits;
    assert.equal(edits['/::title'].deleted, true);
    assert.equal(edits['/::title'].reason, 'applied-upstream');
    assert.equal(calls, 2);
  } finally {
    await a.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
