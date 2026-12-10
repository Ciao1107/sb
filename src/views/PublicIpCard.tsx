import { useEffect, useRef, useState } from "react";

import { useI18n } from "../app/i18n";
import { Icon } from "../components/Icon";
import { Card, DataLine, IconButton, Spinner } from "../components/ui";
import { fetchPublicIpInfo, publicIpRegion, type PublicIpInfo } from "../lib/publicIp";
import styles from "./OverviewView.module.css";

const IP_LOOKUP_TIMEOUT_MS = 8_000;

export function PublicIpCard() {
  const { t } = useI18n();
  const [info, setInfo] = useState<PublicIpInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const requestIdRef = useRef(0);

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), IP_LOOKUP_TIMEOUT_MS);
    setLoading(true);
    setError(false);
    void fetchPublicIpInfo(fetch, controller.signal)
      .then((parsed) => {
        if (!controller.signal.aborted) setInfo(parsed);
      })
      .catch(() => {
        if (requestIdRef.current === requestId) setError(true);
      })
      .finally(() => {
        window.clearTimeout(timeout);
        if (requestIdRef.current === requestId) setLoading(false);
      });
    return () => {
      window.clearTimeout(timeout);
      requestIdRef.current += 1;
      controller.abort();
    };
  }, [attempt]);

  const region = info ? publicIpRegion(info.countryCode) : null;
  return (
    <Card
      icon="language"
      title={t("Public IP")}
      actions={
        <IconButton title={t("Refresh IP information")} aria-label={t("Refresh IP information")} disabled={loading} onClick={() => setAttempt((value) => value + 1)}>
          {loading ? <Spinner /> : <Icon name="sync" size={14} />}
        </IconButton>
      }
    >
      {loading && info === null ? (
        <div className={styles.ipLoading}><Spinner /><span>{t("Loading...")}</span></div>
      ) : error && info === null ? (
        <button type="button" className={styles.ipRetry} onClick={() => setAttempt((value) => value + 1)}>
          <Icon name="warning_amber" size={15} />{t("Retry")}
        </button>
      ) : info ? (
        <>
          <DataLine label={t("Current public IP")} value={<span className={styles.ipValue}>{info.ip}</span>} mono />
          <DataLine
            label={t("IP region")}
            value={<span className={region === "domestic" ? styles.ipDomestic : styles.ipOverseas}>{t(region === "domestic" ? "Domestic" : "Overseas")} · {info.countryName} ({info.countryCode})</span>}
          />
          <div className={styles.ipServiceNote}>
            {t("IP detection service")}: {info.service}
            {info.service === "ipinfo.io" && <div>{t("Fallback when service is unavailable")}</div>}
          </div>
        </>
      ) : null}
    </Card>
  );
}
