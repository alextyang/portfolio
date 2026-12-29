"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import "./edit.css";
import { CornerBar } from "./CornerBar";
import { DomEditorController } from "./domEditor";
import type { EditRecord } from "./markdown";
import { MarginControls } from "./MarginControls";
import { editorPageName } from "./pageName.mjs";
import { EditStore, type SaveStatus } from "./store";

export function EditLayer() {
  const rawPathname = usePathname();
  const page = editorPageName(rawPathname || "/");

  const storeRef = useRef<EditStore | null>(null);
  const editorRef = useRef<DomEditorController | null>(null);

  const [status, setStatus] = useState<SaveStatus>("saved");
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [unfitted, setUnfitted] = useState<EditRecord[]>([]);
  const [layoutTick, setLayoutTick] = useState(0);
  const [externalPopupReq, setExternalPopupReq] = useState<{
    kind: "abbr" | "printer-notes";
    target: HTMLElement | null;
  } | null>(null);

  const bumpLayout = useCallback(() => {
    setLayoutTick((t) => t + 1);
  }, []);

  const syncBarState = useCallback((store: EditStore, currentPage: string) => {
    setStatus(store.getStatus());
    setCanUndo(store.canUndo(currentPage));
    setCanRedo(store.canRedo(currentPage));
    setUnfitted(store.getUnfittedForPage(currentPage));
  }, []);

  useLayoutEffect(() => {
    let store = storeRef.current;
    if (!store) {
      store = new EditStore();
      storeRef.current = store;
    }

    let editor = editorRef.current;
    if (!editor) {
      editor = new DomEditorController(store, {
        onLayoutChange: bumpLayout,
        onOpenPopup: (kind, target) => setExternalPopupReq({ kind, target }),
      });
      editorRef.current = editor;
    }

    const activeStore = store;
    const activeEditor = editor;

    const unsubStore = activeStore.subscribe(() => syncBarState(activeStore, page));
    const unsubRemote = activeStore.onRemoteUpdate((keys) => activeEditor.applyRemoteChanges(keys));

    let alive = true;
    void activeStore.init().then(() => {
      if (!alive) return;
      activeEditor.mount(page);
      syncBarState(activeStore, page);
      document.documentElement.removeAttribute("data-edit-loading");
      bumpLayout();
    });

    const onFocus = () => {
      void activeStore.syncFromServer();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") activeStore.flushBeacon();
      else void activeStore.syncFromServer();
    };
    const onPageHide = () => activeStore.flushBeacon();
    const onOnline = () => {
      void activeStore.flushNow();
    };
    const onStorage = () => {
      void activeStore.syncFromServer();
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("online", onOnline);
    window.addEventListener("storage", onStorage);

    return () => {
      alive = false;
      activeEditor.unmount();
      unsubStore();
      unsubRemote();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("storage", onStorage);
    };
  }, [page, bumpLayout, syncBarState]);

  useEffect(() => {
    return () => {
      storeRef.current?.dispose();
    };
  }, []);

  const handleUndo = useCallback(() => {
    void editorRef.current?.performUndo();
  }, []);

  const handleRedo = useCallback(() => {
    void editorRef.current?.performRedo();
  }, []);

  const handleDismissUnfitted = useCallback((record: EditRecord) => {
    storeRef.current?.dismissUnfitted(record);
  }, []);

  return (
    <>
      <MarginControls
        layoutTick={layoutTick}
        editorRef={editorRef}
        externalPopupReq={externalPopupReq}
        onClearExternalPopupReq={() => setExternalPopupReq(null)}
      />
      <CornerBar
        canUndo={canUndo}
        canRedo={canRedo}
        status={status}
        unfitted={unfitted}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onDismissUnfitted={handleDismissUnfitted}
      />
    </>
  );
}
