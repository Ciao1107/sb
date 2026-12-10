import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import type { ConnectionRow } from "../api/daemon";
import type { ConnectionSortMode } from "../app/connectionPreferences";
import { ConnectionSchema } from "../gen/daemon/started_service_pb";
import { emptyConnectionFilters, matchesConnectionSearch, queryConnections, sourceHost, validConnectionFilters } from "./connectionQuery";

function row(id: string, source: string, rate = 0, total = 0n, closedAt: number | null = null): ConnectionRow {
  return {
    connection: create(ConnectionSchema, { id, source, createdAt: BigInt(id), network: "tcp", inbound: "tun-in", inboundType: "tun", outbound: "Proxy", domain: "example.com", destination: "93.184.216.34:443" }),
    uplinkRate: rate, downlinkRate: rate * 2, uplinkTotal: total, downlinkTotal: total * 2n, closedAt,
  };
}
const fixture = [row("1", "192.168.1.10:4000", 1024, 1048576n), row("2", "192.168.1.2:5000", 2048, 2097152n), row("3", "[2001:db8::2]:443", 0, 0n, 4000)];
const options = () => ({ state: "all" as const, sort: "date" as ConnectionSortMode, direction: "desc" as const, search: "", filters: emptyConnectionFilters() });
const ids = (rows: ConnectionRow[]) => rows.map((value) => value.connection.id);

describe("connection filtering", () => {
  it("preserves state filtering", () => {
    expect(ids(queryConnections(fixture, { ...options(), state: "active" }))).toEqual(["2", "1"]);
    expect(ids(queryConnections(fixture, { ...options(), state: "closed" }))).toEqual(["3"]);
  });
  it("matches exact source hosts without confusing .2 and .20", () => {
    const f = { ...emptyConnectionFilters(), source: "192.168.1.2" };
    expect(ids(queryConnections([...fixture, row("4", "192.168.1.20:10")], { ...options(), filters: f }))).toEqual(["2"]);
  });
  it("accepts multiple source IPs and canonical IPv6", () => {
    const f = { ...emptyConnectionFilters(), source: "192.168.1.2, 2001:0DB8:0:0:0:0:0:2" };
    expect(ids(queryConnections(fixture, { ...options(), filters: f }))).toEqual(["3", "2"]);
  });
  it("normalizes IPv4 and bracketed IPv6 ports only", () => {
    expect(sourceHost("192.168.1.2:8000")).toBe("192.168.1.2");
    expect(sourceHost("[2001:db8::2]:8000")).toBe("2001:db8::2");
    expect(sourceHost("2001:db8::8000")).toBe("2001:db8::8000");
  });
  it("uses inclusive KiB/s speed ranges", () => {
    const f = { ...emptyConnectionFilters(), uplinkRateMin: "1", uplinkRateMax: "2", downlinkRateMin: "3" };
    expect(ids(queryConnections(fixture, { ...options(), filters: f }))).toEqual(["2"]);
  });
  it("supports zero and fractional thresholds", () => {
    expect(queryConnections(fixture, { ...options(), filters: { ...emptyConnectionFilters(), uplinkRateMax: "0" } })).toHaveLength(1);
    expect(queryConnections(fixture, { ...options(), filters: { ...emptyConnectionFilters(), uplinkRateMin: ".5", uplinkRateMax: "1.5" } })).toHaveLength(1);
  });
  it("compares MiB totals exactly above Number safe integer", () => {
    const total = 9007199254740993n;
    const f = { ...emptyConnectionFilters(), uplinkTotalMin: "8589934592.00000095367431640625", uplinkTotalMax: "8589934592.00000095367431640625" };
    expect(ids(queryConnections([row("1", "a", 0, total - 1n), row("2", "b", 0, total)], { ...options(), filters: f }))).toEqual(["2"]);
  });
  it("combines keyword, inbound, outbound and network filters", () => {
    const f = { ...emptyConnectionFilters(), network: "tcp", inbound: "TUN", outbound: "proxy", source: "192.168.1.2" };
    expect(ids(queryConnections(fixture, { ...options(), search: "example network:tcp inbound.type:tun", filters: f }))).toEqual(["2"]);
    expect(queryConnections(fixture, { ...options(), filters: { ...f, network: "udp" } })).toEqual([]);
  });
  it.each(["-1", "NaN", "Infinity", "1e5", "1.2.3", "9".repeat(41)])("rejects invalid numeric bound %s", (text) => {
    const filters = { ...emptyConnectionFilters(), uplinkRateMin: text };
    expect(validConnectionFilters(filters)).toBe(false);
    expect(queryConnections(fixture, { ...options(), filters })).toEqual([]);
  });
  it("rejects inverted bounds instead of ignoring the filter", () => {
    expect(validConnectionFilters({ ...emptyConnectionFilters(), downlinkRateMin: "3", downlinkRateMax: "2" })).toBe(false);
  });
  it("retains the original prefixed search syntax", () => {
    expect(matchesConnectionSearch(fixture[0], "source:192.168.1.10 network:tcp outbound:proxy")).toBe(true);
    expect(matchesConnectionSearch(fixture[0], "network:udp")).toBe(false);
  });
});

describe("connection sorting", () => {
  it.each<ConnectionSortMode>(["date", "traffic", "trafficTotal", "uplinkRate", "downlinkRate", "uplinkTotal", "downlinkTotal"])("sorts %s numerically in both directions", (sort) => {
    const rows = [row("1", "a", 1, 1n), row("2", "b", 2, 2n)];
    expect(ids(queryConnections(rows, { ...options(), sort, direction: "asc" }))).toEqual(["1", "2"]);
    expect(ids(queryConnections(rows, { ...options(), sort, direction: "desc" }))).toEqual(["2", "1"]);
  });
  it("sorts IPv4 addresses numerically ignoring ports", () => {
    expect(ids(queryConnections(fixture, { ...options(), sort: "source", direction: "asc" }))).toEqual(["2", "1", "3"]);
    expect(ids(queryConnections(fixture, { ...options(), sort: "source" }))).toEqual(["3", "1", "2"]);
  });
  it("sorts IPv6 numerically and tolerates unknown source strings", () => {
    const rows = [row("1", "[2001:db8::10]:1"), row("2", "[2001:db8::2]:9")];
    expect(ids(queryConnections(rows, { ...options(), sort: "source", direction: "asc" }))).toEqual(["2", "1"]);
    expect(() => queryConnections([row("1", "1:2:3:4:5:6:7:8::9"), row("2", "unknown")], { ...options(), sort: "source" })).not.toThrow();
  });
  it("keeps mixed IPv4, IPv6 and unknown sources in a consistent total order", () => {
    const rows = [row("1", "2.0.0.0"), row("2", "1::"), row("3", "1z")];
    for (const input of [rows, [...rows].reverse(), [rows[1], rows[2], rows[0]]]) {
      expect(ids(queryConnections(input, { ...options(), sort: "source", direction: "asc" }))).toEqual(["1", "2", "3"]);
      expect(ids(queryConnections(input, { ...options(), sort: "source", direction: "desc" }))).toEqual(["3", "2", "1"]);
    }
  });
  it("normalizes each source only once during source sorting", () => {
    const rows = Array.from({ length: 100 }, (_, index) => row(String(index + 1), `[2001:db8::${(100 - index).toString(16)}]:80`));
    const original = globalThis.URL;
    let calls = 0;
    class CountingURL extends original {
      constructor(url: string | URL, base?: string | URL) {
        super(url, base);
        calls++;
      }
    }
    globalThis.URL = CountingURL;
    try {
      expect(queryConnections(rows, { ...options(), sort: "source" })).toHaveLength(100);
      expect(calls).toBe(100);
    } finally {
      globalThis.URL = original;
    }
  });
  it("does not lose precision sorting bigint totals", () => {
    const rows = [row("1", "a", 0, 9007199254740992n), row("2", "b", 0, 9007199254740993n)];
    expect(ids(queryConnections(rows, { ...options(), sort: "uplinkTotal", direction: "asc" }))).toEqual(["1", "2"]);
  });
  it("sorts after filtering and does not mutate the input", () => {
    const before = [...fixture];
    const result = queryConnections(fixture, { ...options(), sort: "uplinkRate", direction: "asc", filters: { ...emptyConnectionFilters(), uplinkRateMin: "1" } });
    expect(ids(result)).toEqual(["1", "2"]);
    expect(fixture).toEqual(before);
  });
  it("resolves tied metrics consistently", () => {
    expect(ids(queryConnections([row("1", "a"), row("2", "a")], { ...options(), sort: "traffic", direction: "asc" }))).toEqual(["2", "1"]);
  });
});
