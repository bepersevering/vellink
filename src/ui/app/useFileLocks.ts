/**
 * Advisory-lock lifecycle for the active document.
 *
 * One lock per active tab (not per workspace): the holder is editable, a second window sees a
 * read-only document with the holder's name, and switching tabs releases the old lock before
 * acquiring the next one. Background drafts remain protected by content-level CAS.
 */

import { useCallback, useEffect, useRef } from "react";
import { currentWindowLabel } from "../../core/desktop/bridge";
import { createLockBackend, randomLockOwner, type LockBackend } from "../../core/file-lock";
import type { AppModel } from "./model";

const RENEW_MS = 15_000;

export function useFileLocks(app: AppModel) {
  const {
    ready,
    activeId,
    storage,
    workspaceRef,
    autosaveRef,
    setLocks,
    locksRef,
    setLockDialogFor,
    lockRetry,
  } = app;

  const backendRef = useRef<LockBackend | null>(null);
  if (!backendRef.current) backendRef.current = createLockBackend();
  const ownerRef = useRef<string | null>(null);
  const ownedRef = useRef<string | null>(null);
  const rootRef = useRef(storage.root ?? "");
  rootRef.current = storage.root ?? "";
  const generationRef = useRef(0);

  const ensureOwner = useCallback(async (): Promise<string> => {
    if (!ownerRef.current) {
      ownerRef.current = (await currentWindowLabel()) ?? randomLockOwner();
    }
    return ownerRef.current;
  }, []);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const generation = ++generationRef.current;
    const previous = ownedRef.current;
    const root = rootRef.current;

    void (async () => {
      const owner = await ensureOwner();
      if (cancelled || generation !== generationRef.current) return;
      const backend = backendRef.current!;

      if (previous && previous !== activeId) {
        ownedRef.current = null;
        setLocks((all) => ({ ...all, [previous]: { state: "idle" } }));
        await backend.release(root, previous, owner);
        if (cancelled || generation !== generationRef.current) return;
      }

      if (!activeId) {
        setLockDialogFor(null);
        return;
      }
      // A currently owned document does not need another OS round-trip; a retry after a refusal
      // does (ownedRef is null in that case).
      if (ownedRef.current === activeId && locksRef.current[activeId]?.state === "owned") return;

      const outcome = await backend.acquire(root, activeId, owner);
      if (cancelled || generation !== generationRef.current) {
        // A tab switch won this race: never leave an orphaned lock behind.
        await backend.release(root, activeId, owner);
        return;
      }

      if (outcome.kind === "owned") {
        ownedRef.current = activeId;
        setLocks((all) => ({ ...all, [activeId]: { state: "owned", info: outcome.info } }));
        setLockDialogFor((current) => (current === activeId ? null : current));
        // A keystroke may have landed before the async acquire finished; the docs effect already
        // ran, so explicitly queue that first dirty version now that writing is allowed.
        const doc = workspaceRef.current?.get(activeId);
        if (doc && doc.source !== doc.savedSource) autosaveRef.current?.schedule(doc);
      } else if (outcome.kind === "held") {
        ownedRef.current = null;
        setLocks((all) => ({ ...all, [activeId]: { state: "held", info: outcome.info } }));
        setLockDialogFor(activeId);
      } else {
        // Degraded mode: the filesystem refused the advisory lock, but CAS still guards writes.
        ownedRef.current = null;
        setLocks((all) => ({
          ...all,
          [activeId]: { state: "unavailable", message: outcome.message },
        }));
        setLockDialogFor((current) => (current === activeId ? null : current));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    ready,
    activeId,
    lockRetry,
    ensureOwner,
    setLocks,
    setLockDialogFor,
    locksRef,
    workspaceRef,
    autosaveRef,
  ]);

  // Refresh the browser-mode lease; the native OS lock needs no heartbeat.
  useEffect(() => {
    if (!ready) return;
    const timer = window.setInterval(() => {
      if (!activeId || locksRef.current[activeId]?.state !== "owned") return;
      void (async () => {
        const owner = await ensureOwner();
        await backendRef.current!.renew(rootRef.current, activeId, owner);
      })();
    }, RENEW_MS);
    return () => window.clearInterval(timer);
  }, [ready, activeId, ensureOwner, locksRef]);

  // pagehide (including reload) must release before the WebView goes away. The window destroy
  // hook in Rust is the backstop for a hard close.
  useEffect(() => {
    const onHide = () => {
      const owner = ownerRef.current;
      if (!owner) return;
      const backend = backendRef.current;
      if (!backend) return;
      if (ownedRef.current) void backend.release(rootRef.current, ownedRef.current, owner);
      void backend.releaseAll(owner);
    };
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  }, []);

  // Hot reload / unmount without a pagehide event.
  useEffect(
    () => () => {
      const owner = ownerRef.current;
      const backend = backendRef.current;
      if (!owner || !backend) return;
      if (ownedRef.current) void backend.release(rootRef.current, ownedRef.current, owner);
      void backend.releaseAll(owner);
    },
    [],
  );

  const retryLock = useCallback(() => {
    setLockDialogFor(null);
    setLocks((all) => {
      const id = app.activeIdRef.current;
      if (!id || !all[id]) return all;
      const { [id]: _removed, ...rest } = all;
      return rest;
    });
    app.setLockRetry((n) => n + 1);
  }, [app, setLockDialogFor, setLocks]);

  const dismissLock = useCallback(() => setLockDialogFor(null), [setLockDialogFor]);

  return { retryLock, dismissLock };
}
