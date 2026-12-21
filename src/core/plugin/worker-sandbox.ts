/**
 * Terminable sandbox for third-party block renderers.
 *
 * Why a Worker: `Promise.race` cannot interrupt a synchronous `while (true)` on the main thread —
 * the timer callback would only run after the loop ends, which is never. A Worker shares no event
 * loop with the UI, so `terminate()` is the only real defence against a hostile or broken renderer.
 *
 * Scope: only plugin contributions are sandboxed. Built-in mermaid/PlantUML renderers are
 * first-party and need real DOM APIs, so they stay on the main thread behind an async deadline.
 * The sandbox offers a small DOM-shaped host surface (innerHTML/textContent/setAttribute/classList)
 * and replays its result onto the real element; anything more exotic falls back to readable source.
 */

import { PluginTimeoutError } from "./guard";
import {
  sanitizePluginAttributes,
  sanitizePluginClasses,
  sanitizePluginHtml,
} from "../text/sanitize";

export interface SandboxWorker {
  postMessage(data: unknown): void;
  terminate(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror?: ((event: unknown) => void) | null;
}

export type WorkerFactory = () => SandboxWorker;

export interface SandboxRenderResult {
  html: string;
  textContent: string;
  attributes: Record<string, string>;
  classes: string[];
}

/**
 * Kept as a plain string so the worker has no import graph and Vite needs no extra entry.
 *
 * The first line shadows every network-capable global before any plugin source runs. The plugin
 * function is created with `new Function`, whose free variables resolve against the worker global
 * scope — so removing `fetch`/XHR/WebSocket/importScripts there closes the data-exfiltration path
 * that a plugin would otherwise have regardless of the host's permission gate. The `host` object
 * passed to the renderer is built below and stays fully usable.
 */
export const WORKER_SOURCE = [
  "var fetch=undefined,XMLHttpRequest=undefined,WebSocket=undefined,importScripts=undefined,EventSource=undefined;",
  "if(typeof navigator!=='undefined'){try{navigator.sendBeacon=undefined;}catch(e){}}",
  "self.onmessage = function (event) {",
  "  var data = event.data;",
  "  var fail = function (error) { self.postMessage({ id: data.id, error: String(error && error.message || error) }); };",
  "  try {",
  "    var fn = new Function('host', 'code', 'return (' + data.source + ')(host, code);');",
  "    if (data.mode === 'render') {",
  "      var state = { innerHTML: '', textContent: '', attributes: {}, classes: [] };",
  "      var classList = {",
  "        add: function () { for (var i = 0; i < arguments.length; i++) state.classes.push(String(arguments[i])); },",
  "        remove: function () { for (var i = 0; i < arguments.length; i++) { var v = String(arguments[i]); state.classes = state.classes.filter(function (c) { return c !== v; }); } },",
  "        toggle: function (v, on) { if (on === undefined) on = state.classes.indexOf(String(v)) < 0; if (on) classList.add(v); else classList.remove(v); }",
  "      };",
  "      var host = {",
  "        setAttribute: function (k, v) { state.attributes[String(k)] = String(v); },",
  "        removeAttribute: function (k) { delete state.attributes[String(k)]; },",
  "        appendChild: function () {},",
  "        querySelector: function () { return null; },",
  "        querySelectorAll: function () { return []; },",
  "        classList: classList,",
  "        get innerHTML() { return state.innerHTML; },",
  "        set innerHTML(v) { state.innerHTML = String(v); },",
  "        get textContent() { return state.textContent; },",
  "        set textContent(v) { state.textContent = String(v); }",
  "      };",
  "      var done = function () { self.postMessage({ id: data.id, state: state }); };",
  "      Promise.resolve(fn(host, data.code)).then(done, fail);",
  "    } else {",
  "      Promise.resolve(fn(null, data.code)).then(function (value) { self.postMessage({ id: data.id, value: value == null ? null : String(value) }); }, fail);",
  "    }",
  "  } catch (error) { fail(error); }",
  "};",
].join("\n");

let workerUrl: string | undefined;

/** Node tests and unusual hosts have no Web Worker: fall back to a deadline, not a crash. */
export function canSandbox(): boolean {
  return typeof Worker !== "undefined";
}

export const defaultWorkerFactory: WorkerFactory = () => {
  if (!workerUrl)
    workerUrl = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }));
  return new Worker(workerUrl) as unknown as SandboxWorker;
};

let seq = 0;

interface SandboxOptions {
  pluginId: string;
  source: string;
  code: string;
  mode: "render" | "value";
  ms: number;
  factory?: WorkerFactory;
}

/** Execute one renderer call in a worker; a timeout terminates the worker outright. */
function run(options: SandboxOptions): Promise<unknown> {
  const { pluginId, source, code, mode, ms, factory = defaultWorkerFactory } = options;
  const id = ++seq;
  const worker = factory();
  let timer: ReturnType<typeof setTimeout> | undefined;

  return new Promise<unknown>((resolve, reject) => {
    const finish = (value: unknown, error?: unknown) => {
      if (timer !== undefined) clearTimeout(timer);
      worker.terminate();
      if (error) reject(error);
      else resolve(value);
    };
    worker.onmessage = (event) => {
      const data = event.data as {
        id?: number;
        error?: string;
        state?: SandboxRenderResult;
        value?: string | null;
      };
      if (data?.id !== id) return;
      if (data.error) finish(undefined, new Error(data.error));
      else finish(mode === "render" ? (data.state ?? null) : (data.value ?? null));
    };
    worker.onerror = (event) => finish(undefined, new Error(String(event)));
    timer = setTimeout(() => {
      // Terminate first: the worker may be spinning synchronously and will never post a result.
      worker.terminate();
      finish(undefined, new PluginTimeoutError(pluginId, `renderer:${mode}`, ms));
    }, ms);
    worker.postMessage({ id, source, code, mode });
  });
}

/** Render into a DOM-shaped state object, then replay onto the real host on the main thread. */
export async function sandboxRender(
  options: Omit<SandboxOptions, "mode">,
): Promise<SandboxRenderResult> {
  const result = await run({ ...options, mode: "render" });
  if (!result || typeof result !== "object") throw new Error("Sandbox returned no DOM state");
  return result as SandboxRenderResult;
}

/** Run a pure `exportHtml` / `exportDataUri` function and return its string result. */
export async function sandboxValue(options: Omit<SandboxOptions, "mode">): Promise<string | null> {
  return (await run({ ...options, mode: "value" })) as string | null;
}

/**
 * Apply the captured sandbox state to a live element.
 *
 * The worker isolates execution, not the markup it returns: sanitise before touching innerHTML
 * so a plugin cannot inject scripts, event handlers or credential-exfiltrating URLs.
 */
export function replay(host: HTMLElement, result: SandboxRenderResult, fallback: string): void {
  const html = result.html || result.textContent || fallback;
  host.innerHTML = sanitizePluginHtml(html);
  const attrs = sanitizePluginAttributes(result.attributes);
  for (const [name, value] of Object.entries(attrs)) host.setAttribute(name, value);
  for (const name of sanitizePluginClasses(result.classes)) host.classList.add(name);
}
