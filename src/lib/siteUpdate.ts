export interface SiteIdentity { version: string; buildId: string }

export const CURRENT_SITE: SiteIdentity | null =
  typeof __DASHBOARD_IDENTITY__ === "undefined" ? null : __DASHBOARD_IDENTITY__;

const MAX_METADATA_BYTES = 16 * 1024;
const RELOAD_TARGET_TTL = 120_000;

type ReloadStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function isSiteIdentity(value: unknown): value is SiteIdentity {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return Object.keys(item).sort().join(",") === "buildId,version" &&
    typeof item.version === "string" && /^[0-9A-Za-z.+-]{1,64}$/.test(item.version) &&
    typeof item.buildId === "string" && /^[a-f0-9]{20}$/.test(item.buildId);
}

export function sameSiteIdentity(a: SiteIdentity, b: SiteIdentity): boolean {
  return a.version === b.version && a.buildId === b.buildId;
}

function abortError() { return new DOMException("Aborted", "AbortError"); }

export function throwIfSiteAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

// Browser registration/update promises are not abortable. Stop waiting and ignore late completion.
export function awaitSiteOperation<T>(start: () => Promise<T>, signal: AbortSignal, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); signal.removeEventListener("abort", aborted); };
    const aborted = () => { cleanup(); reject(abortError()); };
    const timer = setTimeout(() => { cleanup(); reject(new Error("Site operation timed out")); }, ms);
    signal.addEventListener("abort", aborted, { once: true });
    if (signal.aborted) { aborted(); return; }
    try {
      void start().then(
        (value) => { cleanup(); resolve(value); },
        (error: unknown) => { cleanup(); reject(error); },
      );
    } catch (error) { cleanup(); reject(error); }
  });
}

export async function fetchSiteIdentity(base: string, signal?: AbortSignal): Promise<SiteIdentity> {
  const root = new URL(base);
  if (!/^https?:$/.test(root.protocol) || root.username || root.password || root.search || root.hash || !root.pathname.endsWith("/")) {
    throw new Error("Invalid dashboard base");
  }
  const url = new URL("dashboard-version.json", root);
  throwIfSiteAborted(signal);
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(abort, 8000);
  try {
    const response = await fetch(url, {
      method: "GET", mode: "same-origin", cache: "no-store", credentials: "omit", redirect: "error", signal: controller.signal,
    });
    if (!response.ok || response.redirected || response.url !== url.href) {
      void response.body?.cancel().catch(() => {});
      throw new Error("Metadata request failed");
    }
    if (Number(response.headers.get("content-length")) > MAX_METADATA_BYTES) {
      void response.body?.cancel().catch(() => {});
      throw new Error("Metadata too large");
    }
    if (!response.body) throw new Error("Metadata body unavailable");
    const reader = response.body.getReader();
    const bytes = new Uint8Array(MAX_METADATA_BYTES);
    let size = 0;
    try {
      while (true) {
        throwIfSiteAborted(controller.signal);
        const { done, value } = await reader.read();
        if (done) break;
        if (size + value.byteLength > bytes.byteLength) {
          void reader.cancel().catch(() => {});
          throw new Error("Metadata too large");
        }
        bytes.set(value, size);
        size += value.byteLength;
      }
    } finally { reader.releaseLock(); }
    throwIfSiteAborted(controller.signal);
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)));
    if (!isSiteIdentity(value)) throw new Error("Invalid metadata");
    return value;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
  }
}

export function reloadTargetKey(scope: string): string { return `dashboard-site-update:${scope}`; }

export function rememberReloadTarget(storage: ReloadStorage, scope: string, target: SiteIdentity, now = Date.now()): void {
  storage.setItem(reloadTargetKey(scope), JSON.stringify({ target, expiresAt: now + RELOAD_TARGET_TTL }));
}

export function consumeReloadTarget(storage: ReloadStorage, scope: string, current: SiteIdentity, now = Date.now()): "applied" | "not-switched" | null {
  const key = reloadTargetKey(scope);
  const raw = storage.getItem(key);
  if (raw === null) return null;
  storage.removeItem(key);
  if (raw.length > 256) return null;
  let item: { target?: unknown; expiresAt?: unknown } | null;
  try { item = JSON.parse(raw) as typeof item; } catch { return null; }
  if (!item || typeof item.expiresAt !== "number" || !Number.isSafeInteger(item.expiresAt) ||
    item.expiresAt <= now || item.expiresAt > now + RELOAD_TARGET_TTL || !isSiteIdentity(item.target)) return null;
  return sameSiteIdentity(item.target, current) ? "applied" : "not-switched";
}

export function checkReloadStorage(storage: ReloadStorage, scope: string, target: SiteIdentity): void {
  const key = `${reloadTargetKey(scope)}:probe`;
  storage.setItem(key, JSON.stringify({ target, expiresAt: Date.now() + RELOAD_TARGET_TTL }));
  storage.removeItem(key);
}

type ReloadOutcome = ReturnType<typeof consumeReloadTarget> | "unavailable";
let documentReloadOutcome: ReloadOutcome = null;

// Capture at document startup; entering Settings may depend on a slow daemon connection.
export function captureSiteReloadOutcome(readStorage: () => ReloadStorage, scope: string, current: SiteIdentity): void {
  try { documentReloadOutcome = consumeReloadTarget(readStorage(), scope, current); }
  catch { documentReloadOutcome = "unavailable"; }
}

export function getSiteReloadOutcome(): ReloadOutcome { return documentReloadOutcome; }
