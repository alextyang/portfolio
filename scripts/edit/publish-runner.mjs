// A detached supervisor for exactly one publishing command. It never starts before
// the server has durably saved its process identity and sent the go-ahead.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { processStart, endGroup } from './runtime.mjs';
let input = '', started = false;
process.stdin.on('data', b => { input += b; });
process.on('disconnect', () => { if (!started) process.exit(1); });
process.stdin.on('end', async () => {
  const config = JSON.parse(input);
  const startTime = await processStart(process.pid);
  if (!startTime) process.exit(1);
  process.send?.({ ready: true, startTime });
  process.once('message', message => {
    if (!message.go) process.exit(1);
    started = true;
    let stdout = '', stderr = '', finished = false;
    function record(result) {
      if (finished) return;
      finished = true;
      fs.writeFileSync(config.resultPath + '.tmp', JSON.stringify(result)); fs.renameSync(config.resultPath + '.tmp', config.resultPath);
    }
    const timer = setTimeout(() => { record({ ok: false, error: 'Publish command timed out', stderr }); endGroup(process.pid); }, Math.max(1, message.deadline - Date.now()));
    const child = spawn(config.command, [], { cwd: config.cwd, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdout.on('data', b => { if (Buffer.byteLength(stdout) + b.length > 4096) { record({ ok: false, error: 'Command output exceeded 4 KB', stderr }); endGroup(process.pid); } else stdout += b; });
    child.stderr.on('data', b => { stderr += b; if (stderr.length > 65536) stderr = stderr.slice(0, 32768) + '\n[diagnostic output truncated]\n' + stderr.slice(-32768); });
    child.stdin.on('error', () => {});
    child.on('error', e => { clearTimeout(timer); record({ ok: false, error: e.message, stderr }); process.exit(1); });
    child.on('close', code => { clearTimeout(timer); record({ ok: code === 0, stdout: stdout.trim(), stderr, error: code ? `Command exited ${code}` : undefined }); process.exit(code === 0 ? 0 : 1); });
    child.stdin.end(JSON.stringify(config.payload) + '\n');
  });
});
