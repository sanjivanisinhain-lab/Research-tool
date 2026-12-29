// @vitest-environment node
import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import { findDuplicates } from "../duplicates";

const LINES = ["I always compare the price on three apps before buying anything", "Delivery was late and nobody told me anything about the delay"];

describe("finding people counted twice", () => {
  it("reports two IDs holding the same text, and ignores withdrawn uploads", () => {
    const db = openDb(":memory:");
    db.exec("INSERT INTO studies VALUES ('S1','Calls','Snapdeal','2026-09-01')");
    const add = (p: string, text: string, status = "approved") => {
      db.prepare("INSERT INTO participants VALUES (?,'S1','{}','2026-10-01')").run(p);
      db.prepare("INSERT INTO sources(id,study_id,participant_id,source_type,origin,title,status,created_at) VALUES (?,'S1',?,'cx_call','researcher_notes','n',?,'2026-10-01')").run(`SRC-${p}`, p, status);
      db.prepare("INSERT INTO utterances(source_id,participant_id,speaker,seq,text) VALUES (?,?,'note',1,?)").run(`SRC-${p}`, p, text);
    };
    add("P001", LINES.join(". "));
    add("P002", LINES.join(". "));
    add("P003", LINES.join(". "), "rejected");
    add("P004", "A completely different person talking about sizes that never fit");
    const r = findDuplicates(db);
    expect(r.participants).toBe(3);
    expect(r.pairs).toEqual([{ a: "P001", b: "P002", shared: 2, of: 2 }]);
    expect(r.repeatedSheetIds).toEqual([]);
  });
});

describe("one sheet ID on two rows", () => {
  it("says whether it is counted once or twice", () => {
    const db = openDb(":memory:");
    db.exec("INSERT INTO studies VALUES ('S1','Calls','Snapdeal','2026-09-01')");
    db.exec("INSERT INTO sheet_links(id,name,spreadsheet_id,study_name,product,created_at) VALUES ('L1','Hub','x','Calls','Snapdeal','2026-10-01')");
    for (const p of ["P001", "P002"]) {
      db.prepare("INSERT INTO participants VALUES (?,'S1','{}','2026-10-01')").run(p);
      db.prepare("INSERT INTO sources(id,study_id,participant_id,source_type,origin,title,status,created_at) VALUES (?,'S1',?,'cx_call','researcher_notes','n','approved','2026-10-01')").run(`SRC-${p}`, p);
    }
    const row = (tab: string, ext: string, p: string) => db.prepare("INSERT INTO sheet_rows(link_id,tab,row_number,content_hash,source_id,external_id,participant_id,cells_json,updated_at) VALUES ('L1',?,2,'h',?,?,?,'[]','2026-10-01')").run(tab, `SRC-${p}`, ext, p);
    row("A", "JAC-01", "P001"); row("B", "JAC-01", "P001");
    row("A", "JAC-02", "P001"); row("B", "JAC-02", "P002");
    expect(findDuplicates(db).repeatedSheetIds.map((x) => [x.id, x.countedAs])).toEqual([["JAC-01", ["P001"]], ["JAC-02", ["P001", "P002"]]]);
  });
});
