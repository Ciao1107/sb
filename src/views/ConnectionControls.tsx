import type { ConnectionDisplayMode } from "../app/connectionDisplayPreferences";
import type { ConnectionSortDirection, ConnectionSortMode } from "../app/connectionPreferences";
import { useI18n, type MessageKey } from "../app/i18n";
import { Button, Field, Select } from "../components/ui";
import { emptyConnectionFilters, validConnectionFilters, type ConnectionFilters } from "../lib/connectionQuery";
import styles from "./ConnectionsView.module.css";

export const CONNECTION_SORT_OPTIONS: { value: ConnectionSortMode; label: MessageKey }[] = [
  { value: "date", label: "By date" },
  { value: "source", label: "Source IP" },
  { value: "uplinkRate", label: "Upload speed" },
  { value: "downlinkRate", label: "Download speed" },
  { value: "uplinkTotal", label: "Uploaded total" },
  { value: "downlinkTotal", label: "Downloaded total" },
  { value: "traffic", label: "By traffic" },
  { value: "trafficTotal", label: "By traffic total" },
];

const METRICS = [
  { key: "uplinkRate", label: "Upload speed", unit: "KiB/s" },
  { key: "downlinkRate", label: "Download speed", unit: "KiB/s" },
  { key: "uplinkTotal", label: "Uploaded total", unit: "MiB" },
  { key: "downlinkTotal", label: "Downloaded total", unit: "MiB" },
] as const;

export function ConnectionControls(props: {
  filters: ConnectionFilters;
  onFilters: (filters: ConnectionFilters) => void;
  sort: ConnectionSortMode;
  onSort: (sort: ConnectionSortMode) => void;
  direction: ConnectionSortDirection;
  onDirection: (direction: ConnectionSortDirection) => void;
  open: boolean;
  display: ConnectionDisplayMode;
  onDisplay: (display: ConnectionDisplayMode) => void;
  tableMode: boolean;
  sources: string[];
  summary: string;
}) {
  const { t } = useI18n();
  const f = props.filters;
  const activeCount = Object.values(f).filter((value) => value.trim() !== "").length;
  const valid = validConnectionFilters(f);
  const update = (key: keyof ConnectionFilters, value: string) => props.onFilters({ ...f, [key]: value });
  return (
    <section id="connection-tools" className={styles.controls} hidden={!props.open} aria-label={t("Filters, sorting and display")}>
      <p className={styles.toolsSummary}>{props.summary}</p>
      <div className={styles.sortGrid}>
        <div className={styles.sourceField}>
          <Field label={t("Display mode")}>
            <Select value={props.display} onChange={props.onDisplay} options={[
              { value: "auto", label: props.display === "auto" ? `${t("Automatic")} (${t(props.tableMode ? "Table" : "Cards")})` : t("Automatic") },
              { value: "cards", label: t("Cards") },
              { value: "table", label: t("Table") },
            ]} />
          </Field>
        </div>
        <Field label={t("Sort By")}>
          <Select value={props.sort} onChange={props.onSort} options={CONNECTION_SORT_OPTIONS.map((option) => ({ ...option, label: t(option.label) }))} />
        </Field>
        <Field label={t("Sort direction")}>
          <Select value={props.direction} onChange={props.onDirection} options={[
            { value: "desc", label: t("Descending") },
            { value: "asc", label: t("Ascending") },
          ]} />
        </Field>
      </div>
      <div className={styles.filterGrid}>
        <div className={styles.sourceField}>
          <Field label={t("Source IP")}>
            <input className="input" list="connections-source-options" value={f.source} onChange={(event) => update("source", event.target.value)} placeholder="192.168.1.2, 2001:db8::2" autoCapitalize="none" spellCheck={false} />
          </Field>
          <datalist id="connections-source-options">
            {props.sources.map((source) => <option key={source} value={source} />)}
          </datalist>
        </div>
        <Field label={t("Network")}>
          <Select value={f.network} onChange={(value) => update("network", value)} options={[
            { value: "", label: t("All") }, { value: "tcp", label: "TCP" }, { value: "udp", label: "UDP" },
          ]} />
        </Field>
        <Field label={t("Inbound")}>
          <input className="input" value={f.inbound} onChange={(event) => update("inbound", event.target.value)} placeholder={t("Contains text")} />
        </Field>
        <Field label={t("Outbound")}>
          <input className="input" value={f.outbound} onChange={(event) => update("outbound", event.target.value)} placeholder={t("Contains text")} />
        </Field>
      </div>
      <p className="hint">{t("Exact source IPs; separate multiple IPs with commas. All filters are combined.")}</p>
      {METRICS.map(({ key, label, unit }) => (
        <fieldset className={styles.range} key={key}>
          <legend className="field-label">{t(label)} ({unit})</legend>
          <div className={styles.filterGrid}>
            {(["Min", "Max"] as const).map((bound) => (
              <Field key={bound} label={t(bound === "Min" ? "Minimum" : "Maximum")}>
                <input className="input" type="number" min="0" step="any" inputMode="decimal" value={f[`${key}${bound}`]} aria-invalid={!valid || undefined} aria-describedby={!valid ? "connection-filter-error" : undefined} onChange={(event) => update(`${key}${bound}`, event.target.value)} placeholder={t("No limit")} />
              </Field>
            ))}
          </div>
        </fieldset>
      ))}
      <p className="hint">{t("1 KiB = 1024 bytes; 1 MiB = 1048576 bytes. Empty bounds are unlimited.")}</p>
      {!valid && <p id="connection-filter-error" className="hint" role="alert">{t("Enter non-negative numbers; minimum must not exceed maximum.")}</p>}
      <Button onClick={() => props.onFilters(emptyConnectionFilters())} disabled={activeCount === 0}>{t("Reset filters")}</Button>
    </section>
  );
}
