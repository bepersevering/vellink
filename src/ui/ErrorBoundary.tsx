/**
 * Crash containment, in three layers.
 *
 * FreeBSD has INVARIANTS and GEOM has "fail the provider, not the kernel"; the browser equivalent
 * is an error boundary, with the same rule: a fault must be confined to the smallest thing that
 * can sensibly own it. Three layers, each with a different blast radius:
 *
 *   root    (`main.tsx`)  a whole-window failure: offer reload + diagnostics, because nothing
 *                         inside the app can be trusted to render any more
 *   editor  (`App.tsx`)   the editing surface fails: the shell (title bar, file tree, tabs,
 *                         status bar, settings) stays alive so the user can switch documents or
 *                         open source view instead of losing the window
 *   plugin  (`SideDrawer`) one plugin's panel fails: that card degrades, everything else — the
 *                         other plugins included — keeps working
 *
 * Two properties matter more than the fallback design:
 *
 * - **A boundary must reset.** Once it has caught, a boundary renders the fallback forever, even
 *   after the user switches to a healthy document. `resetKeys` (document id, mostly) clears it, and
 *   the fallback always offers an explicit retry — a crashed panel with no way back is just a
 *   slower crash.
 * - **The fallback must not depend on the machinery that failed.** It uses `t()` through a
 *   guarded wrapper (`softT`): if the crash came from a corrupt locale pack, the fallback still
 *   renders English rather than crashing again inside the crash handler.
 */

import { Component, type ErrorInfo, type ReactNode, useState } from "react";
import { copyText } from "../core/copy-source";
import { clearCrash, diagnostics, reportBoundary } from "../core/diagnostics";
import { t } from "../i18n";

export interface BoundaryFailure {
  error: Error;
  componentStack: string;
  at: number;
}

/** How much of the window the failure takes with it. */
export type BoundaryVariant = "inline" | "block" | "screen";

interface Props {
  /** Stable identity for the buffer, e.g. `editor` or `plugin:webdav`. */
  name: string;
  children: ReactNode;
  /** Heading shown in the fallback. Defaults to a generic line. */
  title?: string;
  variant?: BoundaryVariant;
  /** One line of context under the heading (which plugin, which document). */
  hint?: string;
  /** Any change resets the boundary — pass keys for the state the subtree depends on. */
  resetKeys?: readonly unknown[];
}

interface State {
  failure: BoundaryFailure | null;
}

/** `t()` that survives a broken locale pack. */
function softT(key: string, fallback: string): string {
  try {
    const value = t(key);
    return value && value !== key ? value : fallback;
  } catch {
    return fallback;
  }
}

function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  try {
    return new Error(typeof value === "string" ? value : JSON.stringify(value));
  } catch {
    return new Error("Unknown failure");
  }
}

function keysChanged(
  previous: readonly unknown[] | undefined,
  next: readonly unknown[] | undefined,
): boolean {
  if (!previous || !next) return false;
  if (previous.length !== next.length) return true;
  return previous.some((value, index) => value !== next[index]);
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { failure: null };

  static getDerivedStateFromError(error: unknown): State {
    // React requires this to be pure and static: record the error, fill the stack in
    // componentDidCatch (the only place React hands it over).
    return { failure: { error: toError(error), componentStack: "", at: Date.now() } };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    // Disarm the fault-injection probe *now*: the arm has to survive the failed render pass for
    // the crash to be visible at all (see `shouldCrash`), and only a boundary that actually
    // caught is allowed to end it.
    clearCrash(this.props.name);
    const failure: BoundaryFailure = {
      error: toError(error),
      componentStack: info.componentStack ?? "",
      at: Date.now(),
    };
    this.setState({ failure });
    reportBoundary(this.props.name, failure.error, failure.componentStack);
  }

  componentDidUpdate(previous: Props): void {
    if (!this.state.failure) return;
    if (keysChanged(previous.resetKeys, this.props.resetKeys)) this.setState({ failure: null });
  }

  reset = (): void => {
    this.setState({ failure: null });
  };

  render(): ReactNode {
    const { failure } = this.state;
    if (!failure) return this.props.children;
    return (
      <CrashFallback
        name={this.props.name}
        title={this.props.title}
        hint={this.props.hint}
        variant={this.props.variant ?? "block"}
        failure={failure}
        onRetry={this.reset}
      />
    );
  }
}

interface FallbackProps {
  name: string;
  title?: string;
  hint?: string;
  variant: BoundaryVariant;
  failure: BoundaryFailure;
  onRetry: () => void;
}

function CrashFallback({ name, title, hint, variant, failure, onRetry }: FallbackProps) {
  const [copied, setCopied] = useState(false);
  const heading = title ?? softT("crash.title", "Something broke in this part of the window");
  const message = failure.error.message || failure.error.name;

  const copy = async (): Promise<void> => {
    // Snapshot *now*: the buffer holds the boundary entry, the log lines leading up to it and
    // the counters at crash time — enough to describe the state without asking the user anything.
    const payload = {
      boundary: { name, at: new Date(failure.at).toISOString(), variant },
      error: { message: failure.error.message, stack: failure.error.stack ?? "" },
      componentStack: failure.componentStack,
      diagnostics: diagnostics.snapshot(),
    };
    let text = "";
    try {
      text = JSON.stringify(payload, null, 2);
    } catch {
      // Only plain data went in, but this runs inside a crash handler: degrade, never throw.
      text = `${name}: ${message}`;
    }
    const ok = await copyText(text);
    setCopied(ok);
    if (ok) window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className={`crash crash-${variant}`} role="alert" data-crash={name}>
      <div className="crash-head">
        <span className="crash-badge" aria-hidden="true">
          !
        </span>
        <strong className="crash-title">{heading}</strong>
      </div>
      <p className="crash-message">{message}</p>
      <p className="crash-hint">
        {hint ??
          softT("crash.hint", "Your document is safe on disk — everything else keeps working.")}
      </p>
      <div className="crash-actions">
        <button className="crash-btn primary" onClick={onRetry}>
          {softT("crash.retry", "Try again")}
        </button>
        <button className="crash-btn" onClick={() => void copy()}>
          {copied ? softT("diag.copied", "Copied") : softT("crash.copy", "Copy diagnostics")}
        </button>
        {variant === "screen" && (
          <button className="crash-btn" onClick={() => window.location.reload()}>
            {softT("crash.reload", "Reload window")}
          </button>
        )}
      </div>
      {(failure.componentStack || failure.error.stack) && (
        <details className="crash-details">
          <summary>{softT("crash.details", "Technical details")}</summary>
          <pre>{`${failure.error.stack ?? message}${failure.componentStack ? `\n\n${failure.componentStack.trim()}` : ""}`}</pre>
        </details>
      )}
    </div>
  );
}
