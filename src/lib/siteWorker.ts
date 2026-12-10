import { awaitSiteOperation, isSiteIdentity, sameSiteIdentity, throwIfSiteAborted, type SiteIdentity } from "./siteUpdate";

function stopped() { return new DOMException("Aborted", "AbortError"); }

export function workerIdentity(worker: ServiceWorker, signal: AbortSignal): Promise<SiteIdentity> {
  return new Promise((resolve, reject) => {
    throwIfSiteAborted(signal);
    const channel = new MessageChannel();
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      channel.port1.close();
      channel.port2.close();
    };
    const fail = (error: unknown) => { cleanup(); reject(error); };
    const abort = () => fail(stopped());
    const timer = setTimeout(() => fail(new Error("Worker identity timed out")), 4000);
    signal.addEventListener("abort", abort, { once: true });
    channel.port1.onmessage = (event: MessageEvent<unknown>) => {
      if (isSiteIdentity(event.data)) { cleanup(); resolve(event.data); }
      else fail(new Error("Invalid worker identity"));
    };
    channel.port1.onmessageerror = () => fail(new Error("Unreadable worker identity"));
    try { worker.postMessage({ type: "DASHBOARD_IDENTITY" }, [channel.port2]); }
    catch (error) { fail(error); }
  });
}

type ObservedIdentity = { state: "checking" } | { state: "known"; matches: boolean };

function waitForTargetControl(
  reg: ServiceWorkerRegistration,
  container: ServiceWorkerContainer,
  script: string,
  target: SiteIdentity,
  original: ServiceWorker | null,
  signal: AbortSignal,
): Promise<ServiceWorker> {
  return new Promise((resolve, reject) => {
    throwIfSiteAborted(signal);
    const originalActivated = original?.state === "activated";
    const probes = new AbortController();
    const observed = new Set<ServiceWorker>();
    const waitingChecks = new WeakMap<ServiceWorker, ObservedIdentity>();
    const controllerChecks = new WeakMap<ServiceWorker, ObservedIdentity>();
    const prompted = new WeakSet<ServiceWorker>();
    let settled = false;

    const cleanup = () => {
      settled = true;
      clearTimeout(timer);
      reg.removeEventListener("updatefound", changed);
      container.removeEventListener("controllerchange", changed);
      signal.removeEventListener("abort", abort);
      for (const worker of observed) worker.removeEventListener("statechange", changed);
      observed.clear();
      probes.abort();
    };
    const fail = (error: unknown) => { cleanup(); reject(error); };
    const abort = () => fail(stopped());
    const timer = setTimeout(() => fail(new Error("Target worker did not take control in time")), 45_000);

    function probe(worker: ServiceWorker, results: WeakMap<ServiceWorker, ObservedIdentity>, onInvalid?: (error: unknown) => void) {
      results.set(worker, { state: "checking" });
      void workerIdentity(worker, probes.signal).then(
        (identity) => {
          if (settled) return;
          results.set(worker, { state: "known", matches: sameSiteIdentity(identity, target) });
          changed();
        },
        (error: unknown) => {
          if (settled) return;
          results.set(worker, { state: "known", matches: false });
          onInvalid?.(error);
          changed();
        },
      );
    }

    function changed() {
      if (settled) return;
      const current = container.controller;
      const waiting = reg.waiting;
      const next = new Set([current, waiting, reg.installing].filter((worker): worker is ServiceWorker => worker !== null));
      for (const worker of observed) {
        if (!next.has(worker)) { worker.removeEventListener("statechange", changed); observed.delete(worker); }
      }
      for (const worker of next) {
        if (!observed.has(worker)) { worker.addEventListener("statechange", changed); observed.add(worker); }
      }
      if (current && (current !== original || !originalActivated)) {
        if (current.scriptURL !== script) { fail(new Error("Controller script mismatch")); return; }
        if (current.state === "activated") {
          const checked = controllerChecks.get(current);
          if (checked?.state === "known" && checked.matches) { cleanup(); resolve(current); return; }
          if (!checked) probe(current, controllerChecks);
        }
      }
      if (!waiting || waiting.state !== "installed") return;
      if (waiting.scriptURL !== script) { fail(new Error("Waiting worker script mismatch")); return; }
      const checked = waitingChecks.get(waiting);
      if (!checked) {
        probe(waiting, waitingChecks, (error) => { if (reg.waiting === waiting) fail(error); });
      } else if (checked.state === "known") {
        if (!checked.matches) { fail(new Error("Waiting worker identity mismatch")); return; }
        if (!prompted.has(waiting)) {
          prompted.add(waiting);
          try { waiting.postMessage({ type: "SKIP_WAITING" }); }
          catch (error) { fail(error); }
        }
      }
    }

    reg.addEventListener("updatefound", changed);
    container.addEventListener("controllerchange", changed);
    signal.addEventListener("abort", abort, { once: true });
    changed();
  });
}

async function controlsTarget(container: ServiceWorkerContainer, script: string, target: SiteIdentity, signal: AbortSignal): Promise<boolean> {
  const current = container.controller;
  if (current?.scriptURL !== script || current.state !== "activated") return false;
  try {
    const identity = await workerIdentity(current, signal);
    return current === container.controller && current.state === "activated" && sameSiteIdentity(identity, target);
  } catch {
    throwIfSiteAborted(signal);
    return false;
  }
}

export async function activateTarget(
  reg: ServiceWorkerRegistration,
  base: string,
  target: SiteIdentity,
  signal: AbortSignal,
  container: ServiceWorkerContainer = navigator.serviceWorker,
): Promise<void> {
  throwIfSiteAborted(signal);
  const script = new URL("sw.js", base).href;
  const originalController = container.controller;
  if (reg.scope !== base || reg.active?.scriptURL !== script ||
    [reg.waiting, reg.installing, originalController].some(worker => worker !== null && worker.scriptURL !== script)) {
    throw new Error("Worker scope or script mismatch");
  }
  if (await controlsTarget(container, script, target, signal)) return;
  await awaitSiteOperation(() => reg.update(), signal, 15_000);
  if (await controlsTarget(container, script, target, signal)) return;
  const current = await waitForTargetControl(reg, container, script, target, originalController, signal);
  throwIfSiteAborted(signal);
  if (reg.scope !== base || current !== container.controller || current.state !== "activated") {
    throw new Error("Target controller changed");
  }
}
