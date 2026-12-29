import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
const exec = promisify(execFile);
export async function processStart(pid) {
  try { const line = (await exec('ps', ['-o', 'lstart=,stat=', '-p', String(pid)])).stdout.trim(); return /\sZ\S*$/.test(line) ? '' : line.replace(/\s+\S+$/, ''); } catch { return ''; }
}
export async function groupAlive(identity) {
  const start = await processStart(identity.pid);
  if (start) return start === identity.startTime;
  try { return (await exec('ps', ['-axo', 'pgid=,stat='])).stdout.split('\n').some(line => { const [group, status] = line.trim().split(/\s+/); return Number(group) === identity.pid && !status?.startsWith('Z'); }); } catch { return false; }
}
export function endGroup(pid, signal = 'SIGKILL') {
  try { process.kill(-pid, signal); return true; }
  catch (e) {
    // macOS can report EPERM for a group that exited before Node observed close.
    // Recovery still waits for groupAlive to become false before it may roll back.
    if (e.code === 'ESRCH' || e.code === 'EPERM') return false;
    throw e;
  }
}
// stdin holds all input. Every caller gets a bounded stdout and diagnostic stderr.
export function executable(command, payload, { cwd, timeout = 600000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [], { cwd, detached: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', failure;
    const stop = message => { failure = new Error(message); endGroup(child.pid); };
    const timer = setTimeout(() => stop('Command timed out'), timeout);
    child.stdout.on('data', b => { if (Buffer.byteLength(stdout) + b.length > 4096) stop('Command output exceeded 4 KB'); else stdout += b; });
    child.stderr.on('data', b => { stderr += b; if (stderr.length > 65536) stderr = stderr.slice(0, 32768) + '\n[diagnostic output truncated]\n' + stderr.slice(-32768); });
    child.stdin.on('error', () => {});
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('close', code => { clearTimeout(timer); if (!failure && code === 0) resolve(stdout.trim()); else reject(Object.assign(failure || new Error(stderr.trim() || `Command exited ${code}`), { stderr })); });
    child.stdin.end(JSON.stringify(payload) + '\n');
  });
}
// The runner waits for an IPC go-ahead. Its identity is durable before it can publish.
export function managedExecutable(command, payload, { cwd, timeout = 600000, resultPath, onIdentity }) {
  return new Promise((resolve, reject) => {
    const runner = spawn(process.execPath, [fileURLToPath(new URL('./publish-runner.mjs', import.meta.url))], { cwd, detached: true, stdio: ['pipe', 'ignore', 'pipe', 'ipc'] });
    let identity, error = '';
    runner.stderr.on('data', b => { error = (error + b).slice(-4096); });
    runner.on('error', reject);
    runner.on('message', async message => {
      if (message.ready) {
        identity = { pid: runner.pid, startTime: message.startTime, deadline: Date.now() + timeout, resultPath };
        try { onIdentity(identity); runner.send({ go: true, deadline: identity.deadline }); }
        catch (e) { endGroup(runner.pid); reject(e); }
      }
    });
    runner.on('close', async () => {
      try {
        if (!identity) throw new Error(error || 'Publish command did not start');
        await waitForManaged(identity);
        const result = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
        if (!result.ok) throw Object.assign(new Error(result.stderr || result.error || 'Publish command failed'), { stderr: result.stderr });
        resolve(result.stdout || '');
      } catch (e) { reject(e); }
    });
    runner.stdin.end(JSON.stringify({ command, payload, cwd, resultPath }) + '\n');
  });
}
export async function waitForManaged(identity) {
  while (await groupAlive(identity)) {
    if (Date.now() >= identity.deadline) {
      // Identity is checked before every group signal, so a reused pid is left alone.
      if (await groupAlive(identity)) endGroup(identity.pid);
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}
export function installedHashPath(dataDir, cwd) {
  // One install marker per checkout, not per branch or running build slot.
  return path.join(dataDir, 'installed-' + Buffer.from(path.resolve(cwd)).toString('base64url') + '.json');
}
export async function ensureDependencies({ cwd, dataDir, install }) {
  const file = installedHashPath(dataDir, cwd);
  const lock = fs.readFileSync(path.join(cwd, 'package-lock.json'));
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256').update(lock).digest('hex');
  let previous;
  try { previous = JSON.parse(fs.readFileSync(file, 'utf8')).hash; } catch { /* A missing marker requires a successful install. */ }
  if (previous === hash && fs.existsSync(path.join(cwd, 'node_modules'))) return false;
  await install();
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify({ hash })); fs.renameSync(file + '.tmp', file);
  return true;
}
