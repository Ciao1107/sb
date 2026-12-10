/* global AbortController, DOMException, ReadableStream, Response */
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dashboardIdentity } from "../../scripts/dashboardVersion";
import { awaitSiteOperation, captureSiteReloadOutcome, checkReloadStorage, consumeReloadTarget, fetchSiteIdentity, getSiteReloadOutcome, isSiteIdentity, reloadTargetKey, rememberReloadTarget, sameSiteIdentity } from "./siteUpdate";

const BASE = "https://site.test/app/";
const PATH = BASE + "dashboard-version.json";
const A = { version: "0.2.0", buildId: "a".repeat(20) };
const B = { version: "0.2.0", buildId: "b".repeat(20) };

function response(body = JSON.stringify(A), options = {}, url = PATH) {
  const res = new Response(body, options);
  Object.defineProperty(res, "url", { value: url });
  return res;
}

function storage() {
  const map = new Map();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: (key) => { map.delete(key); },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("site update safeguards", () => {
  it("accepts only strict bounded identities and compares both fields", () => {
    expect(isSiteIdentity(A)).toBe(true);
    expect(isSiteIdentity({ ...A, url: "https://elsewhere.test/" })).toBe(false);
    expect(isSiteIdentity({ ...A, version: "x".repeat(65) })).toBe(false);
    expect(isSiteIdentity({ ...A, buildId: "a".repeat(19) })).toBe(false);
    expect(sameSiteIdentity(A, { ...A })).toBe(true);
    expect(sameSiteIdentity(A, B)).toBe(false);
    expect(sameSiteIdentity(A, { ...A, version: "0.2.1" })).toBe(false);
  });

  it("requests only the fixed subpath URL and omits credentials", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response());
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchSiteIdentity(BASE)).resolves.toEqual(A);
    const [[url, options]] = fetchMock.mock.calls;
    expect(url.href).toBe(PATH);
    expect(options).toMatchObject({ method: "GET", mode: "same-origin", credentials: "omit", cache: "no-store", redirect: "error" });
    expect(options).not.toHaveProperty("headers");
  });

  it.each(["", "https://site.test/app/another.json", "https://site.test/dashboard-version.json", "https://elsewhere.test/app/dashboard-version.json"])("rejects the wrong response URL %s", async (url) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(undefined, {}, url)));
    await expect(fetchSiteIdentity(BASE)).rejects.toThrow(/request failed/i);
  });

  it.each(["https://site.test/app", "https://site.test/app/?v=1", "https://user:pass@site.test/app/", "file:///tmp/dashboard/"])("rejects invalid base %s without a request", async (base) => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchSiteIdentity(base)).rejects.toThrow(/invalid dashboard base/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects HTTP failures, invalid JSON, an extra field and redirects", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(undefined, { status: 404 }))
      .mockResolvedValueOnce(response("{bad"))
      .mockResolvedValueOnce(response(JSON.stringify({ ...A, download: "https://elsewhere.test/" })))
      .mockRejectedValueOnce(new TypeError("redirect"));
    vi.stubGlobal("fetch", fetchMock);
    for (let i = 0; i < 4; i++) await expect(fetchSiteIdentity(BASE)).rejects.toThrow();
  });

  it("bounds streamed bodies even without a Content-Length", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(8192)); c.enqueue(new Uint8Array(8193)); }, cancel });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(stream)));
    await expect(fetchSiteIdentity(BASE)).rejects.toThrow(/too large/i);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("bounds a stalled metadata request and skips fetch for pre-abort", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    }));
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController(); controller.abort();
    await expect(fetchSiteIdentity(BASE, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).not.toHaveBeenCalled();
    const pending = expect(fetchSiteIdentity(BASE)).rejects.toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(8000);
    await pending;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops waiting for a stalled non-abortable browser operation", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const pending = expect(awaitSiteOperation(() => new Promise(() => {}), controller.signal, 25)).rejects.toThrow(/timed out/i);
    await vi.advanceTimersByTimeAsync(25);
    await pending;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("consumes scoped unexpired reload targets once and checks actual identity", () => {
    const store = storage();
    rememberReloadTarget(store, BASE, B, 10);
    expect(consumeReloadTarget(store, "https://site.test/other/", B, 11)).toBeNull();
    expect(consumeReloadTarget(store, BASE, A, 11)).toBe("not-switched");
    expect(consumeReloadTarget(store, BASE, B, 11)).toBeNull();
    rememberReloadTarget(store, BASE, B, 10);
    expect(consumeReloadTarget(store, BASE, B, 11)).toBe("applied");
    rememberReloadTarget(store, BASE, B, 10);
    expect(consumeReloadTarget(store, BASE, B, 120010)).toBeNull();
    store.setItem(reloadTargetKey(BASE), "{bad");
    expect(consumeReloadTarget(store, BASE, B, 11)).toBeNull();
    expect(store.getItem(reloadTargetKey(BASE))).toBeNull();
  });

  it("preserves the startup result for Settings mounted after receipt expiry", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10);
    const store = storage();
    rememberReloadTarget(store, BASE, B);
    captureSiteReloadOutcome(() => store, BASE, B);
    expect(store.getItem(reloadTargetKey(BASE))).toBeNull();
    vi.setSystemTime(121000);
    expect(getSiteReloadOutcome()).toBe("applied");
    rememberReloadTarget(store, BASE, B);
    captureSiteReloadOutcome(() => store, BASE, A);
    expect(getSiteReloadOutcome()).toBe("not-switched");
    captureSiteReloadOutcome(() => store, BASE, A);
    expect(getSiteReloadOutcome()).toBeNull();
  });

  it("probes storage without leaving a reload receipt", () => {
    const store = storage();
    checkReloadStorage(store, BASE, B);
    expect(store.getItem(`${reloadTargetKey(BASE)}:probe`)).toBeNull();
    expect(consumeReloadTarget(store, BASE, B)).toBeNull();
    captureSiteReloadOutcome(() => { throw new Error("storage blocked"); }, BASE, B);
    expect(getSiteReloadOutcome()).toBe("unavailable");
    captureSiteReloadOutcome(() => store, BASE, B);
  });

  it("does not assume blocked session storage recorded an update", () => {
    const unavailable = { ...storage(), setItem() { throw new Error("storage disabled"); } };
    expect(() => checkReloadStorage(unavailable, BASE, B)).toThrow(/disabled/);
    expect(() => rememberReloadTarget(unavailable, BASE, B)).toThrow(/disabled/);
    expect(consumeReloadTarget(unavailable, BASE, B)).toBeNull();
  });

  it("fingerprints new files reproducibly without git metadata", () => {
    const root = mkdtempSync(join(tmpdir(), "dashboard-id-"));
    try {
      mkdirSync(join(root, "src")); writeFileSync(join(root, "package.json"), "{}"); writeFileSync(join(root, "src/a.ts"), "one");
      const first = dashboardIdentity(root, "0.2.0");
      expect(dashboardIdentity(root, "0.2.0")).toEqual(first);
      writeFileSync(join(root, "src/new.ts"), "two");
      expect(dashboardIdentity(root, "0.2.0").buildId).not.toBe(first.buildId);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
