export const SITE_PANEL_URL = "https://visits.lan/site-panel";
export const PANEL_ORIGIN = "https://visits.lan";
export const EDITOR_ORIGIN = "https://portfolio.lan";
export const PROBE_TIMEOUT_MS = 4000;
export const PROBE_PROMPT_TIMEOUT_MS = 120_000;
export const RETRY_COOLDOWN_MS = 60_000;
export const IFRAME_TIMEOUT_MS = 10_000;
export const TAB_STORAGE_KEY = "dev-panel-tab";
export const LOCAL_NETWORK_PERMISSION_NAMES = ["local-network-access", "local-network"] as const;

export type PanelPage = {
  id: string;
  label: string;
  url: string;
};

export type LocalNetworkPermissionHandle = {
  state: PermissionState | "unknown";
  watchGranted: (onGranted: () => void) => () => void;
};

export async function queryLocalNetworkPermissions(
  permissions: Pick<Permissions, "query"> | undefined = typeof navigator !== "undefined"
    ? navigator.permissions
    : undefined,
): Promise<LocalNetworkPermissionHandle> {
  if (!permissions || typeof permissions.query !== "function") {
    return { state: "unknown", watchGranted: () => () => {} };
  }

  const statuses: PermissionStatus[] = [];
  for (const name of LOCAL_NETWORK_PERMISSION_NAMES) {
    try {
      const status = await permissions.query({ name: name as PermissionName });
      if (status && typeof status.state === "string") {
        statuses.push(status);
      }
    } catch {
      // Other browsers throw on unknown permission names.
    }
  }

  const state: PermissionState | "unknown" = statuses.some((s) => s.state === "prompt")
    ? "prompt"
    : statuses.some((s) => s.state === "granted")
      ? "granted"
      : statuses.some((s) => s.state === "denied")
        ? "denied"
        : "unknown";

  const watchGranted = (onGranted: () => void) => {
    if (!statuses.length) return () => {};
    const cleanups: Array<() => void> = [];
    for (const status of statuses) {
      if (typeof status.addEventListener !== "function") continue;
      const handleChange = () => {
        if (status.state === "granted") onGranted();
      };
      status.addEventListener("change", handleChange);
      cleanups.push(() => status.removeEventListener("change", handleChange));
    }
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  };

  return { state, watchGranted };
}

export function buildEditorUrl(pathname: string): string {
  const pathOnly = pathname.split(/[?#]/, 1)[0];
  const normalized = pathOnly.startsWith("/")
    ? pathOnly.replace(/^\/+/, "/")
    : `/${pathOnly}`;
  return `${EDITOR_ORIGIN}${normalized}`;
}

export function isAllowedPanelUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname === "visits.lan" &&
      parsed.port === "" &&
      parsed.username === "" &&
      parsed.password === ""
    );
  } catch {
    return false;
  }
}

export function parseSitePanelResponse(data: unknown): PanelPage[] {
  if (!data || typeof data !== "object") return [];
  const rawPages = (data as { pages?: unknown }).pages;
  if (!Array.isArray(rawPages)) return [];

  const seen = new Set<string>();
  const pages: PanelPage[] = [];

  for (const item of rawPages) {
    if (!item || typeof item !== "object") continue;
    const { id, label, url } = item as { id?: unknown; label?: unknown; url?: unknown };
    if (typeof id !== "string" || typeof label !== "string" || typeof url !== "string") continue;
    const cleanId = id.trim();
    const cleanLabel = label.trim();
    const cleanUrl = url.trim();
    if (!cleanId || !cleanLabel || seen.has(cleanId) || !isAllowedPanelUrl(cleanUrl)) continue;
    seen.add(cleanId);
    pages.push({ id: cleanId, label: cleanLabel, url: cleanUrl });
  }

  return pages;
}
