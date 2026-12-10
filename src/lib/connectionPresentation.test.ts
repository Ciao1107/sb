import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import type { ConnectionRow } from "../api/daemon";
import { ConnectionSchema } from "../gen/daemon/started_service_pb";
import { connectionOverview } from "./connectionPresentation";

function row(id: string, source: string, closedAt: number | null = null): ConnectionRow {
  return {
    connection: create(ConnectionSchema, { id, source, createdAt: BigInt(id), network: "tcp", inbound: "tun-in", inboundType: "tun", outbound: "Proxy", domain: "example.com", destination: "93.184.216.34:443" }),
    uplinkRate: 0, downlinkRate: 0, uplinkTotal: 0n, downlinkTotal: 0n, closedAt,
  };
}

describe("connectionOverview", () => {
  it("returns zero counts and sources for an empty iterable", () => {
    expect(connectionOverview([])).toEqual({ active: 0, closed: 0, all: 0, sources: [] });
  });

  it("counts active and closed rows and normalizes unique IPv4/IPv6 sources", () => {
    const rows = [
      row("1", "192.168.1.2:1234"),
      row("2", "192.168.1.2:4321", 100),
      row("3", "[2001:0DB8:0:0:0:0:0:2]:443"),
      row("4", "[2001:db8::2]:8443", 200),
      row("5", "192.168.1.10:80", 300),
    ];
    expect(connectionOverview(rows)).toEqual({ active: 2, closed: 3, all: 5, sources: ["192.168.1.10", "192.168.1.2", "2001:db8::2"] });
  });

  it("counts closed history sources as well as active sources", () => {
    expect(connectionOverview([row("1", "[2001:db8::5]:55", 5)])).toEqual({ active: 0, closed: 1, all: 1, sources: ["2001:db8::5"] });
  });

  it("walks an iterable once and leaves input rows unchanged", () => {
    const rows = [row("1", "b:12"), row("2", "a:34", 10), row("3", "b:56")];
    const before = structuredClone(rows);
    let iterations = 0;
    const iterable: Iterable<ConnectionRow> = {
      [Symbol.iterator]() {
        iterations++;
        return rows[Symbol.iterator]();
      },
    };

    expect(connectionOverview(iterable)).toEqual({ active: 2, closed: 1, all: 3, sources: ["a", "b"] });
    expect(iterations).toBe(1);
    expect(rows).toEqual(before);
  });
});
