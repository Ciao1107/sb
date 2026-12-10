import type { ConnectionRow } from "../api/daemon";
import type { ConnectionSortDirection, ConnectionSortMode, ConnectionStateFilter } from "../app/connectionPreferences";

export interface ConnectionFilters {
  source: string;
  network: string;
  inbound: string;
  outbound: string;
  uplinkRateMin: string;
  uplinkRateMax: string;
  downlinkRateMin: string;
  downlinkRateMax: string;
  uplinkTotalMin: string;
  uplinkTotalMax: string;
  downlinkTotalMin: string;
  downlinkTotalMax: string;
}

export function emptyConnectionFilters(): ConnectionFilters {
  return {
    source: "", network: "", inbound: "", outbound: "",
    uplinkRateMin: "", uplinkRateMax: "", downlinkRateMin: "", downlinkRateMax: "",
    uplinkTotalMin: "", uplinkTotalMax: "", downlinkTotalMin: "", downlinkTotalMax: "",
  };
}

const RANGES = [
  ["uplinkRate", 1024n], ["downlinkRate", 1024n],
  ["uplinkTotal", 1048576n], ["downlinkTotal", 1048576n],
] as const;

// Store decimal thresholds as fractions to avoid rounding large byte totals.
function decimal(value: string): { numerator: bigint; denominator: bigint } | null {
  const text = value.trim();
  if (text.length > 40 || !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  return { numerator: BigInt((whole || "0") + fraction), denominator: 10n ** BigInt(fraction.length) };
}

export function validConnectionFilters(filters: ConnectionFilters): boolean {
  return RANGES.every(([key]) => {
    const minText = filters[`${key}Min`].trim();
    const maxText = filters[`${key}Max`].trim();
    const min = minText ? decimal(minText) : null;
    const max = maxText ? decimal(maxText) : null;
    if ((minText && !min) || (maxText && !max)) return false;
    return !min || !max || min.numerator * max.denominator <= max.numerator * min.denominator;
  });
}

export function sourceHost(source: string): string {
  let host = source.trim().toLowerCase();
  const bracket = /^\[([^\]]+)\](?::\d+)?$/.exec(host);
  if (bracket) host = bracket[1];
  else if (/^[^:]+:\d+$/.test(host)) host = host.slice(0, host.lastIndexOf(":"));
  if (host.includes(":")) {
    try { return new URL(`http://[${host}]/`).hostname.slice(1, -1); } catch { /* Preserve unknown source formats. */ }
  }
  return host;
}

function ipKey(host: string): [number, bigint] | null {
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    const parts = host.split(".").map(Number);
    if (parts.every((part) => part <= 255)) {
      return [4, parts.reduce((value, part) => (value << 8n) + BigInt(part), 0n)];
    }
  }
  if (host.includes(":")) {
    const halves = host.split("::");
    const left = halves[0] ? halves[0].split(":") : [];
    const right = halves[1] ? halves[1].split(":") : [];
    const missing = 8 - left.length - right.length;
    if (halves.length > 2 || missing < 0) return null;
    const parts = halves.length === 2 ? [...left, ...Array<string>(missing).fill("0"), ...right] : left;
    if (parts.length === 8 && parts.every((part) => /^[\da-f]{1,4}$/.test(part))) {
      return [6, parts.reduce((value, part) => (value << 16n) + BigInt(`0x${part}`), 0n)];
    }
  }
  return null;
}

function compare<T extends number | bigint | string>(left: T, right: T): number {
  return left === right ? 0 : left < right ? -1 : 1;
}

type SourceKey = { host: string; ip: [number, bigint] | null };

function compareSource(a: SourceKey, b: SourceKey): number {
  // A single total order: IPv4, IPv6, then unknown source formats.
  const category = compare(a.ip?.[0] ?? 7, b.ip?.[0] ?? 7);
  if (category) return category;
  if (a.ip && b.ip) return compare(a.ip[1], b.ip[1]);
  return a.host.localeCompare(b.host, undefined, { numeric: true }) || compare(a.host, b.host);
}

export function matchesConnectionSearch(row: ConnectionRow, search: string): boolean {
  const c = row.connection;
  const plain = (query: string) => [c.destination, c.domain, c.source, c.outbound].some((value) => value.toLowerCase().includes(query));
  return search.trim().split(/\s+/).every((token) => {
    if (!token) return true;
    const separator = token.indexOf(":");
    const key = token.slice(0, separator).toLowerCase();
    const value = token.slice(separator + 1).toLowerCase();
    if (separator > 0) {
      switch (key) {
        case "network": return c.network.toLowerCase() === value;
        case "inbound": return c.inbound.toLowerCase().includes(value);
        case "inbound.type": return c.inboundType.toLowerCase().includes(value);
        case "source": return c.source.toLowerCase().includes(value);
        case "destination": return c.destination.toLowerCase().includes(value);
        case "outbound": return c.outbound.toLowerCase().includes(value);
      }
    }
    return plain(token.toLowerCase());
  });
}

export function queryConnections(rows: Iterable<ConnectionRow>, options: {
  state: ConnectionStateFilter;
  sort: ConnectionSortMode;
  direction: ConnectionSortDirection;
  search: string;
  filters: ConnectionFilters;
}): ConnectionRow[] {
  const f = options.filters;
  if (!validConnectionFilters(f)) return [];
  const sources = f.source.split(/[\s,，]+/).filter(Boolean).map(sourceHost);
  const bounds = RANGES.map(([key, scale]) => ({
    key, scale,
    min: f[`${key}Min`].trim() ? decimal(f[`${key}Min`]) : null,
    max: f[`${key}Max`].trim() ? decimal(f[`${key}Max`]) : null,
  }));
  const result = Array.from(rows).filter((row) => {
    const c = row.connection;
    if (options.state === "active" && row.closedAt !== null) return false;
    if (options.state === "closed" && row.closedAt === null) return false;
    if (sources.length && !sources.includes(sourceHost(c.source))) return false;
    if (f.network && c.network.toLowerCase() !== f.network) return false;
    if (!c.inbound.toLowerCase().includes(f.inbound.trim().toLowerCase())) return false;
    if (!c.outbound.toLowerCase().includes(f.outbound.trim().toLowerCase())) return false;
    if (!matchesConnectionSearch(row, options.search)) return false;
    return bounds.every(({ key, scale, min, max }) => {
      const value = row[key];
      if (typeof value === "bigint") {
        return (!min || value * min.denominator >= min.numerator * scale) &&
          (!max || value * max.denominator <= max.numerator * scale);
      }
      return (!min || value >= Number(min.numerator) / Number(min.denominator) * Number(scale)) &&
        (!max || value <= Number(max.numerator) / Number(max.denominator) * Number(scale));
    });
  });
  const sign = options.direction === "asc" ? 1 : -1;
  // Parse each distinct source once per query, never inside sort comparisons.
  const sourceKeys = new Map<string, SourceKey>();
  if (options.sort === "source") {
    for (const row of result) {
      const source = row.connection.source;
      if (!sourceKeys.has(source)) {
        const host = sourceHost(source);
        sourceKeys.set(source, { host, ip: ipKey(host) });
      }
    }
  }
  return result.sort((a, b) => {
    let order = 0;
    switch (options.sort) {
      case "source": order = compareSource(sourceKeys.get(a.connection.source)!, sourceKeys.get(b.connection.source)!); break;
      case "uplinkRate": order = compare(a.uplinkRate, b.uplinkRate); break;
      case "downlinkRate": order = compare(a.downlinkRate, b.downlinkRate); break;
      case "uplinkTotal": order = compare(a.uplinkTotal, b.uplinkTotal); break;
      case "downlinkTotal": order = compare(a.downlinkTotal, b.downlinkTotal); break;
      case "traffic": order = compare(a.uplinkRate + a.downlinkRate, b.uplinkRate + b.downlinkRate); break;
      case "trafficTotal": order = compare(a.uplinkTotal + a.downlinkTotal, b.uplinkTotal + b.downlinkTotal); break;
      case "date": order = compare(a.connection.createdAt, b.connection.createdAt); break;
    }
    // Resolve equal metrics consistently so live updates do not shuffle ties.
    return sign * order || compare(b.connection.createdAt, a.connection.createdAt) || compare(a.connection.id, b.connection.id);
  });
}
