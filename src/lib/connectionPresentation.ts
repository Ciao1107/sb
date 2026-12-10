import type { ConnectionRow } from "../api/daemon";
import { sourceHost } from "./connectionQuery";

export function connectionOverview(rows: Iterable<ConnectionRow>): { active: number; closed: number; all: number; sources: string[] } {
  let active = 0;
  let closed = 0;
  const sources = new Set<string>();

  for (const row of rows) {
    if (row.closedAt === null) active++;
    else closed++;

    const source = sourceHost(row.connection.source);
    if (source) sources.add(source);
  }

  return { active, closed, all: active + closed, sources: [...sources].sort((left, right) => left.localeCompare(right)) };
}
