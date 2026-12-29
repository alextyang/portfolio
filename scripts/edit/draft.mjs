import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
export async function git(dir, ...args) { return (await exec('git', args, { cwd: dir, timeout: 30000, maxBuffer: 4 * 1024 * 1024 })).stdout.trim(); }
export async function ancestorState(dir, a, b) {
  try { await git(dir, 'merge-base', '--is-ancestor', a, b); return true; }
  catch (err) { return err && err.code === 1 && !err.killed && !err.signal ? false : null; }
}
export async function ancestor(dir, a, b) { return (await ancestorState(dir, a, b)) === true; }
function refuse(message, detail, code = 409) { throw Object.assign(new Error(message), { detail, statusCode: code }); }
function save(file, value) { fs.writeFileSync(file + '.tmp', JSON.stringify(value)); fs.renameSync(file + '.tmp', file); }
async function mergeHead(dir) {
  const file = path.resolve(dir, await git(dir, 'rev-parse', '--git-path', 'MERGE_HEAD'));
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
}
export async function recoverMerge({ dir, branch, wake, journalPath }) {
  const file = journalPath || path.resolve(dir, await git(dir, 'rev-parse', '--git-path', 'editor-merge.json'));
  let journal = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { completed: [] };
  const merging = await mergeHead(dir), head = await git(dir, 'rev-parse', 'HEAD');
  const onBranch = await git(dir, 'branch', '--show-current') === branch;
  if (merging) {
    if (onBranch && journal.running?.before === head && journal.running.target === merging) {
      await git(dir, 'merge', '--abort'); journal.running = null; save(file, journal);
    } else {
      if (journal.warnedMerge !== merging) {
        wake?.add('draft-conflict', [], 'An unfinished update needs attention.', `Unowned MERGE_HEAD=${merging}; HEAD=${head}`);
        journal.warnedMerge = merging; save(file, journal);
      }
      refuse("Claude is still working on a change. Try again when it's done.", 'A merge not started by this server is in progress');
    }
  } else if (journal.running) {
    const parents = (await git(dir, 'show', '-s', '--format=%P', head)).split(' ');
    if (onBranch && parents.length === 2 && parents[0] === journal.running.before && parents[1] === journal.running.target) journal.completed.push(head);
    journal.running = null; save(file, journal);
  }
  return { file, journal };
}
export async function cleanDraft(dir, branch) {
  if (await git(dir, 'branch', '--show-current') !== branch) refuse('The saved design is not ready to publish. I’ve asked Claude to look.', 'Draft branch differs from configuration');
  if (await mergeHead(dir)) refuse("Claude is still working on a change. Try again when it's done.", 'Merge in progress');
  if (await git(dir, 'status', '--porcelain')) refuse("Claude is still working on a change. Try again when it's done.", 'Draft has uncommitted changes');
}
export async function syncDraft({ dir, branch, wake, fetch = true, journalPath, expectedHead }) {
  const { file, journal } = await recoverMerge({ dir, branch, wake, journalPath });
  await cleanDraft(dir, branch);
  const before = await git(dir, 'rev-parse', 'HEAD');
  if (expectedHead && before !== expectedHead) refuse('changed', 'The reviewed draft head changed');
  if (fetch) await git(dir, 'fetch', 'origin', 'main');
  const target = await git(dir, 'rev-parse', 'origin/main');
  if (!(await ancestor(dir, target, before))) {
    await cleanDraft(dir, branch);
    if (await git(dir, 'rev-parse', 'HEAD') !== before) refuse('changed', 'Draft head moved before merge');
    journal.running = { before, target, branch }; save(file, journal);
    try { await git(dir, 'merge', '--no-edit', target); }
    catch (e) {
      const merging = await mergeHead(dir);
      if (merging === target && await git(dir, 'rev-parse', 'HEAD') === before) await git(dir, 'merge', '--abort');
      journal.running = null; save(file, journal);
      wake?.add('draft-conflict', [], 'The latest changes need to be combined by hand. I’ve asked Claude to look.', e.message);
      refuse('The latest changes need attention. The working page has been kept.', e.message);
    }
    const head = await git(dir, 'rev-parse', 'HEAD');
    const parents = (await git(dir, 'show', '-s', '--format=%P', head)).split(' ');
    if (head !== target && (parents.length !== 2 || parents[0] !== before || parents[1] !== target)) refuse('changed', 'Draft moved during the server merge');
    if (head !== target) journal.completed.push(head);
    journal.running = null; save(file, journal);
    return head;
  }
  return before;
}
export async function designList(dir) {
  const out = await git(dir, 'log', '--no-merges', '--reverse', '--format=%H%x09%ct%x09%s', 'origin/main..HEAD');
  return out ? out.split('\n').map(l => { const [sha, at, ...title] = l.split('\t'); return { sha, title: title.join('\t'), at: Number(at) * 1000 }; }) : [];
}
// Construct the exact tree from the reviewed parent in a private index. A later
// commit can never leak into it, and moving the branch is compare-and-swap only.
export async function commitSelected({ dir, branch, beforeSha, changes, message, indexPath, onCommit }) {
  const env = { ...process.env, GIT_INDEX_FILE: indexPath };
  const run = async (...args) => (await exec('git', args, { cwd: dir, env, timeout: 30000 })).stdout.trim();
  if (await git(dir, 'rev-parse', 'HEAD') !== beforeSha) refuse('changed', 'Draft head moved before text commit');
  try {
    await run('read-tree', beforeSha);
    for (const change of changes) {
      if (fs.readFileSync(path.join(dir, change.file), 'utf8') !== change.after) refuse('changed', 'A transaction file changed during publishing');
    }
    for (const change of changes) {
      const temporary = indexPath + '.blob'; fs.writeFileSync(temporary, change.after);
      let blob;
      try { blob = await run('hash-object', '-w', temporary); } finally { fs.unlinkSync(temporary); }
      const mode = (await git(dir, 'ls-tree', beforeSha, '--', change.file)).split(' ')[0];
      if (!/^100[0-7]{3}$/.test(mode)) refuse('changed', 'Unsupported transaction file mode');
      await run('update-index', '--add', '--cacheinfo', `${mode},${blob},${change.file}`);
    }
    const tree = await run('write-tree');
    const sha = tree === await git(dir, 'rev-parse', beforeSha + '^{tree}') ? beforeSha : await run('commit-tree', tree, '-p', beforeSha, '-m', message);
    // Save the candidate before the CAS, allowing restart to identify either outcome.
    onCommit?.(sha);
    if (sha !== beforeSha) await git(dir, 'update-ref', `refs/heads/${branch}`, sha, beforeSha);
    if (await git(dir, 'rev-parse', 'HEAD') !== sha) refuse('changed', 'Draft head moved while committing');
    if (changes.length) await git(dir, 'restore', '--staged', '--source=' + sha, '--', ...changes.map(c => c.file));
    return sha;
  } catch (e) {
    if (await git(dir, 'rev-parse', 'HEAD') !== beforeSha && !e.detail) refuse('changed', e.message);
    throw e;
  } finally { if (fs.existsSync(indexPath)) fs.unlinkSync(indexPath); }
}
