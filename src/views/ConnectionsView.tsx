import { Code } from "@connectrpc/connect";
import { memo, useMemo, useState, type ComponentProps } from "react";

import type { ConnectionRow } from "../api/daemon";
import { formatBytes, formatClockTime, formatDateTime, formatDurationMs } from "../api/format";
import { useStream } from "../api/stream";
import {
  loadConnectionSortMode,
  loadConnectionSortDirection,
  loadConnectionStateFilter,
  saveConnectionSortMode,
  saveConnectionSortDirection,
  saveConnectionStateFilter,
  type ConnectionSortMode,
  type ConnectionSortDirection,
  type ConnectionStateFilter,
} from "../app/connectionPreferences";
import {
  loadConnectionDisplayMode,
  saveConnectionDisplayMode,
  type ConnectionDisplayMode,
} from "../app/connectionDisplayPreferences";
import { useApi, useIsMobile } from "../app/context";
import { showError } from "../app/errorStore";
import { useI18n, type MessageKey } from "../app/i18n";
import { Icon } from "../components/Icon";
import { PageHeader } from "../components/PageHeader";
import { StreamStates } from "../components/StreamBanner";
import { Badge, Button, DataLine, DetailSection, DetailShell, Spinner } from "../components/ui";
import { activeConnectionCount, canCloseAllConnections, createCloseAllAction } from "../lib/closeAllConnections";
import { connectionOverview } from "../lib/connectionPresentation";
import { emptyConnectionFilters, queryConnections, validConnectionFilters } from "../lib/connectionQuery";
import { CONNECTION_SORT_OPTIONS, ConnectionControls } from "./ConnectionControls";
import styles from "./ConnectionsView.module.css";

const STATE_OPTIONS: { value: ConnectionStateFilter; label: MessageKey }[] = [
  { value: "active", label: "Active" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All" },
];

const EMPTY_MESSAGES: Record<ConnectionStateFilter, MessageKey> = {
  active: "No active connections",
  closed: "No closed connections",
  all: "No connections",
};

export function ConnectionsView() {
  const api = useApi();
  const { t } = useI18n();
  const connections = useStream(api.connections);
  const isMobile = useIsMobile();
  const [stateFilter, setStateFilter] = useState<ConnectionStateFilter>(loadConnectionStateFilter);
  const [sortMode, setSortMode] = useState<ConnectionSortMode>(loadConnectionSortMode);
  const [direction, setDirection] = useState<ConnectionSortDirection>(loadConnectionSortDirection);
  const [filters, setFilters] = useState(emptyConnectionFilters);
  const [search, setSearch] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [displayMode, setDisplayMode] = useState<ConnectionDisplayMode>(loadConnectionDisplayMode);
  const tableMode = displayMode === "table" || (displayMode === "auto" && !isMobile);
  const setDisplay = (value: ConnectionDisplayMode) => {
    setDisplayMode(value);
    saveConnectionDisplayMode(value);
  };
  const [toolsOpen, setToolsOpen] = useState(false);
  const [closingAll, setClosingAll] = useState(false);
  const closeAllAction = useMemo(() => createCloseAllAction(
    () => api.closeAllConnections(), showError, setClosingAll,
  ), [api]);
  const activeCount = useMemo(() => activeConnectionCount(connections.data), [connections.data]);
  const stateCounts = useMemo(() => connectionOverview(connections.data.rows.values()), [connections.data.rows]);
  const sourceOptions = stateCounts.sources;
  const closeAllEnabled = canCloseAllConnections(connections, activeCount) && !closingAll;
  const closeAll = () => { void closeAllAction(closeAllEnabled); };

  const rows = useMemo(() => queryConnections(connections.data.rows.values(), {
    state: stateFilter, sort: sortMode, direction, search, filters,
  }), [connections.data.rows, stateFilter, sortMode, direction, search, filters]);

  const changeSort = (value: ConnectionSortMode) => {
    setSortMode(value);
    saveConnectionSortMode(value);
  };
  const changeDirection = (value: ConnectionSortDirection) => {
    setDirection(value);
    saveConnectionSortDirection(value);
  };
  const hasFilters = search.trim() !== "" || Object.values(filters).some((value) => value.trim() !== "");

  const detailRow = detailId !== null ? (connections.data.rows.get(detailId) ?? null) : null;
  const detailActive = detailRow?.closedAt === null;
  const detail = detailRow && (
    <DetailShell
      backLabel={t("Connections")}
      title={t("Connection")}
      accessory={
        <Badge tone={detailActive ? "good" : "danger"}>
          {detailActive ? t("Active") : t("Closed")}
        </Badge>
      }
      onClose={() => setDetailId(null)}
    >
      <ConnectionDetailBody row={detailRow} onClose={() => setDetailId(null)} />
    </DetailShell>
  );

  if (isMobile && detail) {
    return detail;
  }

  return (
    <div className="page">
      <PageHeader title={t("Connections")} />
      <ConnectionToolbar
        search={search}
        onSearch={setSearch}
        state={stateFilter}
        onState={(value) => {
          setStateFilter(value);
          saveConnectionStateFilter(value);
        }}
        counts={stateCounts}
        count={rows.length}
        activeCount={activeCount}
        closingAll={closingAll}
        closeAllEnabled={closeAllEnabled}
        onCloseAll={closeAll}
        open={toolsOpen}
        onOpenTools={setToolsOpen}
        filters={filters}
        onFilters={setFilters}
        sort={sortMode}
        onSort={changeSort}
        direction={direction}
        onDirection={changeDirection}
        display={displayMode}
        onDisplay={setDisplay}
        tableMode={tableMode}
        sources={sourceOptions}
      />
      <StreamStates
        snapshot={connections}
        loaded={connections.data.loaded}
        empty={rows.length === 0}
        emptyIcon="swap_vert"
        emptyMessage={t(hasFilters ? "No matching connections" : EMPTY_MESSAGES[stateFilter])}
      />
      {connections.errorCode === Code.Unimplemented && connections.phase === "error" && (
        <div className="hint" style={{ marginBottom: 12 }}>
          {t("Connection tracking requires the Clash API to be configured in the running instance.")}
        </div>
      )}
      {tableMode ? (
        <ConnectionTableView rows={rows.slice(0, 500)} onOpen={setDetailId} onClose={(row) => { void api.closeConnection(row.connection.id).catch(showError); }} sort={sortMode} direction={direction} onSort={changeSort} onDirection={changeDirection} />
      ) : (
        <ConnectionCardsView rows={rows.slice(0, 500)} onOpen={setDetailId} />
      )}
      {rows.length > 500 && (
        <div className="hint" style={{ textAlign: "center", padding: 8 }}>
          {t("Showing first {limit} of {count} connections", { limit: 500, count: rows.length })}
        </div>
      )}
      {detail}
    </div>
  );
}

type ConnectionToolbarProps = Omit<ComponentProps<typeof ConnectionControls>, "summary"> & {
  search: string;
  onSearch: (value: string) => void;
  state: ConnectionStateFilter;
  onState: (value: ConnectionStateFilter) => void;
  counts: ReturnType<typeof connectionOverview>;
  count: number;
  activeCount: number;
  closingAll: boolean;
  closeAllEnabled: boolean;
  onCloseAll: () => void;
  onOpenTools: (open: boolean) => void;
};

export function ConnectionToolbar(props: ConnectionToolbarProps) {
  const { t } = useI18n();
  const filterCount = Object.values(props.filters).filter((value) => value.trim() !== "").length;
  const valid = validConnectionFilters(props.filters);
  const displayLabel = t(props.display === "auto" ? "Automatic" : props.display === "cards" ? "Cards" : "Table");
  const sortLabel = t(CONNECTION_SORT_OPTIONS.find((option) => option.value === props.sort)!.label);
  const globalLabel = t("All active connections: {count} (ignores filters)", { count: props.activeCount });
  const summary = `${t("Display mode")}: ${displayLabel} · ${t("Sort By")}: ${sortLabel} ${props.direction === "asc" ? "↑" : "↓"} · ${globalLabel}`;
  const toolsLabel = `${t("Filters, sorting and display")}${filterCount ? ` (${filterCount})` : ""}. ${summary}${valid ? "" : `. ${t("Enter non-negative numbers; minimum must not exceed maximum.")}`}`;
  const closeLabel = `${t(props.closingAll ? "Closing all connections…" : "Close All Connections")}. ${globalLabel}`;
  return (
    <div className={styles.connectionTools} onKeyDown={(event) => {
      if (event.key === "Escape" && props.open) {
        event.preventDefault();
        props.onOpenTools(false);
        event.currentTarget.querySelector<HTMLButtonElement>("#connection-tools-toggle")?.focus();
      }
    }}>
      <div className={styles.compactToolbar}>
        <label className={styles.toolbarSearch}>
          <span className={styles.srOnly}>{t("Search")}</span>
          <Icon name="search" size={18} />
          <input className="input" type="search" aria-label={t("Search")} placeholder={t("Search")} value={props.search} onChange={(event) => props.onSearch(event.target.value)} />
        </label>
        <button id="connection-tools-toggle" className={`button ${styles.toolsToggle}`} type="button" aria-expanded={props.open} aria-controls="connection-tools" title={toolsLabel} aria-label={toolsLabel} onClick={() => props.onOpenTools(!props.open)}>
          <Icon name={props.open ? "expand_less" : "tune"} size={18} />
          {(filterCount > 0 || !valid) && <span className={styles.filterCount} aria-hidden="true">{valid ? filterCount : "!"}</span>}
        </button>
        <Button variant="danger" className={styles.closeAllButton} disabled={!props.closeAllEnabled} onClick={props.onCloseAll} title={closeLabel} aria-label={closeLabel}>
          {props.closingAll && <Spinner />}
          <span>{t(props.closingAll ? "Closing…" : "Close all")}</span>
        </Button>
        <div className={styles.stateTabs} role="group" aria-label={t("State")}>
          {STATE_OPTIONS.map((option) => (
            <button key={option.value} type="button" aria-pressed={props.state === option.value} className={styles.stateTab} onClick={() => props.onState(option.value)}>
              <span>{t(option.label)}</span>
              <span className={styles.stateTabCount}>{props.counts[option.value]}</span>
            </button>
          ))}
        </div>
        <span className={styles.matchingCount} role="status" aria-live="polite">{t("Matching connections: {count}", { count: props.count })}</span>
      </div>
      <ConnectionControls {...props} summary={summary} />
    </div>
  );
}

export const ConnectionRowView = memo(function ConnectionRowView(props: {
  row: ConnectionRow;
  onOpen: (id: string) => void;
}) {
  const { t } = useI18n();
  const row = props.row;
  const connection = row.connection;
  const active = row.closedAt === null;
  const chain = [...connection.chainList].reverse();
  const process = connection.processInfo?.processPath || "—";
  const host = connection.domain || connection.destination || "—";
  return (
    <button type="button" className={styles.connectionRow} onClick={() => props.onOpen(connection.id)}>
      <div className={styles.cardHead}>
        <Badge tone={active ? "good" : "danger"}>{active ? t("Active") : t("Closed")}</Badge>
        <Badge>{connection.network.toUpperCase()}</Badge>
        <span className={styles.destination}>{host}</span>
      </div>
      <div className={styles.cardRoute}>
        <span>{connection.source || "—"}</span>
        <span aria-hidden="true">→</span>
        <span>{connection.destination || "—"}</span>
      </div>
      <div className={styles.cardMeta}>
        <span>{chain.length > 0 ? chain.join(" / ") : connection.outbound || "—"}</span>
        <span>{connection.rule || "—"}</span>
        <span>{process}</span>
      </div>
      <div className={styles.cardFoot}>
        {active ? (
          <>
            <span>↑ {formatBytes(row.uplinkRate)}/s</span>
            <span>↓ {formatBytes(row.downlinkRate)}/s</span>
            <span className={styles.cardTotals}>↑ {formatBytes(row.uplinkTotal)} · ↓ {formatBytes(row.downlinkTotal)}</span>
          </>
        ) : (
          <>
            <span>↑ {formatBytes(row.uplinkTotal)} · ↓ {formatBytes(row.downlinkTotal)}</span>
            <span>{row.closedAt === null ? "—" : formatClockTime(row.closedAt)}</span>
            <span>{row.closedAt === null ? "—" : formatDurationMs(row.closedAt - Number(connection.createdAt))}</span>
          </>
        )}
      </div>
    </button>
  );
});

export function ConnectionCardsView(props: {
  rows: ConnectionRow[];
  onOpen: (id: string) => void;
}) {
  return (
    <div className={styles.connectionCards}>
      {props.rows.map((row) => (
        <ConnectionRowView key={row.connection.id} row={row} onOpen={props.onOpen} />
      ))}
    </div>
  );
}

export function ConnectionTableView(props: {
  rows: ConnectionRow[];
  onOpen: (id: string) => void;
  onClose?: (row: ConnectionRow) => void;
  sort: ConnectionSortMode;
  direction: ConnectionSortDirection;
  onSort: (sort: ConnectionSortMode) => void;
  onDirection: (direction: ConnectionSortDirection) => void;
}) {
  const { t, language } = useI18n();
  const changeTableSort = (sort: ConnectionSortMode) => {
    if (props.sort === sort) {
      props.onDirection(props.direction === "asc" ? "desc" : "asc");
    } else {
      props.onSort(sort);
      props.onDirection("desc");
    }
  };
  const sortLabel = (sort: ConnectionSortMode) => props.sort === sort ? (props.direction === "asc" ? " ↑" : " ↓") : "";
  const sortableHeader = (label: string, sort: ConnectionSortMode) => (
    <th className={styles.sortableHeader} aria-sort={props.sort === sort ? (props.direction === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" className={styles.tableSortButton} onClick={() => changeTableSort(sort)}>
        {label}{sortLabel(sort)}
      </button>
    </th>
  );
  return (
    <div className={styles.connectionTableScroll}>
      <table className={styles.connectionTable}>
        <thead>
          <tr>
            <th>{t("Network")}</th>
            {sortableHeader(t("Created at"), "date")}
            <th>{t("Domain")}</th>
            {sortableHeader(t("Source"), "source")}
            <th>{t("Destination")}</th>
            <th>{t("Process")}</th>
            <th>{t("Chain")} / {t("Outbound")}</th>
            <th>{t("Match rule")}</th>
            {sortableHeader(t("Speed"), "traffic")}
            {sortableHeader(t("Traffic"), "trafficTotal")}
            <th>{t("Duration")}</th>
            {props.onClose && <th aria-label={t("Close connection")} />}
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row) => {
            const connection = row.connection;
            const active = row.closedAt === null;
            const chain = [...connection.chainList].reverse();
            const process = connection.processInfo?.processPath || "—";
            return (
              <tr key={connection.id} className={styles.connectionTableRow} onClick={() => props.onOpen(connection.id)}>
                <td><Badge tone={active ? "good" : "danger"}>{connection.network.toUpperCase()}</Badge></td>
                <td>{formatDateTime(Number(connection.createdAt), language)}</td>
                <td title={connection.domain || connection.destination}>{connection.domain || "—"}</td>
                <td title={connection.source}>{connection.source || "—"}</td>
                <td title={connection.destination}>{connection.destination || "—"}</td>
                <td title={process}>{process}</td>
                <td title={chain.join(" / ") || connection.outbound}>{chain.join(" / ") || connection.outbound || "—"}</td>
                <td title={connection.rule}>{connection.rule || "—"}</td>
                <td className={styles.tableNumeric}>{active ? <>↑ {formatBytes(row.uplinkRate)}/s<br />↓ {formatBytes(row.downlinkRate)}/s</> : "—"}</td>
                <td className={styles.tableNumeric}>↑ {formatBytes(row.uplinkTotal)}<br />↓ {formatBytes(row.downlinkTotal)}</td>
                <td className={styles.tableNumeric}>{active ? "—" : formatDurationMs((row.closedAt ?? Number(connection.createdAt)) - Number(connection.createdAt))}</td>
                {props.onClose && (
                  <td>
                    {active && (
                      <Button
                        variant="danger"
                        onClick={(event) => {
                          event.stopPropagation();
                          props.onClose?.(row);
                        }}
                      >
                        <Icon name="close" size={13} />
                        {t("Close connection")}
                      </Button>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ConnectionDetailBody(props: { row: ConnectionRow; onClose: () => void }) {
  const api = useApi();
  const { t, language } = useI18n();
  const row = props.row;
  const connection = row.connection;
  const active = row.closedAt === null;
  const chain = [...connection.chainList].reverse();
  return (
    <>
      <div className="hint" style={{ fontFamily: "var(--font-mono)" }}>
        {connection.id}
      </div>
      <DetailSection title={t("Traffic")}>
        <Line label={t("Created at")} value={formatDateTime(Number(connection.createdAt), language)} />
        {row.closedAt !== null && (
          <Line label={t("Closed at")} value={formatDateTime(row.closedAt, language)} />
        )}
        <Line label={t("Uplink")} value={formatBytes(row.uplinkTotal)} />
        <Line label={t("Downlink")} value={formatBytes(row.downlinkTotal)} />
      </DetailSection>
      <DetailSection title={t("Metadata")}>
        <Line label={t("Inbound")} value={connection.inbound} />
        <Line label={t("Inbound type")} value={connection.inboundType} />
        <Line label={t("IP version")} value={connection.ipVersion > 0 ? `IPv${connection.ipVersion}` : ""} />
        <Line label={t("Network")} value={connection.network.toUpperCase()} />
        <Line label={t("Source")} value={connection.source} />
        <Line label={t("Destination")} value={connection.destination} />
        <Line label={t("Domain")} value={connection.domain} />
        <Line label={t("Protocol")} value={connection.protocol} />
        <Line label={t("User")} value={connection.user} />
        <Line label={t("From outbound")} value={connection.fromOutbound} />
        <Line label={t("Match rule")} value={connection.rule} />
        <Line label={t("Outbound")} value={connection.outbound} />
        <Line label={t("Outbound type")} value={connection.outboundType} />
        {chain.length > 1 && <Line label={t("Chain")} value={chain.join(" / ")} />}
      </DetailSection>
      {connection.processInfo && (
        <DetailSection title={t("Process")}>
          <Line
            label={t("Process")}
            value={`${connection.processInfo.processPath} (${connection.processInfo.processId})`}
          />
          <Line label={t("User")} value={connection.processInfo.userName} />
        </DetailSection>
      )}
      {active && (
        <>
          <hr className={styles.divider} />
          <div className="row-actions">
            <Button
              variant="danger"
              onClick={() => {
                void api.closeConnection(connection.id).catch(showError);
                props.onClose();
              }}
            >
              <Icon name="close" size={13} />
              {t("Close connection")}
            </Button>
          </div>
        </>
      )}
    </>
  );
}

function Line(props: { label: string; value: string }) {
  if (props.value === "") {
    return null;
  }
  return <DataLine label={props.label} value={props.value} mono />;
}
