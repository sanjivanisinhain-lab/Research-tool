// @vitest-environment node
import { describe, expect, it } from "vitest";
import { openDb, type Db } from "../db";
import { createLink, syncSheet } from "../sheets";
import type { SheetsClient } from "../google";
import { mergeBySheetId } from "../mergeDuplicates";

const HEAD = ["Participant ID", "Notes", "Study"];
const tabs: Record<string, string[][]> = {
  Hub: [HEAD, ["JAC-01", "Compares prices on three apps before buying anything", "Calls"]],
  Tracker: [HEAD, ["JAC-01", "Connected, prefers cash on delivery for the first order", "Calls"]],
};
const client: SheetsClient = {
  serviceAccountEmail: "r@p.iam.gserviceaccount.com",
  async spreadsheet() { return { title: "Hub", tabs: Object.keys(tabs).map((t, i) => ({ title: t, gid: String(i), hidden: false })) }; },
  async values(_i: string, t: string) { return tabs[t]!.map((r) => [...r]); },
};
const people = (db: Db) => (db.prepare("SELECT COUNT(DISTINCT participant_id) n FROM sources WHERE status!='rejected'").get() as { n: number }).n;
const load = async () => {
  const db = openDb(":memory:"); const id = createLink(db, { url: "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789", name: "Hub" });
  await syncSheet(db, client, id, { termsPath: "", import: true });
  return db;
};

describe("one sheet ID, one participant", () => {
  it("imports an ID listed on two tabs as one person", async () => {
    const db = await load();
    expect(people(db)).toBe(1);
  });

  it("previews without changing anything, then merges records split by an earlier import", async () => {
    const db = await load();
    // Recreate the old fault: the Tracker row became a second participant.
    db.exec("INSERT INTO participants SELECT 'P999', study_id, meta_json, created_at FROM participants LIMIT 1");
    const sid = (db.prepare("SELECT source2_id s FROM sheet_rows WHERE tab='Tracker'").get() as { s: string }).s;
    db.prepare("UPDATE sources SET participant_id='P999' WHERE id=?").run(sid);
    db.prepare("UPDATE utterances SET participant_id='P999' WHERE source_id=?").run(sid);
    db.prepare("UPDATE sheet_rows SET participant_id='P999' WHERE tab='Tracker'").run();
    expect(mergeBySheetId(db, false)).toMatchObject({ participantsBefore: 2, participantsAfter: 1 });
    expect(people(db)).toBe(2);
    expect(mergeBySheetId(db, true).merged).toHaveLength(1);
    expect(people(db)).toBe(1);
    expect(db.prepare("SELECT COUNT(*) n FROM participants WHERE id='P999'").get()).toEqual({ n: 0 });
  });
});
