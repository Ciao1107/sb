import { create } from "@bufbuild/protobuf";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { StreamStore } from "../api/stream";
import { TRANSLATIONS, type Language, type MessageKey, type PluralForms } from "../app/translations";
import { GroupItemSchema, GroupSchema, type Group } from "../gen/daemon/started_service_pb";
import { GroupsView } from "./GroupsView";

const state = vi.hoisted(() => ({
  language: "en" as Language,
  groups: [] as Group[],
  selectOutbound: vi.fn(),
  urlTest: vi.fn(),
  closeConnection: vi.fn(),
  setGroupExpand: vi.fn(),
}));

vi.mock("../app/context", () => ({
  useApi: () => ({
    groups: { getSnapshot: () => ({ phase: "active", data: { loaded: true, groups: state.groups } }) },
    connections: { getSnapshot: () => ({ phase: "active", data: { loaded: true, connections: new Map() } }) },
    selectOutbound: state.selectOutbound,
    urlTest: state.urlTest,
    closeConnection: state.closeConnection,
    setGroupExpand: state.setGroupExpand,
  }),
}));

vi.mock("../api/stream", async (importOriginal) => ({
  ...await importOriginal<typeof import("../api/stream")>(),
  useStream: (store: StreamStore<unknown>) => store.getSnapshot(),
}));

// Use the real dictionaries while isolating presentation from persisted locale.
vi.mock("../app/i18n", () => ({
  useI18n: () => ({ t: (key: MessageKey, params?: Record<string, string | number>) => {
    const entry: string | PluralForms = state.language === "en" ? key : TRANSLATIONS[key][state.language];
    let text = typeof entry === "string" ? entry : entry.other;
    for (const [name, value] of Object.entries(params ?? {})) text = text.replaceAll(`{${name}}`, String(value));
    return text;
  } }),
}));

function renderGroup(options: { delay?: number; selected?: string; expanded?: boolean; selectable?: boolean; tag?: string; type?: string } = {}) {
  const node = create(GroupItemSchema, {
    tag: options.tag ?? "Node one",
    type: options.type ?? "shadowsocks",
    urlTestDelay: options.delay ?? 0,
  });
  state.groups = [create(GroupSchema, {
    tag: "Main group",
    type: "selector",
    selectable: options.selectable ?? true,
    selected: options.selected ?? node.tag,
    isExpand: options.expanded ?? true,
    items: [node],
  })];
  return renderToStaticMarkup(<GroupsView />);
}

beforeEach(() => {
  state.language = "en";
  vi.clearAllMocks();
});

describe("GroupsView presentation", () => {
  it("shows current selection, group type, node count and a separate selected mark", () => {
    const html = renderGroup({ delay: 128 });
    expect(html).toMatch(/class="[^"]*currentLabel[^"]*">Current selection:<\/span>/);
    expect(html).toContain("Current selection:");
    expect(html).toContain("Nodes: 1");
    expect(html).toContain("Selector");
    expect(html).toContain("Shadowsocks");
    expect(html).toContain("128 ms");
    expect(html).toContain('aria-label="Latency: 128 ms"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain("itemHeading");
    expect(html).toContain("selectionMark");
  });

  it.each([0, -1])("renders delay %s as a neutral no-result state, not a failure", (delay) => {
    const html = renderGroup({ delay });
    expect(html).toContain('aria-label="Latency: No result"');
    expect(html).toContain(">No result</span>");
    expect(html).not.toContain(`${delay} ms`);
    expect(html).not.toContain(">Failed<");
  });

  it("retains collapsed summary, full node names, and real selection/disabled semantics", () => {
    const name = "Long <node> نام 中文 ".repeat(8);
    const html = renderGroup({ tag: name, selected: "different node", selectable: false });
    expect(html).toContain("Long &lt;node&gt; نام 中文");
    expect(html).toContain('disabled="" aria-pressed="false"');
    const collapsed = renderGroup({ expanded: false, selected: "" });
    expect(collapsed).toContain("No selection");
    expect(collapsed).toContain("Nodes: 1");
    expect(collapsed).toContain('aria-expanded="false"');
    expect(collapsed).not.toContain("itemHeading");
  });

  it.each([
    ["en", "Nodes: 1", "No result"],
    ["zh-Hans", "节点：1", "暂无结果"],
    ["zh-Hant", "節點：1", "暫無結果"],
    ["fa", "گره‌ها: 1", "بدون نتیجه"],
    ["ru", "Узлы: 1", "Нет результата"],
  ] as const)("renders count and no-result text in %s", (language, count, noResult) => {
    state.language = language;
    const html = renderGroup();
    expect(html).toContain(count);
    expect(html).toContain(noResult);
  });

  it("does not invoke selection, expansion, testing or connection APIs while rendering", () => {
    renderGroup({ type: "custom-protocol" });
    for (const method of [state.selectOutbound, state.urlTest, state.closeConnection, state.setGroupExpand]) {
      expect(method).not.toHaveBeenCalled();
    }
  });
});
