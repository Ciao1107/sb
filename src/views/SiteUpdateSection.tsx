import { useEffect, useRef, useState } from "react";
import { useI18n, type MessageKey } from "../app/i18n";
import { Button, Dialog, Spinner } from "../components/ui";
import {
  CURRENT_SITE, awaitSiteOperation, checkReloadStorage, fetchSiteIdentity, getSiteReloadOutcome, rememberReloadTarget,
  sameSiteIdentity, throwIfSiteAborted, type SiteIdentity,
} from "../lib/siteUpdate";
import { activateTarget } from "../lib/siteWorker";
import styles from "./SiteUpdateSection.module.css";

export function SiteUpdateSection() {
  return CURRENT_SITE ? <SiteUpdatePanel site={CURRENT_SITE} /> : null;
}

function SiteUpdatePanel({ site }: { site: SiteIdentity }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<MessageKey | null>(() => {
    const result = getSiteReloadOutcome();
    return result === "applied" ? "Update applied" : result === "not-switched" ? "Update did not switch" :
      result === "unavailable" ? "Reload verification unavailable" : null;
  });
  const [remote, setRemote] = useState<SiteIdentity | null>(null);
  const [busy, setBusy] = useState<"checking" | "loading" | null>(null);
  const [confirmation, setConfirmation] = useState<SiteIdentity | null>(null);
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => { operation.current?.abort(); }, []);

  function begin(kind: "checking" | "loading") {
    if (operation.current) return null;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(kind);
    setStatus(kind === "checking" ? "Checking..." : "Preparing site update...");
    return controller;
  }

  function finish(controller: AbortController) {
    if (operation.current !== controller) return;
    operation.current = null;
    if (!controller.signal.aborted) setBusy(null);
  }

  async function check() {
    const controller = begin("checking");
    if (!controller) return;
    setRemote(null);
    try {
      const identity = await fetchSiteIdentity(new URL(".", location.href).href, controller.signal);
      throwIfSiteAborted(controller.signal);
      setRemote(identity);
      setStatus(sameSiteIdentity(site, identity) ? "Already current" : "Another site build is available");
    } catch {
      if (!controller.signal.aborted) setStatus("Site update check failed or unavailable");
    } finally { finish(controller); }
  }

  async function load(target: SiteIdentity) {
    const controller = begin("loading");
    if (!controller) return;
    setConfirmation(null);
    const { signal } = controller;
    let reloading = false;
    try {
      const base = new URL(".", location.href).href;
      const deployed = await fetchSiteIdentity(base, signal);
      throwIfSiteAborted(signal);
      if (!sameSiteIdentity(target, deployed)) {
        setRemote(null);
        setStatus("The deployed build changed. Check again before loading.");
        return;
      }
      const sw = window.isSecureContext ? navigator.serviceWorker : undefined;
      const reg = sw ? await awaitSiteOperation(() => sw.getRegistration(location.href), signal, 5000) : undefined;
      throwIfSiteAborted(signal);
      if ((reg && (reg.scope !== base || reg.active?.scriptURL !== new URL("sw.js", base).href)) || (!reg && sw?.controller)) {
        setStatus("No matching site worker; reload manually");
        return;
      }
      try { checkReloadStorage(window.sessionStorage, base, target); }
      catch { setStatus("Reload verification unavailable"); return; }
      if (reg && sw) await activateTarget(reg, base, target, signal, sw);
      throwIfSiteAborted(signal);
      // Record an attempt only when this document is about to reload.
      try { rememberReloadTarget(window.sessionStorage, base, target); }
      catch { setStatus("Reload verification unavailable"); return; }
      setStatus("Preparing update; reloading");
      window.location.reload();
      reloading = true;
    } catch {
      if (!signal.aborted) setStatus("Update preparation failed; current page is unchanged");
    } finally { if (!reloading) finish(controller); }
  }

  const different = remote && !sameSiteIdentity(site, remote) ? remote : null;
  return (
    <section className={styles.panel} aria-label={t("Site update")}>
      <h2 className={`list-section-title ${styles.title}`}>{t("Site update")}</h2>
      <dl className={styles.details}>
        <div className={styles.detail}><dt>{t("Dashboard version")}</dt><dd><bdi>{site.version}</bdi></dd></div>
        <div className={styles.detail}><dt>{t("Build ID")}</dt><dd><code dir="ltr">{site.buildId}</code></dd></div>
        {remote && <>
          <div className={styles.detail}><dt>{t("Deployed version")}</dt><dd><bdi>{remote.version}</bdi></dd></div>
          <div className={styles.detail}><dt>{t("Deployed build ID")}</dt><dd><code dir="ltr">{remote.buildId}</code></dd></div>
        </>}
      </dl>
      <p className={styles.feedback} role="status" aria-live="polite" aria-atomic="true">
        {t(status ?? "Check the build deployed on this site.")}
      </p>
      <div className={styles.actions}>
        <Button className={styles.action} disabled={busy !== null} onClick={() => void check()}>
          {busy === "checking" && <Spinner />}{t("Check site update")}
        </Button>
        {different && <Button className={styles.action} variant="primary" disabled={busy !== null} onClick={() => setConfirmation(different)}>
          {busy === "loading" && <Spinner />}{t("Load deployed build")}
        </Button>}
      </div>
      {confirmation && <Dialog onClose={() => setConfirmation(null)}>
        <h3>{t("Load deployed build")}</h3>
        <p className="dialog-message"><bdi>{confirmation.version}</bdi> · <code dir="ltr">{confirmation.buildId}</code></p>
        <p className="dialog-message">{t("Reload now? Unsaved changes may be lost.")}</p>
        <div className="row-actions dialog-actions">
          <Button onClick={() => setConfirmation(null)}>{t("Cancel")}</Button>
          <Button variant="primary" onClick={() => void load(confirmation)}>{t("Reload page")}</Button>
        </div>
      </Dialog>}
    </section>
  );
}
