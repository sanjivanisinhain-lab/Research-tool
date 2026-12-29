/** One person per sheet ID. Earlier imports made a second participant when the same ID sat on two tabs; this folds them back into one. */
import { audit, type Db } from "./db";
import { withdrawSources } from "./sheetsHub";

export type MergeResult = { merged: { sheetId: string; keep: string; folded: string[] }[]; identicalWithdrawn: number; participantsBefore: number; participantsAfter: number };

const counted = (db: Db) => (db.prepare("SELECT COUNT(DISTINCT participant_id) n FROM sources WHERE status!='rejected' AND participant_id IS NOT NULL").get() as { n: number }).n;
const textOf = (db: Db, sourceId: string) => (db.prepare("SELECT text FROM utterances WHERE source_id=? ORDER BY seq").all(sourceId) as { text: string }[])
  .map((u) => u.text).join(" ").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

/** With apply=false everything is worked out and then undone, so the preview is exactly what would happen. */
export function mergeBySheetId(db: Db, apply: boolean): MergeResult {
  const res: MergeResult = { merged: [], identicalWithdrawn: 0, participantsBefore: counted(db), participantsAfter: 0 };
  db.exec("BEGIN");
  try {
    // An ID means one person within one linked sheet; the same ID in a different sheet may be someone else.
    const groups = db.prepare("SELECT link_id l, external_id e FROM sheet_rows WHERE external_id IS NOT NULL GROUP BY link_id, external_id HAVING COUNT(*) > 1 ORDER BY external_id").all() as { l: string; e: string }[];
    for (const g of groups) {
      const ids = (db.prepare(`SELECT r.participant_id p FROM sheet_rows r WHERE r.link_id=?1 AND r.external_id=?2
        UNION SELECT s.participant_id FROM sheet_rows r JOIN sources s ON s.id=r.source_id OR s.id=r.source2_id WHERE r.link_id=?1 AND r.external_id=?2`).all(g.l, g.e) as { p: string | null }[])
        .map((x) => x.p).filter((p): p is string => !!p).sort((a, b) => a.length - b.length || a.localeCompare(b));
      const [keep, ...folded] = ids;
      if (!keep || !folded.length) continue;
      for (const old of folded) {
        for (const t of ["sources", "utterances", "evidence", "sheet_rows"]) db.prepare(`UPDATE ${t} SET participant_id=? WHERE participant_id=?`).run(keep, old);
        // Details the kept record is missing are taken from the folded one.
        db.prepare("INSERT OR IGNORE INTO participant_attributes(participant_id) VALUES (?)").run(keep);
        for (const c of ["age", "tier", "state", "gender", "payment", "customer"])
          db.prepare(`UPDATE participant_attributes SET ${c}=(SELECT ${c} FROM participant_attributes WHERE participant_id=?2), ${c}_src=(SELECT ${c}_src FROM participant_attributes WHERE participant_id=?2) WHERE participant_id=?1 AND ${c} IS NULL`).run(keep, old);
        for (const t of ["segment_participants", "persona_participants", "participant_attributes", "participants"])
          db.prepare(`DELETE FROM ${t} WHERE ${t === "participants" ? "id" : "participant_id"}=?`).run(old);
      }
      res.merged.push({ sheetId: g.e, keep, folded });
      // The same words from both tabs are kept once.
      const seen = new Map<string, string>();
      for (const { id } of db.prepare("SELECT id FROM sources WHERE participant_id=? AND status!='rejected' ORDER BY created_at, id").all(keep) as { id: string }[]) {
        const text = textOf(db, id); if (!text) continue;
        const first = seen.get(text);
        if (!first) { seen.set(text, id); continue; }
        withdrawSources(db, [id], "Replaced: the same text is already stored for this participant");
        db.prepare("UPDATE sheet_rows SET source_id=? WHERE source_id=?").run(first, id);
        db.prepare("UPDATE sheet_rows SET source2_id=? WHERE source2_id=?").run(first, id);
        res.identicalWithdrawn++;
      }
    }
    res.participantsAfter = counted(db);
    if (apply) { audit(db, "participants.merged_by_sheet_id", { merged: res.merged.length, identicalWithdrawn: res.identicalWithdrawn }); db.exec("COMMIT"); }
    else db.exec("ROLLBACK");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  return res;
}
