// Shared contract types and HTTP client for the editable mirror's Publish & Comments APIs.
// Pure TS module with no React dependency; safe to import in Node tests.

import type { EditRecord, RevealState } from "./markdown";

export type BlockRef = Omit<EditRecord, "updatedAt" | "deleted">;

export type TextAnchor = {
  kind: "text";
  quote: string;
  prefix: string;
  suffix: string;
  path: string;
  block?: BlockRef;
};

export type ElementAnchor = {
  kind: "element";
  tag: string;
  label: string;
  text: string;
  path: string;
  block?: BlockRef;
};

export type Anchor = TextAnchor | ElementAnchor;

export type Message = {
  id: string;
  from: "owner" | "agent";
  text: string;
  at: number;
};

export type CommentStatus = "open" | "working" | "done" | "question" | "resolved";

export type Comment = {
  id: string;
  page: string;
  anchors: Anchor[];
  reveal?: RevealState;
  viewport: { width: number; height: number };
  top: number;
  status: CommentStatus;
  messages: Message[];
  commit: string;
  createdAt: number;
  updatedAt: number;
};

export type PendingText = {
  key: string;
  updatedAt: number;
  page: string;
  pageTitle: string;
  label: string;
  before: string;
  after: string;
  publishable: boolean;
  reason?: string;
};

export type PendingDesign = {
  sha: string;
  title: string;
  at: number;
};

export type PublishPhase = "idle" | "checking" | "publishing" | "deploying" | "live" | "failed";

export type PublishState = {
  phase: PublishPhase;
  sha?: string;
  count?: number;
  message?: string;
  pushed?: boolean;
  detail?: string;
  startedAt?: number;
  finishedAt?: number;
};

export type EditorState = {
  commit: string;
  updating: boolean;
  editsRev: number;
  commentsRev: number;
  pendingCount: number;
  openComments: number;
  publish: PublishState;
};

export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

async function requestJson<T>(
  url: string,
  init?: RequestInit,
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  const res = await fetchImpl(url, {
    credentials: "same-origin",
    ...init,
    headers: {
      ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });

  let parsed: unknown = null;
  const text = await res.text().catch(() => "");
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (!res.ok) {
    const msg =
      parsed && typeof parsed === "object" && "error" in parsed && typeof (parsed as { error?: unknown }).error === "string"
        ? (parsed as { error: string }).error
        : parsed && typeof parsed === "object" && "message" in parsed && typeof (parsed as { message?: unknown }).message === "string"
          ? (parsed as { message: string }).message
          : `HTTP ${res.status}`;
    throw new ApiError(res.status, msg, parsed);
  }

  return parsed as T;
}

export function makeClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function fetchEditorState(fetchImpl?: typeof fetch): Promise<EditorState> {
  return requestJson<EditorState>("/__edit/state", { method: "GET" }, fetchImpl);
}

export function fetchComments(fetchImpl?: typeof fetch): Promise<{ rev: number; comments: Comment[] }> {
  return requestJson<{ rev: number; comments: Comment[] }>("/__edit/comments", { method: "GET" }, fetchImpl);
}

export function postComment(comment: Comment, fetchImpl?: typeof fetch): Promise<{ ok: boolean; comment: Comment }> {
  return requestJson<{ ok: boolean; comment: Comment }>(
    "/__edit/comments",
    { method: "POST", body: JSON.stringify(comment) },
    fetchImpl,
  );
}

export function postCommentMessage(
  commentId: string,
  body: { id: string; text: string },
  fetchImpl?: typeof fetch,
): Promise<{ ok: boolean; comment: Comment }> {
  return requestJson<{ ok: boolean; comment: Comment }>(
    `/__edit/comments/${encodeURIComponent(commentId)}/messages`,
    { method: "POST", body: JSON.stringify(body) },
    fetchImpl,
  );
}

export function postCommentStatus(
  commentId: string,
  status: "resolved" | "done",
  fetchImpl?: typeof fetch,
): Promise<{ ok: boolean; comment: Comment }> {
  return requestJson<{ ok: boolean; comment: Comment }>(
    `/__edit/comments/${encodeURIComponent(commentId)}/status`,
    { method: "POST", body: JSON.stringify({ status }) },
    fetchImpl,
  );
}

export function deleteComment(commentId: string, fetchImpl?: typeof fetch): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>(
    `/__edit/comments/${encodeURIComponent(commentId)}`,
    { method: "DELETE", body: JSON.stringify({}) },
    fetchImpl,
  );
}

export function fetchPending(
  fetchImpl?: typeof fetch,
): Promise<{ head: string; text: PendingText[]; design: PendingDesign[] }> {
  return requestJson<{ head: string; text: PendingText[]; design: PendingDesign[] }>(
    "/__edit/pending",
    { method: "GET" },
    fetchImpl,
  );
}

export function postDiscard(
  key: string,
  updatedAt: number,
  fetchImpl?: typeof fetch,
): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>(
    "/__edit/discard",
    { method: "POST", body: JSON.stringify({ key, updatedAt }) },
    fetchImpl,
  );
}

export function postPublish(
  body: { head: string; text: { key: string; updatedAt: number }[]; design: string[] },
  fetchImpl?: typeof fetch,
): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>(
    "/__edit/publish",
    { method: "POST", body: JSON.stringify(body) },
    fetchImpl,
  );
}
