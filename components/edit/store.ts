"use client";

import { editorPageName } from "./pageName.mjs";
import type { BlockCaret, EditRecord, RevealState } from "./markdown";

function editStorageKey(page: string, id: string): string {
  return `${editorPageName(page)}::${id}`;
}

export type SaveStatus = "saved" | "saving" | "retrying";

export interface HistoryEntry {
  id: string;
  page: string;
  editKey: string;
  before: EditRecord | null;
  after: EditRecord | null;
  superseded?: EditRecord[];
  beforeCaret?: BlockCaret;
  afterCaret?: BlockCaret;
  reveal?: RevealState;
  timestamp: number;
  groupKey?: string;
}

interface PageHistory {
  undo: HistoryEntry[];
  redo: HistoryEntry[];
}

const PENDING_PREFIX = "portfolio-edit-pending:v2:";
const LEGACY_PENDING_KEY = "portfolio-edit-pending:v1";
const HISTORY_PREFIX = "portfolio-edit-history:v1:";
const MAX_HISTORY = 200;
const AUTOSAVE_DEBOUNCE_MS = 400;
const GROUP_PAUSE_MS = 700;
const RETRY_DELAYS_MS = [1000, 2000, 3000, 5000];

declare global {
  interface Window {
    __EDIT_PREFETCH__?: Promise<{
      commit?: string;
      edits?: Record<string, EditRecord>;
      deployingSources?: Record<string, string[]>;
      ok?: boolean;
    } | null>;
  }
}

export const BUILD_COMMIT = process.env.NEXT_PUBLIC_EDIT_COMMIT || "local";

// Pure LWW merge rule used by both store and tests: newest updatedAt wins everywhere
// (including deleted tombstones; a tie keeps the incoming write).
export function mergeEditRecords(
  base: Record<string, EditRecord>,
  incoming: Record<string, EditRecord>,
): { merged: Record<string, EditRecord>; changedKeys: string[] } {
  const merged: Record<string, EditRecord> = { ...base };
  const changedKeys: string[] = [];
  for (const [key, rec] of Object.entries(incoming)) {
    const cur = merged[key];
    if (!cur || rec.updatedAt > cur.updatedAt) {
      merged[key] = rec;
      if (
        !cur ||
        Boolean(cur.deleted) !== Boolean(rec.deleted) ||
        cur.value !== rec.value ||
        cur.original !== rec.original
      ) {
        changedKeys.push(key);
      }
    }
  }
  return { merged, changedKeys };
}

function makeTabId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function readPendingBucket(storage: Storage, key: string): Record<string, EditRecord> {
  try {
    const raw = storage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    // Support legacy v1 { upsert, deletes } format on upgrade.
    if (key === LEGACY_PENDING_KEY) {
      const legacy = parsed as { upsert?: Record<string, EditRecord>; deletes?: Record<string, number> };
      return legacy.upsert && typeof legacy.upsert === "object" ? legacy.upsert : {};
    }
    return parsed as Record<string, EditRecord>;
  } catch {
    return {};
  }
}

function writePendingBucket(storage: Storage, key: string, records: Record<string, EditRecord>) {
  try {
    if (Object.keys(records).length === 0) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(records));
  } catch {
    // Ignore quota/private-mode errors.
  }
}

function readHistory(page: string): PageHistory {
  page = editorPageName(page);
  try {
    const raw = localStorage.getItem(HISTORY_PREFIX + page);
    if (!raw) return { undo: [], redo: [] };
    const parsed = JSON.parse(raw) as Partial<PageHistory>;
    return {
      undo: Array.isArray(parsed?.undo) ? parsed.undo : [],
      redo: Array.isArray(parsed?.redo) ? parsed.redo : [],
    };
  } catch {
    return { undo: [], redo: [] };
  }
}

function writeHistory(page: string, history: PageHistory) {
  page = editorPageName(page);
  try {
    localStorage.setItem(HISTORY_PREFIX + page, JSON.stringify(history));
  } catch {
    // Ignore storage errors.
  }
}

type Listener = () => void;
type RemoteUpdateListener = (changedKeys: string[]) => void;

export class EditStore {
  private readonly tabKey: string;
  private readonly storage: Storage | null;
  private edits: Record<string, EditRecord> = {};
  private pending: Record<string, EditRecord> = {};
  // Tracks records adopted from other tabs' backup keys so each key is cleaned only after server confirmation.
  private adoptedSources = new Map<string, { storageKey: string; updatedAt: number }[]>();
  private historyByPage = new Map<string, PageHistory>();
  private unfittedByPage = new Map<string, EditRecord[]>();
  private status: SaveStatus = "saved";
  private debounceTimer: number | null = null;
  private retryTimer: number | null = null;
  private retryCount = 0;
  private inFlight = false;
  private flushAgain = false;
  private listeners = new Set<Listener>();
  private remoteListeners = new Set<RemoteUpdateListener>();
  private serverCommit = BUILD_COMMIT;
  private deployingSources: Record<string, string[]> = {};
  private initialized = false;

  constructor(opts?: { storage?: Storage; tabId?: string }) {
    this.storage = opts?.storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    this.tabKey = PENDING_PREFIX + (opts?.tabId ?? makeTabId());
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onRemoteUpdate(fn: RemoteUpdateListener): () => void {
    this.remoteListeners.add(fn);
    return () => this.remoteListeners.delete(fn);
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }

  private emitRemote(changedKeys: string[]) {
    if (changedKeys.length > 0) {
      for (const fn of this.remoteListeners) fn(changedKeys);
    }
  }

  getStatus(): SaveStatus {
    return this.status;
  }

  getCommit(): string {
    return this.serverCommit || BUILD_COMMIT;
  }

  hasPendingEdits(): boolean {
    return this.hasPending();
  }

  getTabKey(): string {
    return this.tabKey;
  }

  // Returns only active (non-deleted) edits for `page`.
  getEditsForPage(page: string): EditRecord[] {
    page = editorPageName(page);
    const prefix = `${page}::`;
    return Object.entries(this.edits)
      .filter(([k, v]) => k.startsWith(prefix) && !v.deleted)
      .map(([, v]) => v);
  }

  // Returns active (non-deleted) edit for `(page, id)`, or null.
  getEdit(page: string, id: string): EditRecord | null {
    const rec = this.edits[editStorageKey(page, id)];
    return rec && !rec.deleted ? rec : null;
  }

  getRawEdit(page: string, id: string): EditRecord | null {
    return this.edits[editStorageKey(page, id)] ?? null;
  }

  getDeployingSources(key: string): string[] {
    return this.deployingSources[key] ?? [];
  }

  getUnfittedForPage(page: string): EditRecord[] {
    page = editorPageName(page);
    return this.unfittedByPage.get(page) ?? [];
  }

  setUnfittedForPage(page: string, records: EditRecord[]) {
    page = editorPageName(page);
    const prev = this.unfittedByPage.get(page) ?? [];
    const prevSig = prev.map((r) => `${r.id}:${r.updatedAt}`).join("|");
    const nextSig = records.map((r) => `${r.id}:${r.updatedAt}`).join("|");
    if (prevSig === nextSig) return;
    this.unfittedByPage.set(page, records);
    this.emit();
  }

  dismissUnfitted(record: EditRecord) {
    record = { ...record, page: editorPageName(record.page) };
    const now = Date.now();
    const key = editStorageKey(record.page, record.id);
    const tombstone: EditRecord = { ...record, deleted: true, reason: "dismissed", updatedAt: Math.max(now, record.updatedAt + 1) };
    this.edits[key] = tombstone;
    this.pending[key] = tombstone;
    this.persistOwnPending();
    const rest = (this.unfittedByPage.get(record.page) ?? []).filter((r) => r.id !== record.id);
    this.unfittedByPage.set(record.page, rest);
    this.scheduleSave();
    this.emit();
  }

  private getHistory(page: string): PageHistory {
    page = editorPageName(page);
    let h = this.historyByPage.get(page);
    if (!h) {
      h = readHistory(page);
      this.historyByPage.set(page, h);
    }
    return h;
  }

  canUndo(page: string): boolean {
    return this.getHistory(page).undo.length > 0;
  }

  canRedo(page: string): boolean {
    return this.getHistory(page).redo.length > 0;
  }

  private hasPending(): boolean {
    return Object.keys(this.pending).length > 0;
  }

  private persistOwnPending() {
    if (!this.storage) return;
    writePendingBucket(this.storage, this.tabKey, this.pending);
  }

  // Take over all pending backup keys across tabs (and legacy v1) without deleting them until confirmed.
  private adoptAllPendingBackups() {
    if (!this.storage) return;
    const keysToScan: string[] = [];
    for (let i = 0; i < this.storage.length; i++) {
      const k = this.storage.key(i);
      if (k && (k.startsWith(PENDING_PREFIX) || k === LEGACY_PENDING_KEY)) keysToScan.push(k);
    }
    for (const storageKey of keysToScan) {
      const bucket = readPendingBucket(this.storage, storageKey);
      for (const [editKey, rec] of Object.entries(bucket)) {
        if (!rec || typeof rec.updatedAt !== "number") continue;
        const cur = this.pending[editKey];
        if (!cur || rec.updatedAt >= cur.updatedAt) {
          this.pending[editKey] = rec;
        }
        if (storageKey !== this.tabKey) {
          const list = this.adoptedSources.get(editKey) ?? [];
          list.push({ storageKey, updatedAt: rec.updatedAt });
          this.adoptedSources.set(editKey, list);
        }
      }
    }
    if (this.hasPending()) this.persistOwnPending();
  }

  private clearConfirmedAdopted(editKey: string, confirmedAt: number) {
    if (!this.storage) return;
    const sources = this.adoptedSources.get(editKey);
    if (!sources) return;
    const remaining: { storageKey: string; updatedAt: number }[] = [];
    for (const src of sources) {
      if (src.updatedAt <= confirmedAt) {
        const bucket = readPendingBucket(this.storage, src.storageKey);
        if (bucket[editKey] && bucket[editKey].updatedAt <= confirmedAt) {
          delete bucket[editKey];
          writePendingBucket(this.storage, src.storageKey, bucket);
        }
      } else {
        remaining.push(src);
      }
    }
    if (remaining.length > 0) this.adoptedSources.set(editKey, remaining);
    else this.adoptedSources.delete(editKey);
  }

  async init(fetchImpl: typeof fetch = fetch): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    this.adoptAllPendingBackups();

    let serverData: {
      commit?: string;
      edits?: Record<string, EditRecord>;
      deployingSources?: Record<string, string[]>;
      ok?: boolean;
    } | null = null;
    let loadFailed = false;
    try {
      if (typeof window !== "undefined" && window.__EDIT_PREFETCH__) {
        serverData = await window.__EDIT_PREFETCH__;
        window.__EDIT_PREFETCH__ = undefined;
        if (!serverData) loadFailed = true;
      } else {
        const res = await fetchImpl("/__edit/edits", { credentials: "same-origin" });
        if (res.ok) serverData = await res.json();
        else loadFailed = true;
      }
    } catch {
      loadFailed = true;
    }

    if (serverData?.commit) this.serverCommit = serverData.commit;
    this.deployingSources = serverData?.deployingSources && typeof serverData.deployingSources === "object" ? serverData.deployingSources : {};
    if (serverData?.edits && typeof serverData.edits === "object") {
      this.edits = { ...serverData.edits };
    }

    // Merge pending backups on top of server state (newest updatedAt wins).
    const { merged } = mergeEditRecords(this.edits, this.pending);
    this.edits = merged;

    // Drop any pending record that the server already has at an equal or newer timestamp.
    for (const [key, rec] of Object.entries({ ...this.pending })) {
      const srv = serverData?.edits?.[key];
      if (srv && srv.updatedAt >= rec.updatedAt) {
        delete this.pending[key];
        this.clearConfirmedAdopted(key, srv.updatedAt);
      }
    }
    this.persistOwnPending();

    if (this.hasPending()) {
      this.status = loadFailed ? "retrying" : "saving";
      this.emit();
      void this.flushNow(fetchImpl);
    } else if (loadFailed) {
      this.status = "retrying";
      this.emit();
      this.scheduleRetry();
    } else {
      this.status = "saved";
      this.emit();
    }
  }

  recordEdit(params: {
    page: string;
    record: EditRecord | null; // null = reverted back to original -> stored as deleted tombstone
    id: string;
    supersededKeys?: string[];
    beforeCaret?: BlockCaret;
    afterCaret?: BlockCaret;
    reveal?: RevealState;
    groupKey?: string;
    forceNewGroup?: boolean;
    skipHistory?: boolean;
  }) {
    const { record, id, supersededKeys, beforeCaret, afterCaret, reveal, groupKey, forceNewGroup, skipHistory } = params;
    const page = editorPageName(params.page);
    const key = editStorageKey(page, id);
    const prevRaw = this.edits[key];
    const prevActive = prevRaw && !prevRaw.deleted ? prevRaw : null;

    if (!prevActive && !record && (!supersededKeys || supersededKeys.length === 0)) return;
    if (
      prevActive &&
      record &&
      !record.deleted &&
      prevActive.value === record.value &&
      prevActive.original === record.original &&
      (!supersededKeys || supersededKeys.length === 0)
    ) {
      return;
    }

    const baseNow = record?.updatedAt ?? Date.now();
    const now = prevRaw ? Math.max(baseNow, prevRaw.updatedAt + 1) : baseNow;

    const superseded: EditRecord[] = [];
    if (supersededKeys && supersededKeys.length > 0) {
      for (const sKey of supersededKeys) {
        if (sKey === key) continue;
        const cur = this.edits[sKey];
        if (cur && !cur.deleted) {
          superseded.push(cur);
          const tomb: EditRecord = { ...cur, deleted: true, reason: "dismissed", updatedAt: Math.max(now, cur.updatedAt + 1) };
          this.edits[sKey] = tomb;
          this.pending[sKey] = tomb;
        }
      }
    }

    let nextActive: EditRecord | null = null;
    if (record && !record.deleted && record.value !== record.original) {
      const stored: EditRecord = { ...record, page, deleted: undefined, reason: undefined, updatedAt: now };
      this.edits[key] = stored;
      this.pending[key] = stored;
      nextActive = stored;
    } else if (prevRaw) {
      const tomb: EditRecord = { ...prevRaw, deleted: true, reason: undefined, updatedAt: now };
      this.edits[key] = tomb;
      this.pending[key] = tomb;
    }

    this.persistOwnPending();

    if (!skipHistory) {
      const h = this.getHistory(page);
      const last = h.undo[h.undo.length - 1];
      const canMerge =
        !forceNewGroup &&
        superseded.length === 0 &&
        last &&
        last.editKey === key &&
        last.groupKey !== undefined &&
        groupKey !== undefined &&
        last.groupKey === groupKey &&
        now - last.timestamp < GROUP_PAUSE_MS;

      if (canMerge) {
        last.after = nextActive;
        last.afterCaret = afterCaret;
        last.timestamp = now;
        if (reveal) last.reveal = reveal;
      } else {
        h.undo.push({
          id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
          page,
          editKey: key,
          before: prevActive,
          after: nextActive,
          superseded: superseded.length > 0 ? superseded : undefined,
          beforeCaret,
          afterCaret,
          reveal,
          timestamp: now,
          groupKey,
        });
        if (h.undo.length > MAX_HISTORY) h.undo.shift();
      }
      h.redo = [];
      writeHistory(page, h);
    }

    this.scheduleSave();
    this.emit();
  }

  removeEditKeys(keysToDelete: string[]) {
    let changed = false;
    const now = Date.now();
    for (const key of keysToDelete) {
      const cur = this.edits[key];
      if (cur && !cur.deleted) {
        const tomb: EditRecord = { ...cur, deleted: true, reason: "dismissed", updatedAt: Math.max(now, cur.updatedAt + 1) };
        this.edits[key] = tomb;
        this.pending[key] = tomb;
        changed = true;
      }
    }
    if (changed) {
      this.persistOwnPending();
      this.scheduleSave();
      this.emit();
    }
  }

  private applyHistoryRecord(
    key: string,
    target: EditRecord | null,
    fallbackFrom: EditRecord | null,
    now: number,
    deleteReason?: EditRecord["reason"],
  ) {
    const cur = this.edits[key];
    const ts = Math.max(now, (cur?.updatedAt ?? 0) + 1);
    if (target) {
      const restored: EditRecord = { ...target, deleted: undefined, reason: undefined, updatedAt: ts };
      this.edits[key] = restored;
      this.pending[key] = restored;
    } else if (cur || fallbackFrom) {
      const tomb: EditRecord = { ...(cur ?? fallbackFrom!), deleted: true, reason: deleteReason, updatedAt: ts };
      this.edits[key] = tomb;
      this.pending[key] = tomb;
    }
  }

  popUndo(page: string): HistoryEntry | null {
    const h = this.getHistory(page);
    const entry = h.undo.pop();
    if (!entry) return null;
    h.redo.push(entry);
    writeHistory(page, h);

    const now = Date.now();
    this.applyHistoryRecord(entry.editKey, entry.before, entry.after, now);
    if (entry.superseded) {
      for (const rec of entry.superseded) {
        this.applyHistoryRecord(editStorageKey(rec.page, rec.id), rec, null, now);
      }
    }
    this.persistOwnPending();
    this.scheduleSave();
    this.emit();
    return entry;
  }

  popRedo(page: string): HistoryEntry | null {
    const h = this.getHistory(page);
    const entry = h.redo.pop();
    if (!entry) return null;
    h.undo.push(entry);
    writeHistory(page, h);

    const now = Date.now();
    if (entry.superseded) {
      for (const rec of entry.superseded) {
        this.applyHistoryRecord(editStorageKey(rec.page, rec.id), null, rec, now, "dismissed");
      }
    }
    this.applyHistoryRecord(entry.editKey, entry.after, entry.before, now);
    this.persistOwnPending();
    this.scheduleSave();
    this.emit();
    return entry;
  }

  private scheduleSave() {
    if (this.debounceTimer !== null) window.clearTimeout(this.debounceTimer);
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.status !== "retrying") this.status = "saving";
    if (typeof window !== "undefined") {
      this.debounceTimer = window.setTimeout(() => {
        this.debounceTimer = null;
        void this.flushNow();
      }, AUTOSAVE_DEBOUNCE_MS);
    }
  }

  async flushNow(fetchImpl: typeof fetch = fetch): Promise<void> {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (!this.hasPending()) {
      if (this.status !== "saved") {
        this.status = "saved";
        this.emit();
      }
      return;
    }
    if (this.inFlight) {
      this.flushAgain = true;
      return;
    }

    this.inFlight = true;
    this.flushAgain = false;
    if (this.status !== "retrying") {
      this.status = "saving";
      this.emit();
    }

    const sent = { ...this.pending };

    try {
      const res = await fetchImpl("/__edit/edits", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ edits: Object.values(sent) }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        ok?: boolean;
        commit?: string;
        edits?: Record<string, EditRecord>;
        deployingSources?: Record<string, string[]>;
      };
      if (!data?.ok) throw new Error("Save rejected");

      if (data.commit) this.serverCommit = data.commit;
      this.deployingSources = data.deployingSources && typeof data.deployingSources === "object" ? data.deployingSources : {};

      // Clear only records whose exact timestamp was confirmed by the server.
      for (const [key, rec] of Object.entries(sent)) {
        if (this.pending[key]?.updatedAt === rec.updatedAt) {
          delete this.pending[key];
          this.clearConfirmedAdopted(key, rec.updatedAt);
        }
      }
      this.persistOwnPending();

      if (data.edits) {
        const changed = this.applyServerSnapshot(data.edits);
        if (changed.length > 0) this.emitRemote(changed);
      }

      this.retryCount = 0;
      this.inFlight = false;

      if (this.flushAgain || this.hasPending()) {
        void this.flushNow(fetchImpl);
      } else {
        this.status = "saved";
        this.emit();
      }
    } catch {
      this.inFlight = false;
      this.status = "retrying";
      this.emit();
      this.scheduleRetry();
    }
  }

  flushBeacon() {
    if (!this.hasPending()) return;
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    const payload = JSON.stringify({ edits: Object.values(this.pending) });
    try {
      const blob = new Blob([payload], { type: "application/json" });
      if (navigator.sendBeacon) {
        navigator.sendBeacon("/__edit/edits", blob);
        return;
      }
    } catch {
      // Fall through to keepalive fetch.
    }
    try {
      void fetch("/__edit/edits", {
        method: "POST",
        credentials: "same-origin",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: payload,
      });
    } catch {
      // Pending copy remains safe in localStorage.
    }
  }

  private scheduleRetry() {
    if (this.retryTimer !== null || typeof window === "undefined") return;
    const delay = RETRY_DELAYS_MS[Math.min(this.retryCount, RETRY_DELAYS_MS.length - 1)];
    this.retryCount++;
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      if (this.hasPending()) void this.flushNow();
      else void this.syncFromServer();
    }, delay);
  }

  async syncFromServer(fetchImpl: typeof fetch = fetch): Promise<void> {
    if (this.hasPending()) {
      void this.flushNow(fetchImpl);
    }
    try {
      const res = await fetchImpl("/__edit/edits", { credentials: "same-origin" });
      if (!res.ok) {
        this.status = "retrying";
        this.emit();
        this.scheduleRetry();
        return;
      }
      const data = (await res.json()) as {
        commit?: string;
        edits?: Record<string, EditRecord>;
        deployingSources?: Record<string, string[]>;
      };
      if (data.commit) this.serverCommit = data.commit;
      this.deployingSources = data.deployingSources && typeof data.deployingSources === "object" ? data.deployingSources : {};
      if (data.edits) {
        const changed = this.applyServerSnapshot(data.edits);
        if (!this.hasPending() && this.status === "retrying") this.status = "saved";
        if (changed.length > 0) {
          this.emit();
          this.emitRemote(changed);
        } else {
          this.emit();
        }
      }
    } catch {
      // Ignore transient offline errors on focus pull.
    }
  }

  private applyServerSnapshot(serverEdits: Record<string, EditRecord>): string[] {
    const filtered: Record<string, EditRecord> = {};
    for (const [k, rec] of Object.entries(serverEdits)) {
      if (!(k in this.pending)) filtered[k] = rec;
    }
    const { merged, changedKeys } = mergeEditRecords(this.edits, filtered);
    // Accept server-normalized records (e.g. Undo turned into a reversal or rebased original) on matching updatedAt.
    for (const [k, rec] of Object.entries(filtered)) {
      const cur = merged[k];
      if (
        cur &&
        rec.updatedAt === cur.updatedAt &&
        (Boolean(cur.deleted) !== Boolean(rec.deleted) ||
          cur.value !== rec.value ||
          cur.original !== rec.original ||
          Boolean(cur.restoration) !== Boolean(rec.restoration))
      ) {
        merged[k] = rec;
        if (!changedKeys.includes(k)) changedKeys.push(k);
      }
    }
    // Also detect records that disappeared entirely from an authoritative server snapshot.
    for (const [k, cur] of Object.entries(this.edits)) {
      if (k in this.pending || cur.deleted) continue;
      if (!(k in serverEdits)) {
        merged[k] = { ...cur, deleted: true, reason: undefined, updatedAt: Math.max(Date.now(), cur.updatedAt + 1) };
        changedKeys.push(k);
      }
    }
    this.edits = merged;
    return changedKeys;
  }

  // Report ONLY confirmed published edits (exact location value match), carrying each record's updatedAt.
  reportPublished(dropped: { key: string; updatedAt: number }[], fetchImpl: typeof fetch = fetch) {
    if (dropped.length === 0) return;
    const payload = dropped.map((item) => ({ ...item, reason: "applied-upstream" as const }));
    for (const item of dropped) {
      const cur = this.edits[item.key];
      if (cur && cur.updatedAt === item.updatedAt) {
        this.edits[item.key] = { ...cur, deleted: true, reason: "applied-upstream", updatedAt: item.updatedAt + 1 };
      }
      if (this.pending[item.key]?.updatedAt === item.updatedAt) {
        delete this.pending[item.key];
      }
    }
    this.persistOwnPending();
    void fetchImpl("/__edit/report", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dropped: payload, reason: "applied-upstream" }),
    }).catch(() => {});
  }

  dispose() {
    if (this.debounceTimer !== null) window.clearTimeout(this.debounceTimer);
    if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
  }
}
