import { useEffect, useMemo, useRef, useState } from "react";

import { proxyDisplayType, urlTestDelayTone } from "../api/format";
import { useStream } from "../api/stream";
import { useApi } from "../app/context";
import { showError } from "../app/errorStore";
import { usePendingValue } from "../app/hooks";
import { useI18n } from "../app/i18n";
import { loadGroupLayout, saveGroupLayout, type GroupLayout } from "../app/groupLayoutPreferences";
import { Icon } from "../components/Icon";
import { PageHeader } from "../components/PageHeader";
import { StreamStates } from "../components/StreamBanner";
import { Badge, Card, IconButton, MenuItem, Spinner, useContextMenu } from "../components/ui";
import type { Group, GroupItem } from "../gen/daemon/started_service_pb";
import styles from "./GroupsView.module.css";
import { cx } from "../lib/cx";
import { sortGroupItemsByDelay } from "../lib/groupItems";
import { createGroupSwitchAction, type GroupSwitchResult } from "../lib/groupSwitch";

export function GroupsView() {
  const api = useApi();
  const { t } = useI18n();
  const groups = useStream(api.groups);
  const [layout, setLayout] = useState<GroupLayout>(loadGroupLayout);
  const changeLayout = (value: GroupLayout) => {
    setLayout(value);
    saveGroupLayout(value);
  };
  // Keep tracking active on this page too, not only after visiting Connections.
  const connections = useStream(api.connections);
  const switchNode = useMemo(() => createGroupSwitchAction({
    connections: api.connections.getSnapshot,
    select: (group, target, signal) => api.selectOutbound(group, target, signal),
    close: (id, signal) => api.closeConnection(id, signal),
  }), [api]);

  return (
    <div className="page">
      <PageHeader
        title={t("Groups")}
        actions={
          <div className={cx("segmented", styles.layoutToggle)} role="group" aria-label={t("Proxy group layout")}>
            <button
              type="button"
              className={layout === "single" ? "active" : undefined}
              aria-pressed={layout === "single"}
              onClick={() => changeLayout("single")}
            >
              {t("Single column")}
            </button>
            <button
              type="button"
              className={layout === "double" ? "active" : undefined}
              aria-pressed={layout === "double"}
              onClick={() => changeLayout("double")}
            >
              {t("Double column")}
            </button>
          </div>
        }
      />
      <StreamStates
        snapshot={groups}
        loaded={groups.data.loaded}
        empty={groups.data.groups.length === 0}
        emptyIcon="folder"
        emptyMessage={t("Empty groups")}
      />
      <p className={styles.switchHint}>
        {t("Switching a node disconnects existing connections through this group.")}
      </p>
      {(connections.phase !== "active" || !connections.data.loaded) && (
        <p className={styles.switchHint} role="status">
          {t("Connection tracking unavailable; old connections cannot be disconnected automatically.")}
        </p>
      )}
      <div className={cx(styles.groupList, layout === "double" && styles.doubleColumn)} data-group-layout={layout}>
        {groups.data.groups.map((group) => (
          <GroupCard key={group.tag} group={group} switchNode={switchNode} />
        ))}
      </div>
    </div>
  );
}

function GroupCard(props: { group: Group; switchNode: ReturnType<typeof createGroupSwitchAction> }) {
  const api = useApi();
  const { t } = useI18n();
  const group = props.group;
  // Recompute for every stream render; keep the existing node order.
  const items = sortGroupItemsByDelay(group.items);
  const [testing, setTesting] = useState(false);
  const [expanded, setExpandOverride] = usePendingValue(group.isExpand);
  const [switchTarget, setSwitchTarget] = useState<string | null>(null);
  const [switchResult, setSwitchResult] = useState<(Extract<GroupSwitchResult, { status: "switched" }> & { target: string }) | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  // Keep a separate, non-display intent until the group stream confirms it.
  // This prevents a repeated ACKed target from closing newer connections while
  // the selected-tag stream is still behind the unary RPC response.
  const selectionIntentRef = useRef<string | null>(null);
  const selected = group.selected;

  useEffect(() => {
    if (selected === selectionIntentRef.current) selectionIntentRef.current = null;
  }, [selected]);

  // Changing server/API or leaving this page must not keep issuing closes to
  // the previous daemon. A response from that operation must not update a new UI.
  useEffect(() => {
    setSwitchTarget(null);
    setSwitchResult(null);
    selectionIntentRef.current = null;
    return () => {
      requestRef.current?.abort();
      requestRef.current = null;
    };
  }, [api]);

  const toggleExpand = () => {
    const next = !expanded;
    setExpandOverride(next);
    api.setGroupExpand(group.tag, next).catch(() => setExpandOverride(null));
  };

  const runURLTest = () => {
    setTesting(true);
    api
      .urlTest(group.tag)
      .catch(showError)
      .finally(() => setTesting(false));
  };

  const selectItem = (item: GroupItem) => {
    // Read the store in the click handler: a rendered group can lag a queued
    // stream update. The ref also locks before React commits disabled buttons.
    const latest = api.groups.getSnapshot().data.groups.find((value) => value.tag === group.tag);
    const previous = selectionIntentRef.current ?? latest?.selected;
    if (!latest?.selectable || !latest.items.some((value) => value.tag === item.tag) ||
      item.tag === previous || requestRef.current !== null) {
      return;
    }
    const controller = new AbortController();
    requestRef.current = controller;
    selectionIntentRef.current = item.tag;
    setSwitchTarget(item.tag);
    setSwitchResult(null);
    void props.switchNode(group.tag, previous ?? latest.selected, item.tag, controller.signal)
      .then((result) => {
        if (requestRef.current === controller && !controller.signal.aborted && result.status === "switched") {
          setSwitchResult({ ...result, target: item.tag });
        }
      })
      .catch((error: unknown) => {
        if (requestRef.current === controller && !controller.signal.aborted) {
          selectionIntentRef.current = null;
          showError(error);
        }
      })
      .finally(() => {
        if (requestRef.current === controller) {
          requestRef.current = null;
          setSwitchTarget(null);
        }
      });
  };

  return (
    <div className={cx(styles.groupCard, expanded && styles.expanded)}>
      <Card
        title={
          <button
            type="button"
            className={styles.groupToggle}
            aria-expanded={expanded}
            aria-label={`${group.tag}: ${expanded ? t("Collapse") : t("Expand")}`}
            onClick={toggleExpand}
          >
            <span className={styles.groupHeading}>
              <span className={styles.expandIndicator} aria-hidden="true"><Icon name="expand_more" size={18} /></span>
              <span className={styles.groupName} dir="auto">{group.tag}</span>
              <span className={styles.groupType}>{proxyDisplayType(group.type)}</span>
            </span>
            <span className={styles.currentSelection} title={`${t("Current selection")}: ${selected || t("No selection")}`}>
              <span className={styles.currentLabel}>{t("Current selection")}:</span>
              <span className={styles.currentValue} dir="auto">{selected || t("No selection")}</span>
            </span>
          </button>
        }
        actions={
          <>
            <span className={styles.nodeCount}><Badge>{t("Nodes: {count}", { count: group.items.length })}</Badge></span>
            <IconButton title={t("URL test")} onClick={runURLTest} disabled={testing}>
              {testing ? <Spinner /> : <Icon name="speed" />}
            </IconButton>
          </>
        }
      >
        <div className={styles.switchStatus} role="status" aria-live="polite">
          {switchTarget !== null ? (
            <span className={styles.switchProgress}>
              <Spinner />
              <span>{t("Switching to {node} and requesting old connection closure…", { node: switchTarget })}</span>
            </span>
          ) : switchResult !== null && switchResult.target === selected ? (
            !switchResult.tracking ? t("Node switched; old connections were not disconnected because tracking was unavailable.") :
              switchResult.failed > 0 ? t("Node switched; {count} old-connection close requests failed.", { count: switchResult.failed }) :
                switchResult.requested > 0 ? t("Node switched; close requests sent for {count} old connections.", { count: switchResult.requested }) :
                  t("Node switched; no matching old connections required close requests.")
          ) : null}
        </div>
        {expanded ? (
          <div className={styles.groupItems}>
            {items.map((item) => (
              <GroupItemCard
                key={item.tag}
                item={item}
                selected={item.tag === selected}
                disabled={!group.selectable || switchTarget !== null}
                onSelect={() => selectItem(item)}
              />
            ))}
          </div>
        ) : null}
      </Card>
    </div>
  );
}

function GroupItemCard(props: { item: GroupItem; selected: boolean; disabled: boolean; onSelect: () => void }) {
  const api = useApi();
  const { t } = useI18n();
  const item = props.item;
  const menu = useContextMenu(
    <MenuItem icon="speed" onSelect={() => api.urlTest(item.tag).catch(showError)}>
      {t("URL test")}
    </MenuItem>,
  );

  return (
    <>
      <button
        type="button"
        className={cx(styles.groupItem, props.selected && styles.selected)}
        disabled={props.disabled}
        aria-pressed={props.selected}
        onClick={props.onSelect}
        {...menu.triggerProps}
      >
        <span className={styles.itemHeading}>
          <span className={styles.itemTag} dir="auto" title={item.tag}>{item.tag}</span>
          <span className={styles.selectionMark} aria-hidden="true">
            {props.selected && <Icon name="check" size={14} />}
          </span>
        </span>
        <span className={styles.itemMeta}>
          <span className={styles.itemType}>{proxyDisplayType(item.type)}</span>
          <span className={styles.itemSignal}>
            <span
              className={cx(styles.delayText, styles[urlTestDelayTone(item.urlTestDelay)])}
              aria-label={`${t("Latency")}: ${item.urlTestDelay > 0 ? `${item.urlTestDelay} ms` : t("No result")}`}
            >
              {item.urlTestDelay > 0 ? `${item.urlTestDelay} ms` : t("No result")}
            </span>
          </span>
        </span>
      </button>
      {menu.element}
    </>
  );
}
