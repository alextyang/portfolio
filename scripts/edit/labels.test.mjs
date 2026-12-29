import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { temporary, api, edit } from './test-helpers.mjs';
import { applyEdits } from './apply.mjs';
import { recordLabel } from './workflow.mjs';
import { mergeStoreEdits } from './server.mjs';
import { EditStore, mergeEditRecords } from '../../components/edit/store.ts';

const source = `export const cases = [
  { slug: "emails", previewTitle: "Automating Email Production", title: "Automating Email Production", previewSubtitle: "Same subtitle", subtitle: "Same subtitle" },
  { slug: "other", previewTitle: "Automating Email Production", title: "Automating Email Production" }
];`;

test('case property matching uses the intended case and field, and remains idempotent', () => {
  const root = temporary();
  fs.mkdirSync(path.join(root, 'content'));
  const file = path.join(root, 'content/cases.tsx');
  try {
    for (const [id, page, property, original] of [
      ['poster:emails-caption:title', '/', 'previewTitle', 'Automating Email Production'],
      ['case:emails-title', '/case/emails', 'title', 'Automating Email Production'],
      ['poster:emails-caption:sub', '/', 'previewSubtitle', 'Same subtitle'],
      ['case:emails-subtitle', '/case/emails', 'subtitle', 'Same subtitle'],
    ]) {
      fs.writeFileSync(file, source);
      const record = { ...edit(id, 'New text', original), page, label: 'Unrelated display label' };
      const edits = { [`${page}::${id}`]: record };
      const result = applyEdits({ rootDir: root, edits });
      assert.equal(result.unsure.length, 0, JSON.stringify(result.unsure));
      assert.equal(result.applied.length, 1);
      assert.equal(fs.readFileSync(file, 'utf8'), source.replace(`${property}: "${original}"`, `${property}: "New text"`));
      assert.equal(applyEdits({ rootDir: root, edits }).alreadyApplied.length, 1);
    }
    for (const ambiguous of [
      source.replace('title: "Automating Email Production"', 'previewTitle: "Automating Email Production"'),
      source + '\nexport const unrelated = "Automating Email Production";',
      source.replace('slug: "emails"', 'slug: "missing"'),
    ]) {
      fs.writeFileSync(file, ambiguous);
      const result = applyEdits({ rootDir: root, edits: { x: edit('poster:emails-caption:title', 'New text', 'Automating Email Production') } });
      assert.equal(result.applied.length, 0);
      assert.equal(result.unsure.length, 1);
      assert.equal(fs.readFileSync(file, 'utf8'), ambiguous);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('legacy labels use ids and explicit labels take precedence', () => {
  assert.equal(recordLabel({ id: 'home:phrase:0' }), 'Intro line 1');
  assert.equal(recordLabel({ id: 'home:phrase:3' }), 'Intro line 4');
  assert.equal(recordLabel({ id: 'poster:genre-caption:sub' }), 'Poster subtitle');
  assert.equal(recordLabel({ id: 'poster:emails-caption:title' }), 'Poster title');
  assert.equal(recordLabel({ id: 'unknown' }), 'Text');
  assert.equal(recordLabel({ id: 'home:phrase:0', label: 'My label' }), 'My label');
});

test('labels survive browser writes without changing record identity or becoming edits alone', async () => {
  const root = temporary();
  fs.mkdirSync(path.join(root, 'components'));
  fs.writeFileSync(path.join(root, 'components/intro.tsx'), 'export const intro = "Original text";');
  const a = await api({ root });
  const record = { ...edit('home:phrase:0'), label: 'Intro line 1' };
  try {
    assert.equal((await a.call('edits', { edits: [record] })).status, 200);
    const saved = (await a.call('edits')).body.edits;
    assert.equal(saved['/::home:phrase:0'].label, 'Intro line 1');
    assert.equal((await a.call('pending')).body.text[0].label, 'Intro line 1');
    assert.equal(mergeStoreEdits(saved, { edits: [{ ...record, label: 'Other label', updatedAt: 11 }] }, { activeCommit: 'base' }).nextEdits['/::home:phrase:0'].updatedAt, record.updatedAt);
    assert.deepEqual(mergeEditRecords(saved, { '/::home:phrase:0': { ...record, label: 'Other label', updatedAt: 11 } }).changedKeys, []);
    const store = new EditStore({ tabId: 'labels' });
    await store.init(async () => ({ ok: true, json: async () => ({ edits: saved }) }));
    store.recordEdit({ page: '/', id: record.id, record: { ...record, label: 'Other label', updatedAt: 20 } });
    assert.equal(store.hasPendingEdits(), false);
    assert.equal(store.canUndo('/'), false);
    await a.call('edits', { edits: [{ ...record, id: 'unchanged', value: record.original, label: 'Only metadata' }] });
    assert.equal((await a.call('pending')).body.text.length, 1);
  } finally { await a.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
