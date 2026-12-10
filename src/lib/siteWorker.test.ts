import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activateTarget } from "./siteWorker";
import { sameSiteIdentity, type SiteIdentity } from "./siteUpdate";

const BASE = "https://dashboard.test/sub/app/";
const SCRIPT = `${BASE}sw.js`;
const OLD: SiteIdentity = { version: "0.1.0", buildId: "a".repeat(20) };
const TARGET: SiteIdentity = { version: "0.2.0", buildId: "b".repeat(20) };

// A paired MessagePort transport only. No activation or identity code is mocked.
// Promise microtasks are intentional: fake timers control deadlines, not delivery.
class Port extends EventTarget {
  peer: Port | null = null;
  closed = false;
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  start() { /* MessageChannel delivery is automatic for onmessage. */ }
  close() { this.closed = true; }
  postMessage(data: unknown) {
    const peer = this.peer;
    void Promise.resolve().then(() => {
      if (!peer || peer.closed) return;
      const event = new MessageEvent<unknown>("message", { data });
      peer.onmessage?.(event);
      peer.dispatchEvent(event);
    });
  }
}
class Channel {
  port1 = new Port();
  port2 = new Port();
  constructor() { this.port1.peer = this.port2; this.port2.peer = this.port1; }
}
class Worker extends EventTarget {
  scriptURL = SCRIPT;
  state: ServiceWorkerState = "installed";
  identity: unknown;
  reply = true;
  onSkip: (() => void) | undefined;
  constructor(identity: unknown) { super(); this.identity = identity; }
  postMessage = vi.fn((message: unknown, transfer?: Transferable[]) => {
    const type = (message as { type?: string }).type;
    if (type === "DASHBOARD_IDENTITY" && this.reply) {
      const port = transfer?.[0] as MessagePort | undefined;
      if (!port) throw new Error("identity query must transfer a MessagePort");
      port.postMessage(this.identity);
    }
    if (type === "SKIP_WAITING") this.onSkip?.();
  });
  asWorker() { return this as unknown as ServiceWorker; }
  messages(type: string) {
    return this.postMessage.mock.calls.filter(([message]) =>
      (message as { type?: string }).type === type);
  }
}
class Container extends EventTarget {
  controller: ServiceWorker | null = null;
  control(worker: Worker) {
    worker.state = "activated";
    this.controller = worker.asWorker();
    this.dispatchEvent(new Event("controllerchange"));
  }
  asContainer() { return this as unknown as ServiceWorkerContainer; }
}
function scenario() {
  const active = new Worker(OLD); active.state = "activated";
  const waiting = new Worker(TARGET);
  const container = new Container(); container.controller = active.asWorker();
  const reg = Object.assign(new EventTarget(), {
    scope: BASE, active: active.asWorker(), waiting: waiting.asWorker() as ServiceWorker | null,
    installing: null as ServiceWorker | null,
    update: vi.fn<() => Promise<ServiceWorkerRegistration>>(),
  });
  reg.update.mockImplementation(async () => reg as unknown as ServiceWorkerRegistration);
  const signal = new AbortController();
  const run = () => activateTarget(reg as unknown as ServiceWorkerRegistration,
    BASE, TARGET, signal.signal, container.asContainer());
  return { active, waiting, container, reg, signal, run };
}
async function deliver() {
  // Drain the bounded async identity/update chain without advancing any deadline.
  for (let index = 0; index < 20; index++) await Promise.resolve();
}

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("MessageChannel", Channel); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("sameSiteIdentity", () => {
  it("compares both version and buildId, not object identity or just the hash", () => {
    expect(sameSiteIdentity(TARGET, { ...TARGET })).toBe(true);
    expect(sameSiteIdentity(TARGET, { ...TARGET, version: "0.3.0" })).toBe(false);
    expect(sameSiteIdentity(TARGET, { ...TARGET, buildId: OLD.buildId })).toBe(false);
  });
});

describe("activateTarget: injected container and MessageChannel contract", () => {
  it.each(["https://dashboard.test/", `${BASE}other/`, `${BASE}?scope=1`])(
    "rejects non-exact registration scope %s before update/skip", async scope => {
      const s = scenario(); s.reg.scope = scope;
      await expect(s.run()).rejects.toThrow();
      expect(s.reg.update).not.toHaveBeenCalled();
      expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(0);
    });
  it.each([`${BASE}other.js`, `${SCRIPT}?v=2`, "https://elsewhere.test/sub/app/sw.js"])(
    "rejects active script that is not exactly scope sw.js: %s", async script => {
      const s = scenario(); s.active.scriptURL = script;
      await expect(s.run()).rejects.toThrow();
      expect(s.reg.update).not.toHaveBeenCalled();
      expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(0);
    });
  it.each([
    { ...TARGET, buildId: OLD.buildId },
    { ...TARGET, version: "9.9.9" },
    { ...TARGET, url: "https://elsewhere.test/" },
    { version: TARGET.version },
    null,
  ])("rejects wrong or non-strict waiting identity without SKIP_WAITING: %j", async identity => {
    const s = scenario(); s.waiting.identity = identity;
    await expect(s.run()).rejects.toThrow();
    expect(s.waiting.messages("DASHBOARD_IDENTITY")).toHaveLength(1);
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(0);
  });
  it("rejects wrong waiting script without querying or activating that worker", async () => {
    const s = scenario(); s.waiting.scriptURL = `${BASE}other.js`;
    await expect(s.run()).rejects.toThrow();
    expect(s.waiting.messages("DASHBOARD_IDENTITY")).toHaveLength(0);
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(0);
  });
  it.each(["waiting", "installing"] as const)("rejects foreign %s script before registration.update", async slot => {
    const s = scenario();
    const other = new Worker(TARGET); other.scriptURL = `${BASE}foreign.js`;
    s.reg[slot] = other.asWorker();
    await expect(s.run()).rejects.toThrow();
    expect(s.reg.update).not.toHaveBeenCalled();
    expect(other.postMessage).not.toHaveBeenCalled();
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(0);
  });
  it("recognizes the same target controller activated while update is pending", async () => {
    const s = scenario(); s.active.identity = TARGET; s.active.state = "activating"; s.reg.waiting = null;
    s.reg.update.mockImplementation(async () => {
      s.active.state = "activated";
      return s.reg as unknown as ServiceWorkerRegistration;
    });
    await expect(s.run()).resolves.toBeUndefined();
    expect(s.reg.update).toHaveBeenCalledOnce();
    expect(s.active.messages("DASHBOARD_IDENTITY")).toHaveLength(1);
    expect(s.active.messages("SKIP_WAITING")).toHaveLength(0);
  });
  it("queries exact waiting identity, skips only that worker, and waits for actual controller identity", async () => {
    const s = scenario(); let completed = false;
    const pending = s.run().then(() => { completed = true; });
    await deliver();
    expect(s.waiting.messages("DASHBOARD_IDENTITY")[0]?.[0]).toEqual({ type: "DASHBOARD_IDENTITY" });
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(1);
    expect(s.active.messages("SKIP_WAITING")).toHaveLength(0);
    expect(completed).toBe(false);
    const controller = new Worker(TARGET);
    s.container.control(controller);
    await pending;
    expect(controller.messages("DASHBOARD_IDENTITY")).toHaveLength(1);
    expect(completed).toBe(true);
  });
  it("handles synchronous controllerchange from SKIP_WAITING without losing the event", async () => {
    const s = scenario();
    s.waiting.onSkip = () => s.container.control(s.waiting);
    await expect(s.run()).resolves.toBeUndefined();
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(1);
  });
  it("does not accept same-URL controller with wrong version despite matching buildId", async () => {
    const s = scenario();
    const pending = expect(s.run()).rejects.toThrow();
    await deliver();
    s.container.control(new Worker({ ...TARGET, version: "9.9.9" }));
    await vi.advanceTimersByTimeAsync(120_000);
    await pending;
  });
  it("does not accept the right identity from a controller at another script URL", async () => {
    const s = scenario();
    const pending = expect(s.run()).rejects.toThrow();
    await deliver();
    const other = new Worker(TARGET); other.scriptURL = `${BASE}other.js`;
    s.container.control(other);
    await vi.advanceTimersByTimeAsync(120_000);
    await pending;
  });
  it("succeeds immediately when the activated same-URL controller already matches both fields", async () => {
    const s = scenario(); s.active.identity = { ...TARGET }; s.reg.waiting = null;
    await expect(s.run()).resolves.toBeUndefined();
    expect(s.active.messages("DASHBOARD_IDENTITY")).toHaveLength(1);
    expect(s.active.messages("SKIP_WAITING")).toHaveLength(0);
    expect(s.waiting.postMessage).not.toHaveBeenCalled();
  });
  it("does not treat an installed same-identity controller as already activated", async () => {
    const s = scenario(); s.active.identity = { ...TARGET }; s.active.state = "installed";
    s.waiting.onSkip = () => s.container.control(s.waiting);
    await expect(s.run()).resolves.toBeUndefined();
    expect(s.reg.update).toHaveBeenCalledTimes(1);
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(1);
  });
  it("accepts a waiting worker delivered by updatefound after the update check", async () => {
    const s = scenario(); s.reg.waiting = null;
    s.waiting.onSkip = () => s.container.control(s.waiting);
    const pending = s.run();
    await deliver();
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(0);
    s.reg.waiting = s.waiting.asWorker();
    s.reg.dispatchEvent(new Event("updatefound"));
    await expect(pending).resolves.toBeUndefined();
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(1);
  });
  it("accepts a verified controller claimed by another tab without ever observing a waiting worker", async () => {
    const s = scenario(); s.reg.waiting = null;
    const pending = s.run();
    await deliver();
    expect(s.reg.update).toHaveBeenCalledOnce();
    const current = new Worker(TARGET);
    s.container.control(current);
    await expect(pending).resolves.toBeUndefined();
    expect(current.messages("DASHBOARD_IDENTITY")).toHaveLength(1);
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(0);
  });
  it("keeps waiting when a different same-URL build temporarily takes control", async () => {
    const s = scenario(); let completed = false;
    const pending = s.run().then(() => { completed = true; });
    await deliver();
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(1);
    s.container.control(new Worker({ ...TARGET, buildId: "c".repeat(20) }));
    await deliver();
    expect(completed).toBe(false);
    s.container.control(s.waiting);
    await pending;
    expect(completed).toBe(true);
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(1);
  });
  it("bounds controller activation silence after a valid waiting identity", async () => {
    const s = scenario();
    const pending = expect(s.run()).rejects.toThrow();
    await deliver();
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(120_000);
    await pending;
  });
  it("does not finish when the activated controller fails to answer its identity query", async () => {
    const s = scenario();
    const pending = expect(s.run()).rejects.toThrow();
    await deliver();
    const current = new Worker(TARGET); current.reply = false;
    s.container.control(current);
    await vi.advanceTimersByTimeAsync(120_000);
    await pending;
    expect(current.messages("DASHBOARD_IDENTITY")).toHaveLength(1);
  });
  it("rejects pre-aborted work without updating or sending SKIP_WAITING", async () => {
    const s = scenario(); s.signal.abort();
    await expect(s.run()).rejects.toThrow();
    expect(s.reg.update).not.toHaveBeenCalled();
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(0);
  });
  it("cancels a pending reg.update and ignores its later completion", async () => {
    const s = scenario(); let release: (() => void) | undefined;
    s.reg.update.mockImplementation(() => new Promise(resolve => {
      release = () => resolve(s.reg as unknown as ServiceWorkerRegistration);
    }));
    const pending = expect(s.run()).rejects.toThrow();
    await deliver(); expect(s.reg.update).toHaveBeenCalledTimes(1);
    s.signal.abort(); await pending;
    release?.(); await deliver();
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(0);
  });
  it("cancels a waiting-worker identity query and never activates it afterwards", async () => {
    const s = scenario(); s.waiting.reply = false;
    const pending = expect(s.run()).rejects.toThrow();
    await deliver(); expect(s.waiting.messages("DASHBOARD_IDENTITY")).toHaveLength(1);
    s.signal.abort(); await pending;
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(0);
  });
  it("cancels during controller wait without pretending to undo SKIP_WAITING", async () => {
    const s = scenario();
    const pending = expect(s.run()).rejects.toThrow();
    await deliver(); expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(1);
    s.signal.abort(); await pending;
    s.container.control(s.waiting); await deliver();
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(1);
  });
  it("bounds a never-settling registration update", async () => {
    const s = scenario(); s.reg.update.mockImplementation(() => new Promise(() => {}));
    const pending = expect(s.run()).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(120_000); await pending;
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(0);
  });
  it("bounds waiting-worker identity silence without activating that worker", async () => {
    const s = scenario(); s.waiting.reply = false;
    const pending = expect(s.run()).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(120_000); await pending;
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(0);
  });
  it("bounds absent installing/waiting worker instead of hanging after update", async () => {
    const s = scenario(); s.reg.waiting = null;
    const pending = expect(s.run()).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(120_000); await pending;
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(0);
  });
  it("rejects update failure and does not activate even an apparently valid waiting worker", async () => {
    const s = scenario(); s.reg.update.mockRejectedValue(new Error("network unavailable"));
    await expect(s.run()).rejects.toThrow();
    expect(s.waiting.messages("SKIP_WAITING")).toHaveLength(0);
  });
});
