"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import { createPortal } from "react-dom";
import {
  IFRAME_TIMEOUT_MS,
  PROBE_PROMPT_TIMEOUT_MS,
  PROBE_TIMEOUT_MS,
  RETRY_COOLDOWN_MS,
  SITE_PANEL_URL,
  TAB_STORAGE_KEY,
  buildEditorUrl,
  parseSitePanelResponse,
  queryLocalNetworkPermissions,
  type PanelPage,
} from "./panelConfig";
import { PANEL_SHADOW_CSS } from "./panelStyles";
import "./devPanel.css";

type FrameStatus = "loading" | "ready" | "error";

function readSavedTab(pages: PanelPage[]): string {
  try {
    const saved = localStorage.getItem(TAB_STORAGE_KEY);
    if (saved && pages.some((page) => page.id === saved)) return saved;
  } catch {
    // Ignore storage read failures.
  }
  return pages[0].id;
}

function ShadowPortal({ children }: { children: ReactNode }) {
  const [shadowRoot, setShadowRoot] = useState<ShadowRoot | null>(null);
  const attachHost = useCallback((el: HTMLDivElement | null) => {
    if (!el) {
      setShadowRoot(null);
      return;
    }
    setShadowRoot(el.shadowRoot ?? el.attachShadow({ mode: "open" }));
  }, []);

  return createPortal(
    <div ref={attachHost} data-dev-panel-root="" data-print-defs="">
      {shadowRoot ? createPortal(children, shadowRoot) : null}
    </div>,
    document.body,
  );
}

export default function DevPanel() {
  const pathname = usePathname() ?? "/";
  const [pages, setPages] = useState<PanelPage[] | null>(null);
  const [activeId, setActiveId] = useState<string>("");
  const [open, setOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const [frameStatus, setFrameStatus] = useState<FrameStatus>("loading");
  const [reloadNonce, setReloadNonce] = useState(0);

  const idPrefix = useId();
  const dialogId = `${idPrefix}-dialog`;
  const panelId = `${idPrefix}-panel`;

  const triggerRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const wasOpenRef = useRef(false);

  // Probe https://visits.lan/site-panel silently; extend timeout to 2 min while
  // local-network permission is in "prompt", re-probe immediately on "granted",
  // and otherwise retry on visible/online at most once per minute.
  useEffect(() => {
    let disposed = false;
    let loaded = false;
    let inFlight = false;
    let pendingGrantedRetry = false;
    let lastAttemptAt = 0;
    let controller: AbortController | null = null;
    let timeoutId: number | null = null;
    let watchingPermission = false;
    let stopWatchingPermission: (() => void) | null = null;

    const triggerGrantedProbe = () => {
      if (disposed || loaded) return;
      if (inFlight) {
        pendingGrantedRetry = true;
        return;
      }
      void probe();
    };

    const probe = async () => {
      if (disposed || loaded || inFlight) return;
      inFlight = true;
      pendingGrantedRetry = false;
      lastAttemptAt = Date.now();

      try {
        const permission = await queryLocalNetworkPermissions();
        if (disposed || loaded) return;

        if (!watchingPermission) {
          watchingPermission = true;
          stopWatchingPermission = permission.watchGranted(triggerGrantedProbe);
        }

        const timeoutMs =
          permission.state === "prompt" ? PROBE_PROMPT_TIMEOUT_MS : PROBE_TIMEOUT_MS;
        controller = new AbortController();
        const current = controller;
        timeoutId = window.setTimeout(() => current.abort(), timeoutMs);

        const res = await fetch(SITE_PANEL_URL, {
          credentials: "omit",
          cache: "no-store",
          signal: current.signal,
        });
        if (!res.ok) return;
        const json: unknown = await res.json();
        const valid = parseSitePanelResponse(json);
        if (!disposed && valid.length > 0) {
          loaded = true;
          stopWatchingPermission?.();
          stopWatchingPermission = null;
          setActiveId(readSavedTab(valid));
          setPages(valid);
        }
      } catch {
        // Silent on unreachable/invalid private host.
      } finally {
        if (timeoutId !== null) {
          window.clearTimeout(timeoutId);
          timeoutId = null;
        }
        controller = null;
        inFlight = false;
        if (!disposed && !loaded && pendingGrantedRetry) {
          pendingGrantedRetry = false;
          void probe();
        }
      }
    };

    const maybeRetry = () => {
      if (disposed || loaded || inFlight) return;
      if (Date.now() - lastAttemptAt < RETRY_COOLDOWN_MS) return;
      void probe();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") maybeRetry();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("online", maybeRetry);
    void probe();

    return () => {
      disposed = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      controller?.abort();
      stopWatchingPermission?.();
      stopWatchingPermission = null;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("online", maybeRetry);
    };
  }, []);

  // Prevent background page scrolling while the sheet is open.
  useEffect(() => {
    if (!open) return;
    const html = document.documentElement;
    const prevOverflow = html.style.overflow;
    const prevPaddingRight = html.style.paddingRight;
    const scrollbarGap = window.innerWidth - html.clientWidth;

    html.style.overflow = "hidden";
    if (scrollbarGap > 0) html.style.paddingRight = `${scrollbarGap}px`;

    return () => {
      html.style.overflow = prevOverflow;
      html.style.paddingRight = prevPaddingRight;
    };
  }, [open]);

  // Move focus in on open, return focus on close, trap Tab, close on Escape.
  useEffect(() => {
    if (!open) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        triggerRef.current?.focus();
      }
      return;
    }

    wasOpenRef.current = true;
    const rafId = requestAnimationFrame(() => {
      const sheet = sheetRef.current;
      if (!sheet) return;
      const selected = sheet.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      (selected ?? sheet).focus();
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        return;
      }

      if (event.key !== "Tab") return;
      const sheet = sheetRef.current;
      if (!sheet) return;
      const focusables = Array.from(
        sheet.querySelectorAll<HTMLElement>(
          'button:not([disabled]):not([tabindex="-1"]), a[href]:not([tabindex="-1"]), iframe:not([tabindex="-1"])',
        ),
      );
      if (!focusables.length) return;

      const root = sheet.getRootNode();
      const active = root instanceof ShadowRoot ? root.activeElement : document.activeElement;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];

      if (event.shiftKey) {
        if (!active || active === first || !sheet.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  // React 19 delegates load but not error on <iframe>; listen directly on the node.
  useEffect(() => {
    const frame = iframeRef.current;
    if (!hasOpened || !frame) return;
    const onError = () => setFrameStatus("error");
    frame.addEventListener("error", onError);
    return () => frame.removeEventListener("error", onError);
  }, [hasOpened, activeId, reloadNonce, pages]);

  // Mark frame as failed if it never finishes loading within the timeout.
  useEffect(() => {
    if (!hasOpened || frameStatus !== "loading") return;
    const timer = window.setTimeout(() => {
      setFrameStatus("error");
    }, IFRAME_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [hasOpened, frameStatus, activeId, reloadNonce]);

  if (!pages || pages.length === 0) return null;

  const activeIndex = Math.max(
    0,
    pages.findIndex((page) => page.id === activeId),
  );
  const activePage = pages[activeIndex];
  const activeTabDomId = `${idPrefix}-tab-${activePage.id}`;

  const handleOpen = () => {
    if (!hasOpened) {
      setHasOpened(true);
      setFrameStatus("loading");
    }
    setOpen(true);
  };

  const handleClose = () => {
    setOpen(false);
  };

  const handleSelectTab = (id: string) => {
    if (id === activePage.id) return;
    setActiveId(id);
    try {
      localStorage.setItem(TAB_STORAGE_KEY, id);
    } catch {
      // Ignore storage write failures.
    }
    if (hasOpened) setFrameStatus("loading");
  };

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = -1;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % pages.length;
    else if (event.key === "ArrowLeft") nextIndex = (index - 1 + pages.length) % pages.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = pages.length - 1;
    if (nextIndex < 0) return;

    event.preventDefault();
    const nextPage = pages[nextIndex];
    handleSelectTab(nextPage.id);
    tabRefs.current[nextIndex]?.focus();
  };

  const handleBackdropClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) handleClose();
  };

  const handleRetry = () => {
    setFrameStatus("loading");
    setReloadNonce((n) => n + 1);
  };

  const editUrl = buildEditorUrl(pathname);

  return (
    <ShadowPortal>
      <style>{PANEL_SHADOW_CSS}</style>
      <div
        className="dp-triggers"
        data-hidden={open ? "1" : "0"}
        aria-hidden={open || undefined}
        inert={open}
      >
        <a
          className="dp-trigger"
          href={editUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-hidden={open || undefined}
          tabIndex={open ? -1 : 0}
        >
          Edit
        </a>
        <button
          ref={triggerRef}
          type="button"
          className="dp-trigger"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={hasOpened ? dialogId : undefined}
          aria-hidden={open || undefined}
          tabIndex={open ? -1 : 0}
          onClick={handleOpen}
        >
          Visits
        </button>
      </div>

      {hasOpened && (
        <div
          className="dp-overlay"
          data-open={open ? "1" : "0"}
          aria-hidden={!open || undefined}
          inert={!open}
          onClick={handleBackdropClick}
        >
          <div
            ref={sheetRef}
            id={dialogId}
            className="dp-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Visits"
            tabIndex={-1}
          >
            <div className="dp-header">
              <div className="dp-tabs" role="tablist" aria-label="Visits">
                {pages.map((page, index) => {
                  const selected = page.id === activePage.id;
                  return (
                    <button
                      key={page.id}
                      ref={(node) => {
                        tabRefs.current[index] = node;
                      }}
                      id={`${idPrefix}-tab-${page.id}`}
                      type="button"
                      role="tab"
                      className="dp-tab"
                      aria-selected={selected}
                      aria-controls={panelId}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => handleSelectTab(page.id)}
                      onKeyDown={(event) => handleTabKeyDown(event, index)}
                    >
                      {page.label}
                    </button>
                  );
                })}
              </div>

              <div className="dp-actions">
                <a
                  className="dp-open"
                  href={activePage.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open full page
                </a>
                <button
                  type="button"
                  className="dp-close"
                  aria-label="Close"
                  onClick={handleClose}
                >
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 12 12"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M2 2L10 10M10 2L2 10"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="square"
                    />
                  </svg>
                </button>
              </div>
            </div>

            <div
              id={panelId}
              className="dp-body"
              role="tabpanel"
              aria-labelledby={activeTabDomId}
            >
              <iframe
                key={`${activePage.id}:${reloadNonce}`}
                ref={iframeRef}
                className="dp-frame"
                src={activePage.url}
                title={`Visits — ${activePage.label}`}
                referrerPolicy="no-referrer"
                allow="local-network-access; local-network; fullscreen; clipboard-write"
                onLoad={() => setFrameStatus("ready")}
              />
              {frameStatus === "loading" && (
                <div className="dp-state" role="status" aria-live="polite">
                  Loading
                </div>
              )}
              {frameStatus === "error" && (
                <div className="dp-state" role="status" aria-live="polite">
                  <p>The dashboard didn’t load.</p>
                  <button type="button" className="dp-retry" onClick={handleRetry}>
                    Try again
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </ShadowPortal>
  );
}
