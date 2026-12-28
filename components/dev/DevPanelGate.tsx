"use client";

import { useEffect, useState, type ComponentType } from "react";

export function DevPanelGate() {
  const [Panel, setPanel] = useState<ComponentType | null>(null);

  useEffect(() => {
    let enrolled = false;
    try {
      const url = new URL(location.href);
      const mode = url.searchParams.get("dev");
      const hasCookie = /(?:^|;\s*)dev-panel=1(?:;|$)/.test(document.cookie);

      if (mode === "on" || mode === "off") {
        try {
          if (mode === "on") {
            localStorage.setItem("dev-panel", "1");
            localStorage.setItem("visits-off", "1");
          } else {
            localStorage.removeItem("dev-panel");
            localStorage.removeItem("visits-off");
          }
        } catch {
          // Ignore storage write failures.
        }
        url.searchParams.delete("dev");
        history.replaceState(history.state, "", url.pathname + url.search + url.hash);
        enrolled = mode === "on";
      } else {
        if (mode === null && hasCookie) {
          try {
            if (localStorage.getItem("dev-panel") !== "1") localStorage.setItem("dev-panel", "1");
            if (localStorage.getItem("visits-off") !== "1") localStorage.setItem("visits-off", "1");
          } catch {
            // Ignore storage failures; cookie still enrolls the panel.
          }
        }
        try {
          enrolled = hasCookie || localStorage.getItem("dev-panel") === "1";
        } catch {
          enrolled = hasCookie;
        }
      }
    } catch {
      // Ignore storage or history errors.
    }
    if (!enrolled) return;

    let alive = true;
    void import("./DevPanel")
      .then((mod) => {
        if (alive) setPanel(() => mod.default);
      })
      .catch(() => {
        // Ignore chunk load failures.
      });
    return () => {
      alive = false;
    };
  }, []);

  return Panel ? <Panel /> : null;
}
