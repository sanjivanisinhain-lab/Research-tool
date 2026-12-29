/** Read-only check: is anyone in the research counted more than once? Reports participant IDs and counts only, never text. */
import type { Db } from "./db";

export type DuplicatePair = { a: string; b: string; shared: number; of: number };
export type DuplicateReport = { participants: number; pairs: DuplicatePair[]; repeatedSheetIds: { id: string; rows: number; where: string[]; countedAs: string[] }[] };

const MIN_CHARS = 40; // short replies ("haan theek hai") are said by many different people

export function findDuplicates(db: Db): DuplicateReport {
  // Only sources that still count: replaced or rejected uploads are already out of answers.
  const rows = db.prepare("SELECT s.participant_id p, u.text t FROM utterances u JOIN sources s ON s.id=u.source_id WHERE s.status!='rejected' AND s.participant_id IS NOT NULL AND u.speaker!='interviewer'").all() as { p: string; t: string }[];
  const lines = new Map<string, Set<string>>();
  for (const { p, t } of rows) {
    const set = lines.get(p) ?? new Set<string>(); lines.set(p, set);
    for (const part of t.split(/\n|(?<=[.!?।])\s+/)) {
      const key = part.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
      if (key.length >= MIN_CHARS) set.add(key);
    }
  }
  const owners = new Map<string, string[]>();
  for (const [p, set] of lines) for (const l of set) owners.set(l, [...(owners.get(l) ?? []), p]);
  const shared = new Map<string, number>();
  for (const who of owners.values()) {
    if (who.length < 2 || who.length > 4) continue; // a line many people share is a template or a script, not a copy
    const sorted = [...who].sort();
    for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length; j++) { const k = `${sorted[i]}|${sorted[j]}`; shared.set(k, (shared.get(k) ?? 0) + 1); }
  }
  const pairs: DuplicatePair[] = [];
  for (const [k, n] of shared) {
    const [a, b] = k.split("|") as [string, string];
    const of = Math.min(lines.get(a)!.size, lines.get(b)!.size);
    if (n >= 3 || n / of >= 0.5) pairs.push({ a, b, shared: n, of });
  }
  pairs.sort((x, y) => y.shared / y.of - x.shared / x.of || y.shared - x.shared);
  // Two rows with one sheet ID only inflate numbers if they ended up as different participants that both still count.
  const active = new Set((db.prepare("SELECT DISTINCT participant_id p FROM sources WHERE status!='rejected' AND participant_id IS NOT NULL").all() as { p: string }[]).map((x) => x.p));
  const sheet = db.prepare("SELECT r.external_id e, l.name n, r.tab tab, r.participant_id p, s1.participant_id p1, s2.participant_id p2 FROM sheet_rows r JOIN sheet_links l ON l.id=r.link_id LEFT JOIN sources s1 ON s1.id=r.source_id LEFT JOIN sources s2 ON s2.id=r.source2_id WHERE r.state='live' AND r.external_id IS NOT NULL ORDER BY r.external_id").all() as { e: string; n: string; tab: string; p: string | null; p1: string | null; p2: string | null }[];
  const byId = new Map<string, typeof sheet>();
  for (const r of sheet) byId.set(r.e, [...(byId.get(r.e) ?? []), r]);
  const repeatedSheetIds = [...byId].filter(([, v]) => v.length > 1).map(([id, v]) => ({
    id, rows: v.length,
    where: v.map((r) => `${r.n} / ${r.tab}`),
    countedAs: [...new Set(v.flatMap((r) => [r.p, r.p1, r.p2]).filter((p): p is string => !!p && active.has(p)))].sort(),
  }));
  return { participants: lines.size, pairs, repeatedSheetIds };
}
