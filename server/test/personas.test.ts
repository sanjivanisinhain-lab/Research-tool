// @vitest-environment node
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "../db";
import { needsPlainNames, plainNames, synthesise } from "../ai/personas";
import { startWorker } from "../jobs";
import { MockProvider } from "../ai/provider";

function seed() {
  const db = openDb(":memory:");
  db.exec("INSERT INTO studies VALUES ('S1','Study','Shop','2026-01-01')");
  for (let i = 1; i <= 4; i++) {
    const p = `P00${i}`;
    db.exec(`INSERT INTO participants VALUES ('${p}','S1','{"payment_type":"COD"}','2026-01-01');
      INSERT INTO sources(id,study_id,participant_id,source_type,origin,title,created_at) VALUES ('SRC${i}','S1','${p}','cx_call','researcher_notes','t','2026-01-01');
      INSERT INTO evidence(source_id,participant_id,original_text,kind,provenance,theme,sentiment,status,created_at) VALUES ('SRC${i}','${p}','q${i}','said','participant_verbatim','cod trust','negative','${i === 4 ? "pending" : "approved"}','2026-01-01');`);
  }
  return db;
}
const responder = (req: any) => req.system.includes("define user SEGMENTS")
  ? { segments: [{ name: "COD users", characteristic: "pay cash" }, { name: "tiny", characteristic: "x" }], personas: [{ name: "Cash Cautious", description: "d" }] }
  : req.system.includes("Assign each participant")
    ? { assignments: [
        { participant_id: "P001", segments: ["COD users", "tiny"], personas: ["Cash Cautious"] }, { participant_id: "P002", segments: ["COD users"], personas: ["Cash Cautious"] },
        { participant_id: "P003", segments: ["COD users"], personas: ["Cash Cautious", "Unknown persona"] }, { participant_id: "PXXX", segments: ["COD users"], personas: ["Cash Cautious"] } ] }
    : { traits: [{ type: "trust_barrier", text: "supported", evidence_ids: [1, 2, 999] }, { type: "need", text: "invented", evidence_ids: [999] }, { type: "gap", text: "unknown X", evidence_ids: [] }] };

describe("synthesis", () => {
  it("uses approved evidence only, drops fake ids/unsupported traits, ignores small clusters", async () => {
    const db = seed();
    const r = await synthesise(db, new MockProvider(responder));
    expect(r).toMatchObject({ segments: 1, personas: 1, traitsKept: 2, traitsDropped: 1, includesUnreviewed: false });
    expect(db.prepare("SELECT COUNT(*) n FROM segment_participants").get()).toEqual({ n: 3 }); // PXXX removed
    expect(db.prepare("SELECT DISTINCT evidence_id FROM persona_trait_evidence ORDER BY 1").all()).toEqual([{ evidence_id: 1 }, { evidence_id: 2 }]);
    expect(db.prepare("SELECT evidence_count FROM synthesis_runs").get()).toEqual({ evidence_count: 3 });
  });
  it("refuses to run with no approved evidence, flags unreviewed runs", async () => {
    const empty = openDb(":memory:");
    await expect(synthesise(empty, new MockProvider(responder))).rejects.toThrow(/approved evidence/);
    const db = seed();
    expect((await synthesise(db, new MockProvider(responder), { includePending: true })).includesUnreviewed).toBe(true);
  });
});

describe("plain names", () => {
  const rename = (db: ReturnType<typeof seed>) => {
    const seg = db.prepare("SELECT id FROM segments").get() as { id: string }; const per = db.prepare("SELECT id FROM personas").get() as { id: string };
    return new MockProvider((req: any) => ({ items: req.prompt.includes("Typical people") ? [{ id: per.id, name: "Trust Seekers" }, { id: "PER-invented", name: "x" }] : [{ id: seg.id, name: "COD Payers" }, { id: seg.id, name: "dup" }] }));
  };
  it("asks for plain names when it builds groups, and builds them already plain", async () => {
    const systems: string[] = []; const db = seed();
    await synthesise(db, new MockProvider((req: any) => { systems.push(req.system); return responder(req); }));
    expect(systems.find((x) => x.includes("define user SEGMENTS"))).toMatch(/2 or 3 words/);
    expect(systems.find((x) => x.includes("evidence-backed traits"))).not.toMatch(/2 or 3 words/); // only names are changed
    expect(needsPlainNames(db)).toBe(false);
  });
  it("renames older groups, name only: descriptions, members, evidence and chats are untouched", async () => {
    const db = seed();
    await synthesise(db, new MockProvider(responder));
    db.exec("UPDATE segments SET plain_name=0; UPDATE personas SET plain_name=0");
    const per = db.prepare("SELECT id, name, description FROM personas").get() as { id: string; name: string; description: string };
    const seg = db.prepare("SELECT characteristic FROM segments").get() as { characteristic: string };
    db.prepare("INSERT INTO persona_messages(id,user_id,persona_id,persona_name,sender,text,created_at) VALUES ('m1','u',?,?,'user','hi','x')").run(per.id, per.name);
    expect(needsPlainNames(db)).toBe(true);
    expect(await plainNames(db, rename(db))).toEqual({ renamed: 2 });
    expect(db.prepare("SELECT name, characteristic FROM segments").get()).toEqual({ name: "COD Payers", characteristic: seg.characteristic });
    expect(db.prepare("SELECT name, description FROM personas").get()).toEqual({ name: "Trust Seekers", description: per.description });
    expect(db.prepare("SELECT persona_name FROM persona_messages").get()).toEqual({ persona_name: "Trust Seekers" });
    expect(db.prepare("SELECT COUNT(*) n FROM persona_participants").get()).toEqual({ n: 3 });
    expect(db.prepare("SELECT COUNT(*) n FROM persona_trait_evidence").get()).toEqual({ n: 2 });
    expect(needsPlainNames(db)).toBe(false);
    expect(await plainNames(openDb(":memory:"), rename(db))).toEqual({ renamed: 0 });
  });
  it("happens by itself in the background, with nothing to press", async () => {
    const db = seed();
    await synthesise(db, new MockProvider(responder));
    db.exec("UPDATE segments SET plain_name=0; UPDATE personas SET plain_name=0");
    const stop = startWorker(db, rename(db), 10);
    try {
      for (let i = 0; i < 100 && needsPlainNames(db); i++) await new Promise((r) => setTimeout(r, 20));
      expect(needsPlainNames(db)).toBe(false);
      expect(db.prepare("SELECT name FROM personas").get()).toEqual({ name: "Trust Seekers" });
    } finally { stop(); }
  });
});

describe("short names", () => {
  it("long names made before short labels existed are renamed once; short ones are left alone", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rh-sn-")); const f = path.join(dir, "a.sqlite");
    try {
      let db = openDb(f);
      db.exec("INSERT INTO synthesis_runs(created_at,model,includes_unreviewed,evidence_count,participant_count) VALUES ('x','m',0,0,0)");
      db.exec("INSERT INTO segments(id,run_id,name,characteristic,plain_name) VALUES ('S1',1,'Pay cash on delivery because they do not trust paying first','c',1),('S2',1,'Price Comparers','c',1)");
      db.exec("DELETE FROM audit_log WHERE action='audiences.short_names_reset'"); db.close();
      db = openDb(f);
      expect(db.prepare("SELECT id, plain_name FROM segments ORDER BY id").all()).toEqual([{ id: "S1", plain_name: 0 }, { id: "S2", plain_name: 1 }]);
      db.exec("UPDATE segments SET plain_name=1"); db.close();
      db = openDb(f); // a second start must not mark them again
      expect(db.prepare("SELECT COUNT(*) n FROM segments WHERE plain_name=0").get()).toEqual({ n: 0 }); db.close();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
