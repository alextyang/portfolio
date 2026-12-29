export const PANEL_SHADOW_CSS = `
:host {
  all: initial;
  color-scheme: light;
  --dp-font: var(--sans), system-ui, -apple-system, sans-serif;
  --dp-bg: var(--background, #ffffff);
  --dp-fg: var(--text-copy, rgb(10, 10, 10));
  --dp-muted: var(--text-light, rgba(10, 10, 10, 0.6));
  --dp-border: color-mix(in srgb, var(--text-copy, rgb(10, 10, 10)) 18%, transparent);
  --dp-border-strong: color-mix(in srgb, var(--text-copy, rgb(10, 10, 10)) 32%, transparent);
  --dp-divider: var(--border-color, rgb(235, 235, 235));
  --dp-hover: var(--hover-bg-color, rgb(245, 245, 245));
  --dp-scrim: rgba(10, 10, 10, 0.22);
  --dp-edge: rgba(10, 10, 10, 0.08);
}

@media (prefers-color-scheme: dark) {
  :host {
    color-scheme: dark;
    --dp-bg: #141414;
    --dp-fg: #ededed;
    --dp-muted: rgba(237, 237, 237, 0.62);
    --dp-border: rgba(255, 255, 255, 0.16);
    --dp-border-strong: rgba(255, 255, 255, 0.30);
    --dp-divider: rgba(255, 255, 255, 0.11);
    --dp-hover: rgba(255, 255, 255, 0.08);
    --dp-scrim: rgba(0, 0, 0, 0.48);
    --dp-edge: rgba(0, 0, 0, 0.34);
  }
}

*, *::before, *::after {
  box-sizing: border-box;
}

.dp-triggers {
  position: fixed;
  right: calc(16px + env(safe-area-inset-right, 0px));
  bottom: calc(16px + env(safe-area-inset-bottom, 0px));
  display: flex;
  align-items: center;
  gap: 8px;
  pointer-events: none;
  transition: opacity 120ms ease;
}

.dp-triggers[data-hidden="1"] {
  opacity: 0;
  visibility: hidden;
}

.dp-triggers[data-hidden="1"] .dp-trigger {
  pointer-events: none;
}

.dp-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  pointer-events: auto;
  appearance: none;
  margin: 0;
  padding: 0 12px;
  min-height: 32px;
  border: 1px solid var(--dp-border);
  border-radius: 0;
  background: var(--dp-bg);
  color: var(--dp-fg);
  font-family: var(--dp-font);
  font-size: 13px;
  font-weight: 450;
  line-height: 1;
  letter-spacing: 0.01em;
  text-decoration: none;
  white-space: nowrap;
  box-shadow: 0 1px 4px var(--dp-edge);
  cursor: pointer;
  user-select: none;
  transition: background-color 120ms ease, border-color 120ms ease;
}

.dp-trigger:hover {
  background: var(--dp-hover);
  border-color: var(--dp-border-strong);
}

.dp-trigger:focus-visible {
  outline: 2px solid var(--dp-fg);
  outline-offset: 2px;
}

.dp-overlay {
  position: fixed;
  inset: 0;
  display: flex;
  justify-content: flex-end;
  pointer-events: none;
  visibility: hidden;
  opacity: 0;
  background: var(--dp-scrim);
  overscroll-behavior: contain;
  touch-action: none;
  transition: opacity 160ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 160ms;
}

.dp-overlay[data-open="1"] {
  pointer-events: auto;
  visibility: visible;
  opacity: 1;
  transition: opacity 160ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 0s;
}

.dp-sheet {
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(1120px, calc(100vw - 72px));
  height: 100vh;
  height: 100dvh;
  background: var(--dp-bg);
  color: var(--dp-fg);
  border-left: 1px solid var(--dp-border);
  border-radius: 0;
  box-shadow: -8px 0 24px var(--dp-edge);
  overflow: hidden;
  overscroll-behavior: contain;
  touch-action: auto;
  transform: translateX(16px);
  transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1);
}

.dp-overlay[data-open="1"] .dp-sheet {
  transform: translateX(0);
}

.dp-header {
  flex: 0 0 auto;
  display: flex;
  align-items: stretch;
  justify-content: space-between;
  gap: 8px;
  min-height: 44px;
  padding: env(safe-area-inset-top, 0px) 8px 0 12px;
  border-bottom: 1px solid var(--dp-divider);
  background: var(--dp-bg);
}

.dp-tabs {
  display: flex;
  align-items: stretch;
  gap: 2px;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.dp-tabs::-webkit-scrollbar {
  display: none;
}

.dp-tab {
  position: relative;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  margin: 0;
  padding: 0 10px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--dp-muted);
  font-family: var(--dp-font);
  font-size: 13px;
  font-weight: 400;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: color 120ms ease, background-color 120ms ease;
}

.dp-tab:hover {
  color: var(--dp-fg);
  background: var(--dp-hover);
}

.dp-tab[aria-selected="true"] {
  color: var(--dp-fg);
  font-weight: 500;
}

.dp-tab[aria-selected="true"]::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2px;
  background: var(--dp-fg);
}

.dp-tab:focus-visible {
  outline: 2px solid var(--dp-fg);
  outline-offset: -2px;
}

.dp-actions {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 4px;
}

.dp-open {
  display: inline-flex;
  align-items: center;
  min-height: 32px;
  padding: 0 10px;
  border-radius: 0;
  color: var(--dp-muted);
  font-family: var(--dp-font);
  font-size: 13px;
  font-weight: 400;
  line-height: 1;
  white-space: nowrap;
  text-decoration: none;
  transition: color 120ms ease, background-color 120ms ease;
}

.dp-open:hover {
  color: var(--dp-fg);
  background: var(--dp-hover);
}

.dp-open:focus-visible {
  outline: 2px solid var(--dp-fg);
  outline-offset: -2px;
}

.dp-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--dp-muted);
  cursor: pointer;
  transition: color 120ms ease, background-color 120ms ease;
}

.dp-close:hover {
  color: var(--dp-fg);
  background: var(--dp-hover);
}

.dp-close:focus-visible {
  outline: 2px solid var(--dp-fg);
  outline-offset: -2px;
}

.dp-body {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  background: var(--dp-bg);
  padding-bottom: env(safe-area-inset-bottom, 0px);
}

.dp-frame {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
  background: var(--dp-bg);
}

.dp-state {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px;
  background: var(--dp-bg);
  color: var(--dp-muted);
  font-family: var(--dp-font);
  font-size: 13px;
  font-weight: 400;
  line-height: 1.4;
  text-align: center;
}

.dp-state p {
  margin: 0;
  color: var(--dp-fg);
}

.dp-retry {
  appearance: none;
  margin: 0;
  padding: 0 14px;
  min-height: 34px;
  border: 1px solid var(--dp-border);
  border-radius: 0;
  background: var(--dp-bg);
  color: var(--dp-fg);
  font-family: var(--dp-font);
  font-size: 13px;
  font-weight: 450;
  line-height: 1;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease;
}

.dp-retry:hover {
  background: var(--dp-hover);
  border-color: var(--dp-border-strong);
}

.dp-retry:focus-visible {
  outline: 2px solid var(--dp-fg);
  outline-offset: 2px;
}

@media (max-width: 767px) {
  .dp-trigger {
    min-height: 36px;
    padding: 0 14px;
  }

  .dp-sheet {
    width: 100%;
    border-left: 0;
    box-shadow: none;
    transform: translateY(12px);
  }

  .dp-overlay[data-open="1"] .dp-sheet {
    transform: translateY(0);
  }

  .dp-header {
    flex-direction: column;
    align-items: stretch;
    gap: 0;
    padding: env(safe-area-inset-top, 0px) 0 0;
  }

  .dp-actions {
    order: -1;
    justify-content: space-between;
    min-height: 44px;
    padding: 0 4px 0 4px;
    border-bottom: 1px solid var(--dp-divider);
  }

  .dp-open {
    min-height: 44px;
    padding: 0 12px;
  }

  .dp-close {
    width: 44px;
    height: 44px;
  }

  .dp-tabs {
    padding: 0 6px;
  }

  .dp-tab {
    padding: 0 9px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dp-triggers,
  .dp-trigger,
  .dp-overlay,
  .dp-sheet,
  .dp-tab,
  .dp-open,
  .dp-close,
  .dp-retry {
    transition: none !important;
    animation: none !important;
  }

  .dp-sheet {
    transform: none !important;
  }
}
`;
