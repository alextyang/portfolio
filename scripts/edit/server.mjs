#!/usr/bin/env node
import { editorPageName } from "../../components/edit/pageName.mjs";
// Local editable portfolio mirror server.
// Binds to 127.0.0.1:$PORT, answers /__edit/* itself, and proxies everything else
// to a `next start` child running an edit build (NEXT_PUBLIC_EDIT=1).

import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createWorkflow, syncDraft } from "./workflow.mjs";
import { ensureDependencies } from "./runtime.mjs";
import { ownerError } from "./owner-messages.mjs";

const execFileAsync = promisify(execFile);

export const SLOT_A = ".next-edit-a";
export const SLOT_B = ".next-edit-b";
const MAX_BODY_BYTES = 512 * 1024;
const DEFAULT_AUTO_UPDATE_INTERVAL_MS = 10 * 60 * 1000;

const PREPARING_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="refresh" content="2" />
  <title>Preparing the editor…</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 15px;
      color: #222;
      background: #fff;
    }
  </style>
</head>
<body>
  <p>Preparing the editor…</p>
</body>
</html>
`;

function parseArgs(argv) {
  const opts = {
    port: Number(process.env.PORT || 4321),
    appDir: process.cwd(),
    distDir: process.env.NEXT_DIST_DIR || "",
    dataDir: process.env.EDIT_DATA_DIR || path.join(os.homedir(), ".local", "share", "portfolio-edit"),
    editOrigin: process.env.EDIT_ORIGIN || "",
    autoUpdate: process.env.EDIT_AUTO_UPDATE === "1",
    autoUpdateIntervalMs: Number(process.env.EDIT_AUTO_UPDATE_INTERVAL_MS || DEFAULT_AUTO_UPDATE_INTERVAL_MS),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port" && argv[i + 1]) opts.port = Number(argv[++i]);
    else if (a === "--app-dir" && argv[i + 1]) opts.appDir = path.resolve(argv[++i]);
    else if (a === "--dist-dir" && argv[i + 1]) opts.distDir = argv[++i];
    else if (a === "--data-dir" && argv[i + 1]) opts.dataDir = path.resolve(argv[++i]);
    else if (a === "--origin" && argv[i + 1]) opts.editOrigin = argv[++i];
    else if (a === "--auto-update") opts.autoUpdate = true;
    else if (a === "--help" || a === "-h") {
      console.log("Usage: EDIT_DATA_DIR=DIR PORT=4321 [EDIT_ORIGIN=URL] node scripts/edit/server.mjs [--dist-dir DIR] [--auto-update]");
      process.exit(0);
    }
  }
  return opts;
}

function isInsideDir(candidate, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(candidate));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, filePath);
}

export function selectNextDistDir(activeDistDir) {
  return activeDistDir === SLOT_A ? SLOT_B : SLOT_A;
}

export function isUsableBuild(appDir, distDir) {
  if (!distDir) return false;
  const full = path.join(appDir, distDir);
  return fs.existsSync(path.join(full, "BUILD_ID")) && fs.existsSync(path.join(full, "routes-manifest.json"));
}

export function readCurrentBuild(currentPath) {
  try {
    if (!fs.existsSync(currentPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(currentPath, "utf8"));
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.commit === "string" &&
      parsed.commit.length > 0 &&
      typeof parsed.distDir === "string" &&
      parsed.distDir.length > 0
    ) {
      return { commit: parsed.commit, distDir: parsed.distDir };
    }
    return null;
  } catch {
    return null;
  }
}

export function writeCurrentBuild(currentPath, info) {
  writeJsonAtomic(currentPath, { commit: info.commit, distDir: info.distDir });
}

// Fail closed when an existing edits.json cannot be read or validated.
export function loadEditsStrict(editsPath) {
  if (!fs.existsSync(editsPath)) {
    return { ok: true, store: { version: 1, edits: {} }, error: "" };
  }
  try {
    const raw = fs.readFileSync(editsPath, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, store: null, error: "edits.json root must be a JSON object" };
    }
    if (!parsed.edits || typeof parsed.edits !== "object" || Array.isArray(parsed.edits)) {
      return { ok: false, store: null, error: "edits.json must contain an edits object" };
    }
    for (const [key, rec] of Object.entries(parsed.edits)) {
      if (
        !rec ||
        typeof rec !== "object" ||
        Array.isArray(rec) ||
        typeof rec.page !== "string" ||
        typeof rec.id !== "string" ||
        typeof rec.value !== "string"
      ) {
        return { ok: false, store: null, error: `Invalid edit record at "${key}"` };
      }
    }
    return { ok: true, store: { version: 1, edits: parsed.edits }, error: "" };
  } catch (err) {
    return { ok: false, store: null, error: err instanceof Error ? err.message : String(err) };
  }
}

export function buildAllowedOrigins({ port, editOrigin = "" }) {
  const allowed = new Set([`http://localhost:${port}`, `http://127.0.0.1:${port}`]);
  if (editOrigin) {
    const parsed = new URL(editOrigin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Invalid EDIT_ORIGIN protocol: ${editOrigin}`);
    }
    allowed.add(parsed.origin);
  }
  return allowed;
}

export function isAllowedOrigin(req, allowedOrigins) {
  const secFetchSite = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return false;
  }
  const origin = req.headers.origin;
  return typeof origin === "string" && allowedOrigins.has(origin);
}

// Build candidate next edits using LWW timestamps and persistent deleted tombstones.
export function mergeStoreEdits(currentEdits, body, { activeCommit, now = Date.now() }) {
  const nextEdits = { ...currentEdits };
  const historyLines = [];

  if (Array.isArray(body?.edits)) {
    for (const rec of body.edits) {
      if (!rec || typeof rec.page !== "string" || typeof rec.id !== "string" || typeof rec.value !== "string") {
        continue;
      }
      const page = editorPageName(rec.page);
      const key = `${page}::${rec.id}`;
      const existing = nextEdits[key];
      const incomingTs = typeof rec.updatedAt === "number" && Number.isFinite(rec.updatedAt) ? rec.updatedAt : now;
      const existingTs = typeof existing?.updatedAt === "number" ? existing.updatedAt : -1;
      const incomingDeleted = Boolean(rec.deleted);

      const isNewer =
        !existing ||
        incomingTs > existingTs ||
        (incomingTs === existingTs &&
          (incomingDeleted !== Boolean(existing.deleted) || rec.value !== existing.value || rec.original !== existing.original));

      if (!isNewer) continue;
      // A display-label refresh cannot create a new content revision.
      if (existing && rec.label !== existing.label && rec.value === existing.value &&
          rec.original === existing.original && incomingDeleted === Boolean(existing.deleted) &&
          rec.reason === existing.reason) continue;

      const nextRec = {
        ...rec,
        page,
        deleted: incomingDeleted ? true : undefined,
        commit: rec.commit || activeCommit,
        updatedAt: incomingTs,
      };
      if (!incomingDeleted) delete nextRec.deleted;
      nextEdits[key] = nextRec;
      historyLines.push({
        ts: now,
        action: incomingDeleted ? "delete" : "set",
        key,
        ...nextRec,
      });
    }
  }

  // Legacy deletes payload support: convert to tombstone records.
  if (Array.isArray(body?.deletes)) {
    for (const item of body.deletes) {
      const key = typeof item === "string" ? item : item?.key;
      const delTs = typeof item === "object" && typeof item?.updatedAt === "number" ? item.updatedAt : now;
      if (typeof key !== "string") continue;
      const existing = nextEdits[key];
      if (!existing) continue;
      const existingTs = typeof existing.updatedAt === "number" ? existing.updatedAt : -1;
      if (delTs < existingTs) continue;
      if (existing.deleted && delTs === existingTs) continue;
      const tombstone = {
        ...existing,
        value: existing.original ?? existing.value,
        deleted: true,
        ...(typeof item === "object" && item?.reason !== undefined ? { reason: item.reason } : {}),
        commit: activeCommit,
        updatedAt: delTs,
      };
      nextEdits[key] = tombstone;
      historyLines.push({ ts: now, action: "delete", key, ...tombstone });
    }
  }

  return { nextEdits, historyLines };
}

// Reconciliation reports carry exact record updatedAt and only tombstone matching revisions.
export function applyReportToStore(currentEdits, body, { activeCommit, now = Date.now() }) {
  const nextEdits = { ...currentEdits };
  const historyLines = [];
  const droppedKeys = [];

  if (Array.isArray(body?.dropped)) {
    for (const item of body.dropped) {
      if (!item || typeof item !== "object" || typeof item.key !== "string" || typeof item.updatedAt !== "number") {
        continue;
      }
      const existing = nextEdits[item.key];
      if (!existing || existing.deleted) continue;
      if (existing.updatedAt !== item.updatedAt) continue;

      const tombstone = {
        ...existing,
        value: existing.original ?? existing.value,
        deleted: true,
        reason: "applied-upstream",
        commit: activeCommit,
        updatedAt: Math.max(now, existing.updatedAt + 1),
      };
      nextEdits[item.key] = tombstone;
      droppedKeys.push(item.key);
      historyLines.push({
        ts: now,
        action: "applied-upstream",
        key: item.key,
        page: existing.page,
        id: existing.id,
        value: existing.value,
        updatedAt: tombstone.updatedAt,
        commit: activeCommit,
      });
    }
  }

  return { nextEdits, historyLines, droppedKeys };
}

function appendHistory(historyPath, lines) {
  if (lines.length === 0) return;
  fs.mkdirSync(path.dirname(historyPath), { recursive: true });
  fs.appendFileSync(historyPath, lines.map((l) => JSON.stringify(l)).join("\n") + "\n", "utf8");
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const ct = String(req.headers["content-type"] || "").toLowerCase();
    if (!ct.startsWith("application/json")) {
      reject(Object.assign(new Error("Expected application/json"), { statusCode: 415 }));
      return;
    }
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Payload too large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("Invalid JSON"), { statusCode: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

export function createEditApiHandler({
  editsPath,
  historyPath,
  allowedOrigins,
  getMeta,
  saveFn = writeJsonAtomic,
  appendHistoryFn = appendHistory,
  workflowOptions,
}) {
  let storeState = loadEditsStrict(editsPath);
  if (!storeState.ok) {
    console.error(`[edit-server] Refusing to overwrite invalid edits.json (${editsPath}): ${storeState.error}`);
  }

  function ensureStoreReady() {
    if (storeState.ok) return true;
    const retry = loadEditsStrict(editsPath);
    if (retry.ok) {
      storeState = retry;
      console.log("[edit-server] Recovered valid edits.json from disk.");
      return true;
    }
    storeState = retry;
    return false;
  }

  function reconcileEdits(dropped, activeCommit = getMeta().commit) {
    if (!Array.isArray(dropped) || dropped.length === 0 || !ensureStoreReady()) return [];
    const { nextEdits, historyLines, droppedKeys } = applyReportToStore(
      storeState.store.edits,
      { dropped },
      { activeCommit },
    );
    if (historyLines.length > 0) {
      saveFn(editsPath, { version: 1, edits: nextEdits });
      appendHistoryFn(historyPath, historyLines);
      storeState.store = { version: 1, edits: nextEdits };
      for (const key of droppedKeys) {
        console.log(`[edit-server] Tombstoned upstream-applied edit: ${key}`);
      }
    }
    return droppedKeys;
  }

  const workflow = createWorkflow({
    dataDir: path.dirname(editsPath), editsPath, appDir: process.cwd(), getMeta,
    getEdits: () => { if (!ensureStoreReady()) throw Object.assign(new Error(`edits.json unreadable: ${storeState.error}`), { statusCode: 503 }); return storeState.store.edits; },
    setEdits: (body) => {
      if (!ensureStoreReady()) throw Object.assign(new Error(`edits.json unreadable: ${storeState.error}`), { statusCode: 503 });
      const { nextEdits, historyLines } = mergeStoreEdits(storeState.store.edits, workflow.normalizeEdits(body), { activeCommit: getMeta().commit });
      if (historyLines.length) { saveFn(editsPath, { version: 1, edits: nextEdits }); appendHistoryFn(historyPath, historyLines); storeState.store = { version: 1, edits: nextEdits }; }
    },
    reconcileEdits,
    requestUpdate: async () => {}, env: {}, ...workflowOptions,
  });
  const handler = async function handleEditApi(req, res, reqUrl) {
    const meta = getMeta();

    if (req.method === "GET" && reqUrl.pathname === "/__edit/health") {
      ensureStoreReady();
      sendJson(res, 200, {
        ok: Boolean(meta.ready && storeState.ok),
        ready: meta.ready,
        storeOk: storeState.ok,
        storeError: storeState.ok ? null : storeState.error,
        commit: meta.commit,
        distDir: meta.distDir,
        updating: meta.updating,
        lastFailedCommit: meta.lastFailedCommit || null,
        ...workflow.health(),
      });
      return;
    }

    if (req.method === "GET" && reqUrl.pathname === "/__edit/edits") {
      if (!ensureStoreReady()) {
        sendJson(res, 503, { ok: false, error: `edits.json unreadable or invalid: ${storeState.error}` });
        return;
      }
      await workflow.reconcilePublished(meta.commit);
      const pageFilter = reqUrl.searchParams.get("page");
      const edits = pageFilter
        ? Object.fromEntries(Object.entries(storeState.store.edits).filter(([k]) => k.startsWith(`${pageFilter}::`)))
        : storeState.store.edits;
      const deployingSources = await workflow.deployingSources(meta.commit);
      const filteredSources = pageFilter
        ? Object.fromEntries(Object.entries(deployingSources).filter(([k]) => k.startsWith(`${pageFilter}::`)))
        : deployingSources;
      sendJson(res, 200, {
        commit: meta.commit,
        edits,
        ...(Object.keys(filteredSources).length > 0 ? { deployingSources: filteredSources } : {}),
      });
      return;
    }

    if (req.method === "POST" && reqUrl.pathname === "/__edit/edits") {
      if (!isAllowedOrigin(req, allowedOrigins)) {
        sendJson(res, 403, { ok: false, error: "Origin not allowed" });
        return;
      }
      if (!ensureStoreReady()) {
        sendJson(res, 503, { ok: false, error: `edits.json unreadable or invalid: ${storeState.error}` });
        return;
      }
      try {
        await workflow.reconcilePublished(meta.commit);
        const body = await readJsonBody(req);
        const { nextEdits, historyLines } = mergeStoreEdits(storeState.store.edits, workflow.normalizeEdits(body), {
          activeCommit: meta.commit,
        });
        if (historyLines.length > 0) {
          saveFn(editsPath, { version: 1, edits: nextEdits });
          appendHistoryFn(historyPath, historyLines);
          storeState.store = { version: 1, edits: nextEdits };
        }
        const deployingSources = await workflow.deployingSources(meta.commit);
        sendJson(res, 200, {
          ok: true,
          commit: meta.commit,
          edits: storeState.store.edits,
          ...(Object.keys(deployingSources).length > 0 ? { deployingSources } : {}),
        });
      } catch (err) {
        const fields = ownerError(err); sendJson(res, err.statusCode || 500, { ok: false, error: fields.message, ...fields });
      }
      return;
    }

    if (req.method === "POST" && reqUrl.pathname === "/__edit/report") {
      if (!isAllowedOrigin(req, allowedOrigins)) {
        sendJson(res, 403, { ok: false, error: "Origin not allowed" });
        return;
      }
      if (!ensureStoreReady()) {
        sendJson(res, 503, { ok: false, error: `edits.json unreadable or invalid: ${storeState.error}` });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const { nextEdits, historyLines, droppedKeys } = applyReportToStore(storeState.store.edits, body, {
          activeCommit: meta.commit,
        });

        if (Array.isArray(body?.stale)) {
          for (const item of body.stale) {
            if (!item?.key) continue;
            console.log(`[edit-server] Kept unapplied edit ${item.key}: ${item.reason || "original changed"}`);
          }
        }

        if (historyLines.length > 0) {
          saveFn(editsPath, { version: 1, edits: nextEdits });
          appendHistoryFn(historyPath, historyLines);
          storeState.store = { version: 1, edits: nextEdits };
          for (const key of droppedKeys) {
            console.log(`[edit-server] Tombstoned upstream-applied edit: ${key}`);
          }
        }

        sendJson(res, 200, { ok: true, dropped: droppedKeys });
      } catch (err) {
        const fields = ownerError(err); sendJson(res, err.statusCode || 500, { ok: false, error: fields.message, ...fields });
      }
      return;
    }

    try {
      let body;
      if (req.method !== "GET") {
        if (!isAllowedOrigin(req, allowedOrigins)) { sendJson(res, 403, { error: "Origin not allowed" }); return; }
        body = await readJsonBody(req);
      }
      const result = await workflow.route(req, reqUrl, body);
      if (result !== null) { const { statusCode = 200, ...payload } = result; sendJson(res, statusCode, payload); return; }
      sendJson(res, 404, { ok: false, error: "Not found" });
    } catch (err) { const fields = ownerError(err); sendJson(res, err.statusCode || 500, { error: err.message === "changed" ? "changed" : fields.message, ...fields }); }
  };
  handler.workflow = workflow;
  return handler;
}

async function gitHead(cwd) {
  try {
    const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], { cwd, timeout: 10_000 });
    return stdout.trim();
  } catch {
    return "local";
  }
}

async function hasTrackedChanges(cwd) {
  const { stdout } = await execFileAsync("git", ["status", "--porcelain", "--untracked-files=no"], {
    cwd,
    timeout: 10_000,
  });
  return stdout.trim().length > 0;
}

function waitForHttpReady(port, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get({ host: "127.0.0.1", port, path: "/", timeout: 2000 }, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
        } else if (Date.now() < deadline) {
          setTimeout(attempt, 250);
        } else {
          reject(new Error(`Next child returned ${res.statusCode}`));
        }
      });
      req.on("error", () => {
        if (Date.now() < deadline) setTimeout(attempt, 250);
        else reject(new Error("Timed out waiting for Next child"));
      });
    };
    attempt();
  });
}

function spawnNextChild({ cwd, distDir, port }) {
  const nextBin = path.join(cwd, "node_modules", ".bin", "next");
  const child = spawn(nextBin, ["start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd,
    env: {
      ...process.env,
      NODE_ENV: "production",
      NEXT_PUBLIC_EDIT: "1",
      NEXT_DIST_DIR: distDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => process.stdout.write(`[next:${port}] ${d}`));
  child.stderr.on("data", (d) => process.stderr.write(`[next:${port}] ${d}`));
  return child;
}

function stopChild(child) {
  if (!child || child.killed || child.exitCode !== null) return;
  child.kill("SIGTERM");
  const timer = setTimeout(() => {
    if (child.exitCode === null) child.kill("SIGKILL");
  }, 5000);
  timer.unref();
}

function runCommand(cmd, args, { cwd, env, onSpawn }) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    onSpawn?.(child);
    let stderr = "";
    child.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(" ")} failed (code=${code}, signal=${signal}): ${stderr.slice(-800)}`));
    });
  });
}

async function runEditBuild({ cwd, distDir, commit, onSpawn }) {
  const distPath = path.join(cwd, distDir);
  fs.rmSync(distPath, { recursive: true, force: true });

  // Next.js writes distDir/types into tsconfig.json during build; restore it afterward so git stays clean.
  const tsconfigPath = path.join(cwd, "tsconfig.json");
  const prevTsconfig = fs.existsSync(tsconfigPath) ? fs.readFileSync(tsconfigPath, "utf8") : null;

  try {
    const nextBin = path.join(cwd, "node_modules", ".bin", "next");
    await runCommand(nextBin, ["build"], {
      cwd,
      env: {
        ...process.env,
        NODE_ENV: "production",
        NEXT_PUBLIC_EDIT: "1",
        NEXT_PUBLIC_EDIT_COMMIT: commit,
        NEXT_DIST_DIR: distDir,
      },
      onSpawn,
    });
  } finally {
    if (prevTsconfig !== null && fs.existsSync(tsconfigPath)) {
      const afterTsconfig = fs.readFileSync(tsconfigPath, "utf8");
      if (afterTsconfig !== prevTsconfig) {
        fs.writeFileSync(tsconfigPath, prevTsconfig, "utf8");
      }
    }
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const draftDir = process.env.EDIT_DRAFT_DIR, draftBranch = process.env.EDIT_DRAFT_BRANCH;
  if (Boolean(draftDir) !== Boolean(draftBranch)) throw new Error("Set both EDIT_DRAFT_DIR and EDIT_DRAFT_BRANCH");
  if (draftDir) { opts.appDir = path.resolve(draftDir); opts.autoUpdate = true; }
  if (isInsideDir(opts.dataDir, opts.appDir)) {
    console.error(`[edit-server] Refusing EDIT_DATA_DIR inside repo (${opts.dataDir}). Set EDIT_DATA_DIR outside the repo.`);
    process.exit(1);
  }
  fs.mkdirSync(opts.dataDir, { recursive: true });

  const allowedOrigins = buildAllowedOrigins({ port: opts.port, editOrigin: opts.editOrigin });
  const editsPath = path.join(opts.dataDir, "edits.json");
  const historyPath = path.join(opts.dataDir, "history.jsonl");
  const currentPath = path.join(opts.dataDir, "current.json");

  let activeCommit = "";
  let activeDistDir = "";
  let activePort = 0;
  let activeChild = null;
  let activeBuildChild = null;
  let updating = false;
  let lastCheckAt = 0;
  let lastActivityAt = Date.now();
  let lastFailedCommit = "";
  let updateError = "";
  let updateDetail = "";
  let updateRequested = false;
  let workflow;

  // Pick initial usable build without rebuilding unnecessarily.
  const savedCurrent = readCurrentBuild(currentPath);
  if (opts.distDir && isUsableBuild(opts.appDir, opts.distDir)) {
    activeDistDir = opts.distDir;
    activeCommit = process.env.NEXT_PUBLIC_EDIT_COMMIT || (await gitHead(opts.appDir));
  } else if (savedCurrent && isUsableBuild(opts.appDir, savedCurrent.distDir)) {
    activeDistDir = savedCurrent.distDir;
    activeCommit = savedCurrent.commit;
  } else {
    for (const candidate of [SLOT_A, SLOT_B, ".next-edit"]) {
      if (isUsableBuild(opts.appDir, candidate)) {
        activeDistDir = candidate;
        activeCommit = process.env.NEXT_PUBLIC_EDIT_COMMIT || (await gitHead(opts.appDir));
        break;
      }
    }
  }

  async function startAndSwitch({ distDir, commit }) {
    const nextPort = await findFreePort();
    const nextChild = spawnNextChild({ cwd: opts.appDir, distDir, port: nextPort });
    try {
      await waitForHttpReady(nextPort);
    } catch (err) {
      stopChild(nextChild);
      throw err;
    }
    await workflow?.reconcilePublished(commit);
    const prevChild = activeChild;
    activeChild = nextChild;
    activePort = nextPort;
    activeDistDir = distDir;
    activeCommit = commit;
    lastFailedCommit = "";
    writeCurrentBuild(currentPath, { commit: activeCommit, distDir: activeDistDir });
    stopChild(prevChild);
    console.log(`[edit-server] Serving ${activeCommit.slice(0, 8)} (${activeDistDir}) on 127.0.0.1:${activePort}`);
  }

  async function maybeInstallDeps() {
    await ensureDependencies({ cwd: opts.appDir, dataDir: opts.dataDir, install: async () => {
      await runCommand("npm", ["ci"], { cwd: opts.appDir, env: process.env, onSpawn: c => { activeBuildChild = c; } });
      activeBuildChild = null;
    } });
  }

  async function buildInitial() {
    if (updating) return;
    updating = true;
    let targetSha = "";
    try {
      targetSha = await gitHead(opts.appDir);
      if (draftDir) {
        targetSha = await syncDraft({ dir: opts.appDir, branch: draftBranch, wake: workflow?.wake, journalPath: path.join(opts.dataDir, "draft-merge.json") });
        await maybeInstallDeps();
      } else if (opts.autoUpdate && !(await hasTrackedChanges(opts.appDir))) {
        await execFileAsync("git", ["fetch", "origin", "main"], { cwd: opts.appDir, timeout: 30_000 });
        const { stdout } = await execFileAsync("git", ["rev-parse", "origin/main"], { cwd: opts.appDir, timeout: 10_000 });
        targetSha = stdout.trim() || targetSha;
        await execFileAsync("git", ["checkout", "--detach", "origin/main"], { cwd: opts.appDir, timeout: 15_000 });
        await maybeInstallDeps();
      }
      const distDir = SLOT_A;
      console.log(`[edit-server] Building initial editor (${targetSha.slice(0, 8)}) into ${distDir}...`);
      await runEditBuild({
        cwd: opts.appDir,
        distDir,
        commit: targetSha,
        onSpawn: (c) => {
          activeBuildChild = c;
        },
      });
      activeBuildChild = null;
      await startAndSwitch({ distDir, commit: targetSha });
    } catch (err) {
      activeBuildChild = null;
      if (targetSha) lastFailedCommit = targetSha;
      ({ message: updateError, detail: updateDetail } = ownerError(err, { update: true }));
      console.error("[edit-server] Initial build failed:", err.message);
    } finally {
      updating = false;
      if (updateRequested) { updateRequested = false; void maybeAutoUpdate({ force: true }); }
    }
  }

  async function maybeAutoUpdate({ force = false } = {}) {
    if ((!opts.autoUpdate && !force) || updating || (workflow?.busy() && workflow.publishPhase() !== "deploying")) return;
    const now = Date.now();
    if (!force && now - lastCheckAt < opts.autoUpdateIntervalMs) return;
    lastCheckAt = now;
    updating = true;
    updateError = ""; updateDetail = "";

    let targetSha = "";
    try {
      if (!draftDir && await hasTrackedChanges(opts.appDir)) {
        updateError = "Claude is still working on a change. Try again when it's done.";
        updateDetail = "Tracked files have local changes";
        console.log("[edit-server] Skipping auto-update: tracked files have local changes.");
        return;
      }
      if (draftDir) targetSha = await syncDraft({ dir: opts.appDir, branch: draftBranch, wake: workflow?.wake, journalPath: path.join(opts.dataDir, "draft-merge.json") });
      else {
        await execFileAsync("git", ["fetch", "origin", "main"], { cwd: opts.appDir, timeout: 30_000 });
        const { stdout } = await execFileAsync("git", ["rev-parse", "origin/main"], { cwd: opts.appDir, timeout: 10_000 });
        targetSha = stdout.trim();
      }
      if (!targetSha || targetSha === activeCommit) return;
      if (targetSha === lastFailedCommit && !force) return;

      const nextDist = selectNextDistDir(activeDistDir);
      console.log(`[edit-server] origin/main moved to ${targetSha.slice(0, 8)}; updating in place into ${nextDist}...`);

      if (!draftDir) await execFileAsync("git", ["checkout", "--detach", "origin/main"], { cwd: opts.appDir, timeout: 15_000 });
      await maybeInstallDeps();

      await runEditBuild({
        cwd: opts.appDir,
        distDir: nextDist,
        commit: targetSha,
        onSpawn: (c) => {
          activeBuildChild = c;
        },
      });
      activeBuildChild = null;

      await startAndSwitch({ distDir: nextDist, commit: targetSha });
    } catch (err) {
      activeBuildChild = null;
      if (targetSha) lastFailedCommit = targetSha;
      ({ message: updateError, detail: updateDetail } = ownerError(err, { update: true }));
      console.error("[edit-server] Auto-update failed; keeping existing build:", err.message);
    } finally {
      updating = false;
      if (updateRequested) { updateRequested = false; void maybeAutoUpdate({ force: true }); }
    }
  }

  if (activeDistDir) {
    await startAndSwitch({ distDir: activeDistDir, commit: activeCommit });
  }

  const handleEditApi = createEditApiHandler({
    editsPath,
    historyPath,
    allowedOrigins,
    getMeta: () => ({
      ready: Boolean(activeChild),
      commit: activeCommit || "building",
      distDir: activeDistDir || SLOT_A,
      updating,
      lastFailedCommit, updateError, updateDetail,
    }),
    workflowOptions: { appDir: opts.appDir, env: process.env, requestUpdate: () => { if (updating) { updateRequested = true; return; } return maybeAutoUpdate({ force: true }); } },
  });
  workflow = handleEditApi.workflow;
  if (activeCommit) {
    await workflow.reconcilePublished(activeCommit);
  }

  const server = http.createServer(async (req, res) => {
    lastActivityAt = Date.now();
    if (opts.autoUpdate && Date.now() - lastCheckAt >= opts.autoUpdateIntervalMs) {
      void maybeAutoUpdate();
    }

    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);

    if (reqUrl.pathname.startsWith("/__edit/")) {
      await handleEditApi(req, res, reqUrl);
      return;
    }

    if (!activeChild) {
      res.writeHead(503, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Retry-After": "2",
      });
      res.end(PREPARING_HTML);
      return;
    }

    const proxyReq = http.request(
      {
        host: "127.0.0.1",
        port: activePort,
        method: req.method,
        path: req.url,
        headers: {
          ...req.headers,
          host: `127.0.0.1:${activePort}`,
        },
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
        proxyRes.pipe(res);
      },
    );

    proxyReq.on("error", (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      }
      res.end(`Upstream error: ${err.message}`);
    });

    req.pipe(proxyReq);
  });

  const shutdown = () => {
    server.close();
    workflow.close();
    stopChild(activeBuildChild);
    stopChild(activeChild);
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  server.listen(opts.port, "127.0.0.1", () => {
    console.log(`[edit-server] Listening on http://127.0.0.1:${opts.port} (dataDir=${opts.dataDir})`);
    void workflow.recovery.then(() => {
      if (!activeChild) void buildInitial();
      else if (opts.autoUpdate) void maybeAutoUpdate({ force: true });
    });
    if (opts.autoUpdate) {
      const pollMs = Math.min(60_000, Math.max(1000, Math.floor(opts.autoUpdateIntervalMs / 2)));
      const interval = setInterval(() => {
        if (Date.now() - lastActivityAt <= opts.autoUpdateIntervalMs * 2) {
          void maybeAutoUpdate();
        }
      }, pollMs);
      interval.unref();
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error("[edit-server] Fatal:", err);
    process.exit(1);
  });
}
