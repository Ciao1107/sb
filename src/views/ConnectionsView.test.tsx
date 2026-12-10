import { create } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import { Children, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ConnectionRow, ConnectionsData } from "../api/daemon";
import type { StreamSnapshot, StreamStore } from "../api/stream";
import { TRANSLATIONS, type Language, type MessageKey } from "../app/translations";
import { ConnectionSchema } from "../gen/daemon/started_service_pb";
import { createCloseAllAction } from "../lib/closeAllConnections";
import { connectionOverview } from "../lib/connectionPresentation";
import { emptyConnectionFilters } from "../lib/connectionQuery";
import { configurePreferenceStorage } from "../lib/storage";
import { CONNECTION_SORT_OPTIONS, ConnectionControls } from "./ConnectionControls";
import { ConnectionsView, ConnectionTableView, ConnectionToolbar } from "./ConnectionsView";

const state = vi.hoisted(() => ({
  language: "en" as Language,
  mobile: true,
  snapshot: null as StreamSnapshot<ConnectionsData> | null,
  close: vi.fn<() => Promise<void>>(),
}));
vi.mock("../app/context", async (original) => ({
  ...await original<typeof import("../app/context")>(),
  useIsMobile: () => state.mobile,
  useApi: () => ({ connections: { getSnapshot: () => state.snapshot }, closeAllConnections: state.close, closeConnection: vi.fn() }),
}));
vi.mock("../api/stream", async (original) => ({
  ...await original<typeof import("../api/stream")>(),
  useStream: (store: StreamStore<unknown>) => store.getSnapshot(),
}));
vi.mock("../app/i18n", () => ({ useI18n: () => ({ language: state.language, t: (key: MessageKey, params?: Record<string, string | number>) => {
  const entry = state.language === "en" ? key : TRANSLATIONS[key][state.language];
  let text: string = typeof entry === "string" ? entry : entry.other;
  for (const [name, value] of Object.entries(params ?? {})) text = text.replaceAll(`{${name}}`, String(value));
  return text;
} }) }));

function row(id: number, closedAt: number | null = null): ConnectionRow {
  return { connection: create(ConnectionSchema, { id: String(id), source: id === 2 ? "[2001:db8::2]:443" : "192.168.1.2:5000", network: "tcp", domain: `host-${id}.test`, createdAt: BigInt(id) }), closedAt, uplinkRate: id, downlinkRate: id * 2, uplinkTotal: BigInt(id), downlinkTotal: BigInt(id * 2) };
}
const preferences = new Map<string, unknown>();
function setRows(rows: ConnectionRow[]) {
  state.snapshot = { phase: "active", data: { loaded: true, rows: new Map(rows.map((r) => [r.connection.id, r])) } };
}
function toolbar(overrides: Partial<ComponentProps<typeof ConnectionToolbar>> = {}) {
  return { search: "", onSearch: vi.fn(), state: "active", onState: vi.fn(), counts: connectionOverview(state.snapshot!.data.rows.values()), count: 0, activeCount: 2, closingAll: false, closeAllEnabled: true, onCloseAll: vi.fn(), open: false, onOpenTools: vi.fn(), filters: emptyConnectionFilters(), onFilters: vi.fn(), sort: "date", onSort: vi.fn(), direction: "desc", onDirection: vi.fn(), display: "auto", onDisplay: vi.fn(), tableMode: false, sources: ["192.168.1.2", "2001:db8::2"], ...overrides } satisfies ComponentProps<typeof ConnectionToolbar>;
}
type Element = ReactElement<Record<string, unknown> & { children?: ReactNode }>;
function elements(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap((child) => isValidElement<Element["props"]>(child) ? [child, ...elements(child.props.children)] : []);
}
function call(element: Element, prop: string, ...args: unknown[]) {
  (element.props[prop] as (...args: unknown[]) => void)(...args);
}

beforeEach(() => {
  vi.clearAllMocks();
  state.language = "en";
  state.mobile = true;
  state.close.mockResolvedValue(undefined);
  preferences.clear();
  configurePreferenceStorage({ get: (key) => preferences.get(key), set: (key, value) => { preferences.set(key, value); }, remove: (key) => { preferences.delete(key); }, subscribe: () => () => {} });
  setRows([row(1), row(2), row(3, 1000)]);
});

// SSR exercises real markup; direct element callbacks exercise the actual controlled
// components without a DOM runner. Browser focus/layout and hook-driven rerenders are not E2E-tested.
describe("compact connections toolbar", () => {
  it("defaults to one collapsed tools region, unique source input and visible short global action", () => {
    const html = renderToStaticMarkup(<ConnectionsView />);
    expect(html).toContain('aria-expanded="false" aria-controls="connection-tools"');
    expect(html).toMatch(/<section id="connection-tools"[^>]*hidden=""/);
    expect(html).toContain('aria-label="Search"');
    expect(html).toContain('>Close all</span>');
    expect(html).toContain("All active connections: 2 (ignores filters)");
    expect(html).toContain("Matching connections: 2");
    expect(html.match(/list="connections-source-options"/g)).toHaveLength(1);
    expect(html).not.toContain("closeAllBar");
    expect(state.close).not.toHaveBeenCalled();
  });

  it("exposes summary, active filter count and invalid-range marker even while collapsed", () => {
    const html = renderToStaticMarkup(<ConnectionToolbar {...toolbar({ filters: { ...emptyConnectionFilters(), source: "192.168.1.2", uplinkRateMin: "-1" }, sort: "downlinkTotal", direction: "asc", display: "table" })} />);
    expect(html).toContain("Filters, sorting and display (2)");
    expect(html).toContain("Display mode: Table · Sort By: Downloaded total ↑");
    expect(html).toContain('aria-hidden="true">!</span>');
    expect(html).toContain('aria-invalid="true" aria-describedby="connection-filter-error"');
    expect(html).toContain('id="connection-filter-error"');
  });

  it("keeps close enabled with zero matches and routes click to the real locked global action", async () => {
    let finish!: () => void;
    state.close.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    const pending = vi.fn();
    const action = createCloseAllAction(state.close, vi.fn(), pending);
    const props = toolbar({ count: 0, state: "closed", search: "no-match", onCloseAll: () => { void action(true); } });
    const button = elements(ConnectionToolbar(props)).find((el) => el.props.variant === "danger")!;
    expect(button.props.disabled).toBe(false);
    expect(button.props["aria-label"]).toContain("All active connections: 2 (ignores filters)");
    call(button, "onClick"); call(button, "onClick");
    expect(state.close).toHaveBeenCalledTimes(1);
    expect(pending).toHaveBeenCalledExactlyOnceWith(true);
    finish(); await Promise.resolve(); await Promise.resolve();
    expect(pending).toHaveBeenLastCalledWith(false);
    expect(state.snapshot!.data.rows.size).toBe(3);
  });

  it("wires expand, search, all three states and Escape without resetting filters", () => {
    const props = toolbar({ open: true, filters: { ...emptyConnectionFilters(), source: "custom" } });
    const tree = ConnectionToolbar(props);
    const nodes = elements(tree);
    call(nodes.find((el) => el.props.id === "connection-tools-toggle")!, "onClick");
    expect(props.onOpenTools).toHaveBeenCalledWith(false);
    call(nodes.find((el) => el.type === "input")!, "onChange", { target: { value: "source:192" } });
    expect(props.onSearch).toHaveBeenCalledWith("source:192");
    for (const tab of nodes.filter((el) => el.props["aria-pressed"] !== undefined)) call(tab, "onClick");
    expect(props.onState).toHaveBeenNthCalledWith(1, "active");
    expect(props.onState).toHaveBeenNthCalledWith(2, "closed");
    expect(props.onState).toHaveBeenNthCalledWith(3, "all");
    const focus = vi.fn(); const preventDefault = vi.fn();
    call(tree as Element, "onKeyDown", { key: "Escape", preventDefault, currentTarget: { querySelector: () => ({ focus }) } });
    expect(focus).toHaveBeenCalledOnce(); expect(preventDefault).toHaveBeenCalledOnce();
    expect(props.onFilters).not.toHaveBeenCalled();
  });

  it.each(["en", "zh-Hans", "zh-Hant", "fa", "ru"] as const)("renders complete short/accessible action and tools text in %s", (language) => {
    state.language = language;
    const html = renderToStaticMarkup(<ConnectionToolbar {...toolbar()} />);
    for (const key of ["Close all", "Filters, sorting and display"] as const) {
      expect(html).toContain(language === "en" ? key : TRANSLATIONS[key][language]);
    }
  });
});

describe("expanded controls and unchanged connection list", () => {
  it("keeps three display options, eight sort options and both directions accessible in table mode", () => {
    const props = toolbar({ open: true, display: "table", tableMode: true });
    const nodes = elements(ConnectionControls({ ...props, summary: "summary" }));
    const selects = nodes.filter((el) => Array.isArray(el.props.options));
    const display = selects.find((el) => (el.props.options as { value: string }[]).some((o) => o.value === "auto"))!;
    const sort = selects.find((el) => (el.props.options as { value: string }[]).length === 8)!;
    const direction = selects.find((el) => (el.props.options as { value: string }[]).some((o) => o.value === "asc"))!;
    expect((display.props.options as { value: string }[]).map((o) => o.value)).toEqual(["auto", "cards", "table"]);
    expect((sort.props.options as { value: string }[]).map((o) => o.value)).toEqual(CONNECTION_SORT_OPTIONS.map((o) => o.value));
    for (const value of ["auto", "cards", "table"]) call(display, "onChange", value);
    expect(props.onDisplay).toHaveBeenCalledTimes(3);
    for (const option of CONNECTION_SORT_OPTIONS) call(sort, "onChange", option.value);
    expect(props.onSort).toHaveBeenCalledTimes(8);
    for (const value of ["asc", "desc"]) call(direction, "onChange", value);
    expect(props.onDirection).toHaveBeenNthCalledWith(1, "asc");
    expect(props.onDirection).toHaveBeenNthCalledWith(2, "desc");
  });

  it("retains unique free multiple-source datalist, all advanced fields and filter-only reset", () => {
    const props = toolbar({ open: true, search: "preserve search", filters: { ...emptyConnectionFilters(), source: "custom" } });
    const tree = ConnectionControls({ ...props, summary: "summary" });
    const nodes = elements(tree);
    const source = nodes.find((el) => el.props.list === "connections-source-options")!;
    const value = "192.168.1.2,2001:db8::2, arbitrary";
    call(source, "onChange", { target: { value } });
    expect(props.onFilters).toHaveBeenCalledWith({ ...props.filters, source: value });
    expect(nodes.filter((el) => el.props.type === "number")).toHaveLength(8);
    const html = renderToStaticMarkup(tree);
    expect(html).toContain('<option value="2001:db8::2"');
    expect(html).toContain("KiB/s"); expect(html).toContain("MiB");
    const reset = nodes.find((el) => el.props.children === "Reset filters")!;
    call(reset, "onClick");
    expect(props.onFilters).toHaveBeenLastCalledWith(emptyConnectionFilters());
    expect(props.onSearch).not.toHaveBeenCalled();
    expect(props.onSort).not.toHaveBeenCalled();
    expect(props.onDisplay).not.toHaveBeenCalled();
  });

  it.each([
    ["auto", true, "connectionCards"], ["auto", false, "connectionTableScroll"],
    ["cards", false, "connectionCards"], ["table", true, "connectionTableScroll"],
  ] as const)("restores %s display preference with mobile=%s", (mode, mobile, expected) => {
    state.mobile = mobile;
    preferences.set("connection-display", mode);
    preferences.set("connection-sort", "source");
    preferences.set("connection-sort-direction", "asc");
    preferences.set("connection-state-filter", "all");
    const html = renderToStaticMarkup(<ConnectionsView />);
    expect(html).toContain(expected);
    expect(html).toContain("Sort By: Source IP ↑");
    expect(html).toContain("Matching connections: 3");
  });

  it("retains full global and matched counts beyond 500 while limiting rendered cards", () => {
    setRows(Array.from({ length: 603 }, (_, index) => row(index + 1)));
    const html = renderToStaticMarkup(<ConnectionsView />);
    expect(html).toContain("All active connections: 603 (ignores filters)");
    expect(html).toContain("Matching connections: 603");
    expect(html).toContain("Showing first 500 of 603 connections");
    expect(html.match(/class="[^"]*connectionRow[^"]*"/g)).toHaveLength(500);
  });

  it.each(["connecting", "error"] as const)("preserves close disabled during %s", (phase) => {
    state.snapshot!.phase = phase;
    const html = renderToStaticMarkup(<ConnectionsView />);
    expect(html).toMatch(/<button[^>]*closeAllButton[^>]*disabled=""/);
  });

  it("preserves unloaded, no active rows and pending disable semantics and unsupported guidance", () => {
    state.snapshot!.data.loaded = false;
    expect(renderToStaticMarkup(<ConnectionsView />)).toMatch(/<button[^>]*closeAllButton[^>]*disabled=""/);
    setRows([row(1, 1000)]);
    expect(renderToStaticMarkup(<ConnectionsView />)).toContain("No active connections");
    expect(renderToStaticMarkup(<ConnectionsView />)).toMatch(/<button[^>]*closeAllButton[^>]*disabled=""/);
    state.snapshot!.phase = "error"; state.snapshot!.errorCode = Code.Unimplemented;
    expect(renderToStaticMarkup(<ConnectionsView />)).toContain("Connection tracking requires the Clash API");
    const pending = renderToStaticMarkup(<ConnectionToolbar {...toolbar({ closingAll: true, closeAllEnabled: false })} />);
    expect(pending).toContain("Closing…"); expect(pending).toContain("Closing all connections…");
    expect(pending).toMatch(/<button[^>]*closeAllButton[^>]*disabled=""/);
  });

  it("keeps table headers on the same sort callbacks including reverse and new-column default", () => {
    const onSort = vi.fn(); const onDirection = vi.fn();
    const tree = ConnectionTableView({ rows: [], onOpen: vi.fn(), sort: "source", direction: "asc", onSort, onDirection });
    const headers = elements(tree).filter((el) => el.type === "button");
    call(headers[1], "onClick");
    expect(onDirection).toHaveBeenCalledWith("desc");
    expect(onSort).not.toHaveBeenCalled();
    call(headers[0], "onClick");
    expect(onSort).toHaveBeenCalledWith("date");
    expect(onDirection).toHaveBeenLastCalledWith("desc");
  });
});
