export const SITE_PANEL_URL = "https://visits.lan/site-panel";
export const PANEL_ORIGIN = "https://visits.lan";
export const PROBE_TIMEOUT_MS = 4000;
export const RETRY_COOLDOWN_MS = 60_000;
export const IFRAME_TIMEOUT_MS = 10_000;
export const TAB_STORAGE_KEY = "dev-panel-tab";

export type PanelPage = {
  id: string;
  label: string;
  url: string;
};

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
