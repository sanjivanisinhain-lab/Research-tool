import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, FileUp, Loader2, RefreshCw, ShieldCheck, Table2, X } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { adminApi, AdminForbiddenError, type SheetLinkInfo, type SheetSync, type AdminSource, type Redaction, type StudyRequestItem, type TeamUser, type UploadResult } from "@/api/admin";
import { EmptyState, ErrorState, LoadingBlock, PageHeader, StatusBadge, relativeTime } from "@/components/research/primitives";
import { cn } from "@/lib/utils";
import { authApi } from "@/api/auth";
const authMe = authApi.me;

export const Route = createFileRoute("/data")({
  head: () => ({ meta: [{ title: "Research data — Research Hub" }, { name: "description", content: "Upload research, review what the AI extracted, and rebuild audiences." }] }),
  component: DataPage,
});

const isVideo = (name: string) => /\.(mp4|mov|mkv|webm|avi|3gp)$/i.test(name);
const isRecording = (name: string) => /\.(mp3|wav|m4a|aac|ogg|opus|flac|mp4|mov|mkv|webm|avi|3gp)$/i.test(name);
const redactionText = (r: Redaction) => {
  const parts = [r.names && `${r.names} name${r.names === 1 ? "" : "s"}`, r.phones && `${r.phones} number${r.phones === 1 ? "" : "s"}`, r.emails && `${r.emails} email${r.emails === 1 ? "" : "s"}`, r.places && `${r.places} cit${r.places === 1 ? "y" : "ies"}`].filter(Boolean);
  return parts.length ? `Removed ${parts.join(", ")} from the text` : "No names or numbers found in the text";
};
const field = "h-10 w-full rounded-lg border bg-card px-3 text-sm outline-none focus:border-foreground/40";

function DataPage() {
  const jobs = useQuery({ queryKey: ["admin", "jobs"], queryFn: adminApi.jobs, refetchInterval: 4000, retry: false });
  if (jobs.error instanceof AdminForbiddenError) return <TeamOnly />;
  return (
    <div>
      <PageHeader eyebrow="Research data" title="Add research, check what the AI found, keep audiences current." sub="Files you upload here are trusted research. Input from anyone else waits in the review queue." />
      <StatusStrip />
      <Tabs defaultValue="upload" className="mt-6">
        <TabsList className="h-auto flex-wrap justify-start rounded-3xl border bg-card p-1 shadow-sm">
          <TabsTrigger value="upload" className="rounded-full data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">Upload</TabsTrigger>
          <TabsTrigger value="sources" className="rounded-full data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">Sources</TabsTrigger>
          <TabsTrigger value="sheets" className="rounded-full data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">Google Sheets</TabsTrigger>
          <TabsTrigger value="review" className="rounded-full data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">Review queue</TabsTrigger>
          <RequestsTrigger />
          <TabsTrigger value="team" className="rounded-full data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">Team</TabsTrigger>
          <TabsTrigger value="note" className="rounded-full data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">Add a note</TabsTrigger>
        </TabsList>
        <TabsContent value="upload"><UploadTab /></TabsContent>
        <TabsContent value="sources"><SourcesTab /></TabsContent>
        <TabsContent value="sheets"><SheetsTab /></TabsContent>
        <TabsContent value="review"><ReviewTab /></TabsContent>
        <TabsContent value="requests"><RequestsTab /></TabsContent>
        <TabsContent value="team"><TeamTab /></TabsContent>
        <TabsContent value="note"><NoteTab /></TabsContent>
      </Tabs>
    </div>
  );
}

/** The step before a sheet of participants is imported: what it holds, what overlaps earlier uploads, which names may remain. */
function SheetReview({ link, onDone, onMessage }: { link: SheetLinkInfo; onDone: () => void; onMessage: (m: { ok: boolean; text: string }) => void }) {
  const p = link.preview!;
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [manual, setManual] = useState("");
  const toggle = (w: string) => setPicked((s) => { const n = new Set(s); if (n.has(w)) n.delete(w); else n.add(w); return n; });
  const names = useMutation({
    mutationFn: (v: { names: string[]; notNames: string[] }) => adminApi.sheetNames(link.id, v.names, v.notNames),
    onSuccess: (r: SheetSync) => { setPicked(new Set()); setManual(""); onMessage({ ok: true, text: "Updated. The report was made again." }); void r; onDone(); },
    onError: (e: Error) => onMessage({ ok: false, text: e.message }),
  });
  const run = useMutation({
    mutationFn: () => adminApi.importSheet(link.id, true),
    onSuccess: (r: SheetSync) => { onMessage({ ok: r.ok, text: r.message + (r.ok ? " When reading finishes, press Rebuild audiences." : "") }); onDone(); },
    onError: (e: Error) => onMessage({ ok: false, text: e.message }),
  });
  const overlapSources = new Set(p.overlaps.map((o) => o.sourceId)).size;
  return (
    <div className="mt-4 space-y-5 rounded-xl border border-dashed p-4">
      <div>
        <p className="font-medium">Review before importing</p>
        <p className="text-sm text-muted-foreground">Nothing has been imported yet. {p.rows} participants with data were found: {p.transcripts} transcripts and {p.notes} sets of notes.{p.noData > 0 && <> {p.noData} more {p.noData === 1 ? "person is" : "people are"} listed with no transcript or notes yet. {p.noData === 1 ? "That row is" : "Those rows are"} skipped now and picked up once data is added.</>}</p>
        <table className="mt-3 w-full text-sm"><thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1 font-medium">Study</th><th className="py-1 text-right font-medium">People</th><th className="py-1 text-right font-medium">Transcripts</th><th className="py-1 text-right font-medium">Notes</th></tr></thead>
          <tbody>{p.perStudy.map((x) => <tr key={x.study} className="border-t"><td className="py-1.5 pr-3">{x.study}</td><td className="py-1.5 text-right tabular-nums">{x.rows}</td><td className="py-1.5 text-right tabular-nums">{x.transcripts}</td><td className="py-1.5 text-right tabular-nums">{x.notes}</td></tr>)}</tbody></table>
        {p.warnings.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-mixed">{p.warnings.slice(0, 8).map((w, i) => <li key={i}>{w}</li>)}{p.warnings.length > 8 && <li>and {p.warnings.length - 8} more</li>}</ul>}
      </div>

      <div>
        <p className="font-medium">Earlier uploads that hold the same text</p>
        {p.overlaps.length === 0 ? <p className="text-sm text-muted-foreground">None found. Nobody would be counted twice.</p> : (
          <>
            <p className="text-sm text-muted-foreground">{overlapSources} earlier upload{overlapSources === 1 ? "" : "s"} appear to be the same as rows in this sheet. Counting both would count those people twice.</p>
            <ul className="mt-2 max-h-40 space-y-1 overflow-auto text-sm">{p.overlaps.slice(0, 40).map((o, i) => <li key={i} className="tabular-nums"><strong>{o.externalId}</strong> ({o.kind}) matches earlier {o.participantId ?? "upload"} · {o.title} <span className="text-muted-foreground">({o.matched} passages)</span></li>)}</ul>
            <p className="mt-3 text-sm text-muted-foreground">When you import, those earlier uploads are taken out of answers so nobody is counted twice. They stay in the database, marked as replaced.</p>
          </>
        )}
      </div>

      <div>
        <p className="font-medium">Possible names still in the text</p>
        <p className="text-sm text-muted-foreground">Names in your Name column are already removed. These capitalised words look like names but are not in that column. Tick the ones that are people, then remove them. Names written in lowercase or in Devanagari cannot be found this way, so also look through the copy afterwards, or add a name below.</p>
        {p.names.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">No candidates found.</p> : (
          <>
            <ul className="mt-2 flex max-h-44 flex-wrap gap-2 overflow-auto">{p.names.map((n) => <li key={n.word}><label className={cn("inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-sm", picked.has(n.word) && "border-foreground bg-secondary")}><input type="checkbox" className="sr-only" checked={picked.has(n.word)} onChange={() => toggle(n.word)} />{n.word}<span className="text-xs tabular-nums text-muted-foreground">{n.count}</span></label></li>)}</ul>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button className="rounded-full" disabled={!picked.size || names.isPending} onClick={() => names.mutate({ names: [...picked], notNames: [] })}>Remove ticked as names</Button>
              <Button variant="outline" className="rounded-full" disabled={!picked.size || names.isPending} onClick={() => names.mutate({ names: [], notNames: [...picked] })}>Ticked are not names</Button>
            </div>
          </>
        )}
        <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (manual.trim().length >= 2) names.mutate({ names: [manual.trim()], notNames: [] }); }}>
          <input id={`manual-name-${link.id}`} aria-label="Add a name to remove" className={cn(field, "max-w-64")} placeholder="Add a name to remove" value={manual} onChange={(e) => setManual(e.target.value)} />
          <Button type="submit" variant="outline" className="rounded-full" disabled={manual.trim().length < 2 || names.isPending}>Add</Button>
        </form>
      </div>

      <Button className="rounded-full" disabled={run.isPending} onClick={() => run.mutate()}>{run.isPending ? <><Loader2 className="animate-spin" />Importing…</> : `Import ${p.rows} participants`}</Button>
    </div>
  );
}

function SheetsTab() {
  const qc = useQueryClient();
  const info = useQuery({ queryKey: ["admin", "sheets"], queryFn: adminApi.sheets, refetchInterval: 15000 });
  const [form, setForm] = useState({ url: "", name: "", study: "", product: "Snapdeal" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin"] });
  const link = useMutation({
    mutationFn: () => adminApi.linkSheet(form),
    onSuccess: (r) => { setMsg({ ok: r.sync.ok, text: r.sync.message }); setForm({ url: "", name: "", study: "", product: form.product }); refresh(); },
    onError: (e: Error) => setMsg({ ok: false, text: e.message }),
  });
  const sync = useMutation({
    mutationFn: ({ id, force }: { id: string; force?: boolean }) => adminApi.syncSheet(id, force),
    onSuccess: (r) => { setMsg({ ok: r.ok, text: r.message }); refresh(); },
    onError: (e: Error) => setMsg({ ok: false, text: e.message }),
  });
  const toggle = useMutation({ mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => adminApi.setSheetEnabled(id, enabled), onSuccess: refresh });
  if (info.isLoading) return <LoadingBlock rows={3} />;
  if (info.isError || !info.data) return <ErrorState onRetry={() => info.refetch()} />;
  const d = info.data;
  return (
    <div className="mt-6 space-y-6">
      <section className="tint-0 tint-top rounded-2xl border bg-card p-6 shadow-sm">
        <h2 className="text-lg font-semibold">Keep a Google Sheet up to date automatically</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Link the sheet where you keep call notes. The tool checks it every few minutes: new rows are added, edited rows are read again, and removed rows are flagged. A redacted copy is kept so anyone can open the exact row an insight came from. Names, numbers and cities never appear in it.</p>
        {!d.configured ? (
          <div className="mt-4 rounded-xl border border-dashed p-4 text-sm">
            <p className="font-medium">Google access isn't set up on the server.</p>
            <p className="mt-1 text-muted-foreground">You can still use a sheet without it: in Google Sheets choose File, Download, Microsoft Excel, then upload that file on the Upload tab. It gets the same review and the same "View row" links. Upload the updated file whenever the sheet changes. For automatic updates, do the setup below.</p>
            <p className="mt-3 font-medium">One-time setup for automatic updates:</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>In Google Cloud, create a project and turn on the Google Sheets API.</li>
              <li>Create a service account and download its JSON key.</li>
              <li>Start the server with <code>GOOGLE_SERVICE_ACCOUNT_FILE</code> set to the path of that file.</li>
              <li>Return here. This page will show the account's email address to share your sheet with.</li>
            </ol>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <p className="rounded-xl bg-secondary p-3 text-sm">Share your Google Sheet with <strong className="break-all">{d.serviceAccountEmail}</strong> as a <strong>Viewer</strong>, then paste the sheet's link below.</p>
            <form className="grid gap-3 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setMsg(null); link.mutate(); }}>
              <Label text="Google Sheet link"><input id="sheet-url" className={field} inputMode="url" placeholder="https://docs.google.com/spreadsheets/d/…" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} /></Label>
              <Label text="Name" hint="Optional. Defaults to the sheet's title."><input id="sheet-name" className={field} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Label>
              <Label text="Study name" hint="Optional. Groups these calls with a study."><input id="sheet-study" className={field} value={form.study} onChange={(e) => setForm({ ...form, study: e.target.value })} /></Label>
              <Label text="Product"><input id="sheet-product" className={field} value={form.product} onChange={(e) => setForm({ ...form, product: e.target.value })} /></Label>
              <div className="md:col-span-2"><Button type="submit" className="rounded-full" disabled={!form.url.trim() || link.isPending}>{link.isPending ? <><Loader2 className="animate-spin" />Linking and reading…</> : "Link sheet"}</Button></div>
            </form>
          </div>
        )}
        {msg && <p role="status" className={cn("mt-3 text-sm", msg.ok ? "text-strong" : "text-risk")}>{msg.text}</p>}
      </section>
      {d.links.length > 0 && (
        <ul className="space-y-3">
          {d.links.map((l: SheetLinkInfo) => (
            <li key={l.id} className="tint-4 tint-top rounded-2xl border bg-card p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 font-semibold"><Table2 className="size-4 shrink-0" /><span className="truncate">{l.name}</span>{l.source === "upload" && <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-normal">Uploaded file</span>}{!l.enabled && <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-normal">Paused</span>}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{l.rows} row{l.rows === 1 ? "" : "s"}{l.removedRows ? ` · ${l.removedRows} removed from the sheet` : ""} · {l.lastSyncedAt ? `last read ${relativeTime(l.lastSyncedAt)}` : "not read yet"}</p>
                  {l.lastMessage && <p className={cn("mt-1 text-sm", l.lastStatus === "ok" ? "text-muted-foreground" : l.lastStatus === "needs_confirmation" || l.lastStatus === "preview" ? "text-mixed" : "text-risk")}>{l.lastMessage}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {l.lastStatus === "needs_confirmation" && <Button className="rounded-full" disabled={sync.isPending} onClick={() => sync.mutate({ id: l.id, force: true })}>Apply anyway</Button>}
                  {l.source === "google" && <Button variant="outline" className="rounded-full" disabled={sync.isPending} onClick={() => sync.mutate({ id: l.id })}><RefreshCw className={cn(sync.isPending && "animate-spin")} />Read now</Button>}
                  {l.source === "google" && <Button variant="outline" className="rounded-full" onClick={() => toggle.mutate({ id: l.id, enabled: !l.enabled })}>{l.enabled ? "Pause" : "Resume"}</Button>}
                  {l.tabs.length > 0 && <Button asChild variant="outline" className="rounded-full"><Link to="/sheets/$id" params={{ id: l.id }} search={{ tab: l.tabs[0]!.title }}>View</Link></Button>}
                </div>
              </div>
              {!l.imported && l.preview && <SheetReview link={l} onDone={refresh} onMessage={setMsg} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TeamOnly() {
  return (
    <div className="mx-auto mt-16 max-w-md rounded-2xl border bg-card p-8">
      <ShieldCheck className="size-6" />
      <h1 className="mt-3 font-display text-2xl font-semibold">Research team only</h1>
      <p className="mt-1 text-sm text-muted-foreground">Managing research data is limited to admins. Ask a research team admin if you need access.</p>
    </div>
  );
}

function StatusStrip() {
  const qc = useQueryClient();
  const jobs = useQuery({ queryKey: ["admin", "jobs"], queryFn: adminApi.jobs, refetchInterval: 4000 });
  const rebuild = useMutation({ mutationFn: adminApi.rebuildAudiences, onSuccess: () => qc.invalidateQueries({ queryKey: ["admin"] }) });
  const check = useMutation({ mutationFn: adminApi.checkAi, onSuccess: () => qc.invalidateQueries({ queryKey: ["admin"] }) });
  const retry = useMutation({ mutationFn: adminApi.retryJob, onSuccess: () => qc.invalidateQueries({ queryKey: ["admin"] }) });
  const n = (s: string) => jobs.data?.counts.find((c) => c.status === s)?.n ?? 0;
  const busy = n("queued") + n("running");
  return (
    <div className="tint-0 tint-top mt-2 rounded-2xl border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <span className="flex items-center gap-2">{busy > 0 ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4 text-strong" />}{busy > 0 ? `Working on ${busy} task${busy === 1 ? "" : "s"} (transcribing and reading)` : "AI is idle"}</span>
        <span className="text-muted-foreground">{n("done")} done{n("failed") > 0 && <> · <span className="font-medium text-risk">{n("failed")} failed</span></>}</span>
        {jobs.data && !jobs.data.aiConfigured && <span className="font-medium text-risk">AI key not set: reading is paused</span>}
        <Button variant="outline" size="sm" className="ml-auto rounded-full" disabled={check.isPending} onClick={() => check.mutate()} title="Sends one tiny request to the AI service and tells you whether it works, and if not, why.">{check.isPending ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <Check className="mr-1.5 size-3.5" />}Check AI</Button>
        <Button variant="outline" size="sm" className="rounded-full" disabled={rebuild.isPending || busy > 0} onClick={() => rebuild.mutate()}>
          <RefreshCw className="mr-1.5 size-3.5" />Rebuild audiences
        </Button>
      </div>
      {check.data && <p role="status" className={cn("mt-2 text-sm", check.data.ok ? "text-strong" : "text-risk")}>{check.data.message}{check.data.model && !check.data.ok ? ` (model: ${check.data.model})` : ""}</p>}
      {jobs.data?.aiPause && <p className="mt-2 text-sm text-mixed">Reading is paused until about {new Date(jobs.data.aiPause.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. {jobs.data.aiPause.reason}</p>}
      {rebuild.isError && <p className="mt-2 text-xs text-risk">{(rebuild.error as Error).message}</p>}
      {rebuild.isSuccess && <p className="mt-2 text-xs text-muted-foreground">Rebuilding segments and personas from approved evidence. This takes a few minutes.</p>}
      {jobs.data?.recentFailures.slice(0, 3).map((f) => (
        <div key={f.id} className="mt-2 flex items-center gap-3 text-xs"><span className={f.retrying ? "text-mixed" : "text-risk"}>{f.kind === "extract" ? "Reading a source" : "Rebuilding audiences"} {f.retrying ? "hit a problem" : "failed"}: {f.error}</span>{!f.retrying && <button className="font-medium underline" onClick={() => retry.mutate(f.id)}>Retry</button>}</div>
      ))}
    </div>
  );
}

type Row = { name: string; state: "waiting" | "uploading" | "done"; result?: UploadResult; error?: string };

function UploadTab() {
  const qc = useQueryClient();
  const sources = useQuery({ queryKey: ["admin", "sources"], queryFn: adminApi.sources });
  const studies = [...new Set((sources.data ?? []).map((s) => s.study))];
  const [meta, setMeta] = useState({ study: "", product: "", kind: "cx_call" as "cx_call" | "interview", date: "", names: "" });
  const [rows, setRows] = useState<Row[]>([]);
  const [over, setOver] = useState(false);
  const [ack, setAck] = useState(false);
  const [screen, setScreen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const set = (k: keyof typeof meta) => (e: { target: { value: string } }) => setMeta((m) => ({ ...m, [k]: e.target.value }));

  async function run(files: File[]) {
    // A spreadsheet can carry its own Study column (one per person), so the box is only required for other files.
    if (!meta.study.trim() && files.some((f) => !/\.(xlsx|csv)$/i.test(f.name))) { setRows((r) => [...r, { name: "", state: "done", error: "Enter a study name first, so these files are grouped correctly. (Not needed for an Excel or CSV sheet that has a Study column.)" }]); return; }
    const offset = rows.length; // keep earlier results visible; new uploads are added below them
    setRows((r) => [...r, ...files.map((f): Row => ({ name: f.name, state: "waiting" }))]);
    const patch = (i: number, p: Partial<Row>) => setRows((r) => r.map((x, j) => (j === offset + i ? { ...x, ...p } : x)));
    for (const [i, f] of files.entries()) {
      if (isRecording(f.name) && !ack) { patch(i, { state: "done", error: "Tick the box about recordings (left) first, then upload this file again." }); continue; }
      patch(i, { state: "uploading" });
      try { patch(i, { state: "done", result: await adminApi.upload(f, meta, ack, screen && isVideo(f.name)) }); }
      catch (e) { patch(i, { state: "done", error: (e as Error).message }); }
    }
    qc.invalidateQueries({ queryKey: ["admin"] });
  }

  return (
    <div className="mt-6 grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
      <div className="tint-4 tint-top space-y-4 rounded-2xl border bg-card p-5 shadow-sm">
        <Label text="Study name" hint="Groups files, e.g. “Snapdeal CX calls (Nov 2026)”. Needed for transcripts and notes files. Leave it empty for an Excel or CSV sheet with a Study column: each row's own study is used.">
          <input list="studies" className={field} value={meta.study} onChange={set("study")} placeholder="Snapdeal CX calls" />
          <datalist id="studies">{studies.map((s) => <option key={s} value={s} />)}</datalist>
        </Label>
        <div className="grid grid-cols-2 gap-3">
          <Label text="Product"><input className={field} value={meta.product} onChange={set("product")} placeholder="Snapdeal" /></Label>
          <Label text="Session date"><input type="date" className={field} value={meta.date} onChange={set("date")} /></Label>
        </div>
        <Label text="Type of research">
          <select className={field} value={meta.kind} onChange={set("kind")}><option value="cx_call">CX call</option><option value="interview">Interview</option></select>
        </Label>
        <Label text="Names to remove" hint="Optional. Comma-separated names of participants or interviewers. Names in a spreadsheet's Name column are removed automatically.">
          <input className={field} value={meta.names} onChange={set("names")} placeholder="Asha, Rohit" />
        </Label>
        <label className="flex gap-2.5 rounded-lg border border-mixed/40 bg-mixed-soft/50 p-3 text-xs">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={ack} onChange={(e) => setAck(e.target.checked)} aria-label="Approve sending recordings to Gemini" />
          <span><span className="font-semibold">Recordings (audio or video)</span> are sent to Google Gemini exactly as recorded. Voices and spoken names can't be removed first, and on Gemini's free tier Google may use them to improve its products. Names in the finished transcript are removed. <span className="font-semibold">I approve this for the recordings I upload.</span></span>
        </label>
        <label className="flex gap-2.5 rounded-lg border border-mixed/40 bg-mixed-soft/50 p-3 text-xs">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={screen} onChange={(e) => setScreen(e.target.checked)} aria-label="Approve analysing what is on screen" />
          <span><span className="font-semibold">Also analyse what happens on screen</span> in videos (taps, scrolling, pauses, going back). The <span className="font-semibold">picture</span> is sent to Gemini as recorded. Screens can show names, phone numbers, addresses and order details that can't be removed first, and on the free tier Google may use them. Descriptions are AI-written, so check them. <span className="font-semibold">I approve this for the videos I upload.</span> Recordings are deleted once processed.</span>
        </label>
        <p className="flex gap-2 rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground"><ShieldCheck className="mt-0.5 size-4 shrink-0" />Names, mobile numbers, emails and cities are removed before anything is stored or sent to the AI. Original files and their file names are not kept.</p>
      </div>
      <div>
        <div role="button" tabIndex={0} aria-label="Choose files to upload" onClick={() => input.current?.click()} onKeyDown={(e) => e.key === "Enter" && input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); run([...e.dataTransfer.files]); }}
          className={cn("grid cursor-pointer place-items-center rounded-2xl border-2 border-dashed bg-card px-6 py-14 text-center transition-colors", over ? "border-brand bg-strong-soft" : "border-brand/35 hover:border-brand hover:bg-strong-soft/40")}>
          <span className="tint-0 tint-soft grid size-16 place-items-center rounded-2xl"><FileUp className="size-7" /></span>
          <p className="mt-3 font-display text-lg font-semibold">Drop files here, or click to choose</p>
          <p className="mt-1 text-sm text-muted-foreground">CSV and Excel call notes · transcripts as txt, docx or pdf · recordings as mp3, wav, m4a, mp4, mov</p>
          <p className="mt-1 text-xs text-muted-foreground">Recordings are transcribed in the background. Tick the screen option to also analyse what happens on screen in videos. Scanned PDFs can't be read yet.</p>
          <input ref={input} type="file" multiple hidden accept=".csv,.xlsx,.txt,.md,.docx,.pdf,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac,.mp4,.mov,.mkv,.webm" onChange={(e) => { run([...(e.target.files ?? [])]); e.target.value = ""; }} />
        </div>
        <ul className="mt-4 space-y-2">{rows.map((r, i) => <ResultRow key={i} row={r} />)}</ul>
      </div>
    </div>
  );
}

function ResultRow({ row }: { row: Row }) {
  const r = row.result;
  const tone = row.error || r?.status === "failed" || r?.status === "unsupported" ? "risk" : r?.status === "partial" || r?.status === "queued" || r?.status === "review" ? "mixed" : "strong";
  return (
    <li className="rounded-xl border bg-card p-4 text-sm">
      <div className="flex items-center gap-3">
        {row.state !== "done" ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : <span className={cn("size-2.5 rounded-full", tone === "risk" ? "bg-risk" : tone === "mixed" ? "bg-mixed" : "bg-strong")} />}
        <span className="min-w-0 flex-1 truncate font-medium">{row.name || "Upload"}</span>
        {r && <StatusBadge tone={tone === "risk" ? "risk" : tone === "mixed" ? "mixed" : "strong"}>{r.status}</StatusBadge>}
        {row.state === "waiting" && <span className="text-xs text-muted-foreground">waiting</span>}
      </div>
      {(row.error || r) && <p className="mt-1.5 text-muted-foreground">{row.error ?? r?.message}</p>}
      {r && r.sourcesAdded + r.sourcesSkipped > 0 && (
        <p className="mt-1 text-xs text-muted-foreground">{r.format} · {r.participantsAdded} participant{r.participantsAdded === 1 ? "" : "s"} · {redactionText(r.redaction)}{r.sourcesSkipped > 0 && ` · ${r.sourcesSkipped} already imported`}{r.jobsQueued ? " · AI reading queued" : ""}</p>
      )}
    </li>
  );
}

function Label({ text, hint, children }: { text: string; hint?: string; children: ReactNode }) {
  return <label className="block"><span className="text-sm font-medium">{text}</span><span className="mt-1.5 block">{children}</span>{hint && <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>}</label>;
}

const JOB_LABEL: Record<string, string> = { queued: "Waiting for AI", running: "AI reading", done: "Read", failed: "Failed" };
function SourcesTab() {
  const q = useQuery({ queryKey: ["admin", "sources"], queryFn: adminApi.sources, refetchInterval: 5000 });
  const jobs = useQuery({ queryKey: ["admin", "jobs"], queryFn: adminApi.jobs, refetchInterval: 4000 });
  const inProgress = jobs.data?.transcriptions ?? [];
  const [viewing, setViewing] = useState<string | null>(null);
  if (q.isLoading) return <div className="mt-6"><LoadingBlock /></div>;
  if (q.isError) return <div className="mt-6"><ErrorState onRetry={() => q.refetch()} /></div>;
  const rows: AdminSource[] = q.data ?? [];
  if (!rows.length && !inProgress.length) return <div className="mt-6"><EmptyState title="No research yet" body="Upload a file on the Upload tab to get started." /></div>;
  return (
    <div className="mt-6">
    {inProgress.length > 0 && (
      <ul className="mb-4 space-y-2">
        {inProgress.map((t) => (
          <li key={t.id} className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm"><Loader2 className="size-4 animate-spin text-muted-foreground" /><span className="font-medium">Recording · {t.study}</span><span className="text-muted-foreground">{t.status === "queued" ? "Waiting to start" : t.note}</span><span className="ml-auto text-xs text-muted-foreground">{relativeTime(t.createdAt)}</span></li>
        ))}
      </ul>
    )}
    <SourceTextDialog id={viewing} onClose={() => setViewing(null)} />
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full text-left text-sm">
        <thead className="border-b bg-muted/40"><tr>{["Participant", "Study", "Type", "From", "Evidence", "AI", "Privacy", "Added", ""].map((h) => <th key={h} className="eyebrow px-4 py-3">{h}</th>)}</tr></thead>
        <tbody>{rows.map((s) => (
          <tr key={s.id} className="border-b last:border-0 align-top">
            <td className="px-4 py-3 font-medium tabular-nums">{s.participantId}</td>
            <td className="px-4 py-3">{s.study}{s.quality === "noisy_asr" && <span className="block text-xs text-mixed">Noisy machine transcript</span>}{s.quality === "asr_gemini" && <span className="block text-xs text-mixed">Machine transcript: check wording</span>}{s.quality === "asr_screen_gemini" && <span className="block text-xs text-mixed">Machine transcript + AI screen description: check against the recording</span>}</td>
            <td className="px-4 py-3 text-xs">{s.sourceType === "cx_call" ? "CX call" : "Interview"}<span className="block text-muted-foreground">{s.origin === "researcher_notes" ? "researcher notes" : "verbatim transcript"}</span></td>
            <td className="px-4 py-3"><StatusBadge tone={s.submittedBy === "research_team" ? "strong" : "mixed"}>{s.submittedBy === "research_team" ? "Research team" : "Contributor"}</StatusBadge></td>
            <td className="px-4 py-3 tabular-nums">{s.evidence}{s.pendingEvidence > 0 && <span className="block text-xs text-mixed">{s.pendingEvidence} to review</span>}</td>
            <td className="px-4 py-3 text-xs">{s.job ? JOB_LABEL[s.job] : "—"}</td>
            <td className="px-4 py-3 text-xs text-muted-foreground">{redactionText(s.redaction)}</td>
            <td className="px-4 py-3 text-xs text-muted-foreground">{relativeTime(s.createdAt)}</td>
            <td className="px-4 py-3"><button className="text-xs font-medium underline-offset-2 hover:underline" onClick={() => setViewing(s.id)}>View text</button></td>
          </tr>))}</tbody>
      </table>
    </div>
    </div>
  );
}

function ReviewTab() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin", "review"], queryFn: () => adminApi.review("pending") });
  const act = useMutation({ mutationFn: (v: { id: number; action: "approve" | "reject" }) => adminApi.setStatus(v.id, v.action), onSuccess: () => qc.invalidateQueries({ queryKey: ["admin"] }) });
  if (q.isLoading) return <div className="mt-6"><LoadingBlock /></div>;
  if (q.isError) return <div className="mt-6"><ErrorState onRetry={() => q.refetch()} /></div>;
  if (!q.data?.total) return <div className="mt-6"><EmptyState title="Nothing waiting for review" body="Evidence from your own uploads is approved automatically. Notes sent in by other people appear here first." /></div>;
  return (
    <div className="mt-6">
      <p className="mb-3 text-sm text-muted-foreground">{q.data.total} piece{q.data.total === 1 ? "" : "s"} of evidence waiting. Nothing here is used in answers until you approve it. Showing the first {q.data.items.length}.</p>
      <ul className="space-y-3">
        {q.data.items.map((e) => (
          <li key={e.id} className="tint-2 tint-top rounded-2xl border bg-card p-5 shadow-sm">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="font-semibold text-foreground">{e.participantId}</span><span>{e.kind === "said" ? "said" : "did"}</span><span>· {e.theme}</span><span>· {e.sentiment}</span>
              {e.provenance === "researcher_note" && <StatusBadge tone="mixed">researcher's summary</StatusBadge>}
              {e.provenance === "screen_observation" && <StatusBadge tone="mixed">AI screen description</StatusBadge>}
              {e.flags && <StatusBadge tone="risk">{e.flags.replace(/_/g, " ")}</StatusBadge>}
            </div>
            <blockquote className="mt-2 border-l-2 pl-3 text-base">{e.quote}</blockquote>
            {e.translation && <p className="mt-1.5 pl-3 text-sm text-muted-foreground">English: {e.translation}</p>}
            <div className="mt-3 flex gap-2">
              <Button size="sm" className="rounded-full" disabled={act.isPending} onClick={() => act.mutate({ id: e.id, action: "approve" })}><Check className="mr-1 size-4" />Approve</Button>
              <Button size="sm" variant="outline" className="rounded-full" disabled={act.isPending} onClick={() => act.mutate({ id: e.id, action: "reject" })}><X className="mr-1 size-4" />Reject</Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function NoteTab() {
  const [text, setText] = useState("");
  const [kind, setKind] = useState<"cx_call" | "interview">("cx_call");
  const send = useMutation({ mutationFn: () => adminApi.contribute(text, kind), onSuccess: () => setText("") });
  return (
    <form className="tint-0 tint-top mt-6 max-w-2xl space-y-4 rounded-2xl border bg-card p-5 shadow-sm" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
      <p className="text-sm text-muted-foreground">Paste an observation, a CX call summary or feedback. It's redacted on arrival and waits in the review queue; it isn't used in answers until the research team approves it.</p>
      <select aria-label="Type" className={field} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}><option value="cx_call">CX call</option><option value="interview">Interview / research note</option></select>
      <textarea aria-label="Note" rows={7} value={text} onChange={(e) => setText(e.target.value)} className={cn(field, "h-auto py-2")} placeholder="What did the customer say or do?" />
      <div className="flex items-center gap-3">
        <Button type="submit" className="rounded-full" disabled={text.trim().length < 10 || send.isPending}>Send for review</Button>
        {send.isSuccess && <span className="text-sm text-strong">Received. It's waiting for review.</span>}
        {send.isError && <span className="text-sm text-risk">{(send.error as Error).message}</span>}
      </div>
    </form>
  );
}

function RequestsTrigger() {
  const q = useQuery({ queryKey: ["admin", "requests"], queryFn: adminApi.studyRequests, refetchInterval: 15000 });
  const fresh = (q.data ?? []).filter((r) => r.status === "new").length;
  return <TabsTrigger value="requests" className="rounded-full data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">Study requests{fresh > 0 && <span className="ml-1.5 rounded-full bg-foreground px-1.5 text-[10px] font-semibold text-background">{fresh}</span>}</TabsTrigger>;
}

const REQ_STATUS: { value: StudyRequestItem["status"]; label: string }[] = [{ value: "new", label: "New" }, { value: "accepted", label: "Accepted" }, { value: "in_progress", label: "In progress" }, { value: "done", label: "Done" }, { value: "declined", label: "Declined" }];

function RequestsTab() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin", "requests"], queryFn: adminApi.studyRequests });
  const save = useMutation({ mutationFn: (v: { id: string; status?: StudyRequestItem["status"]; teamNote?: string }) => adminApi.updateStudyRequest(v.id, { ...(v.status ? { status: v.status } : {}), ...(v.teamNote !== undefined ? { teamNote: v.teamNote } : {}) }), onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "requests"] }) });
  if (q.isLoading) return <div className="mt-6"><LoadingBlock /></div>;
  if (q.isError) return <div className="mt-6"><ErrorState onRetry={() => q.refetch()} /></div>;
  if (!q.data?.length) return <div className="mt-6"><EmptyState title="No study requests" body="When someone plans a test and asks the research team to run it, it shows up here with their role, team and note." /></div>;
  return (
    <ul className="mt-6 space-y-4">
      {q.data.map((r) => <RequestCard key={r.id} r={r} onSave={(v) => save.mutate({ id: r.id, ...v })} saving={save.isPending} />)}
    </ul>
  );
}

function RequestCard({ r, onSave, saving }: { r: StudyRequestItem; onSave: (v: { status?: StudyRequestItem["status"]; teamNote?: string }) => void; saving: boolean }) {
  const [reply, setReply] = useState(r.teamNote ?? "");
  const [open, setOpen] = useState(r.status === "new");
  const who = [r.requester.role, r.requester.team, r.requester.area].filter(Boolean).join(" · ") || "Unknown requester";
  return (
    <li className="tint-1 tint-top rounded-2xl border bg-card p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-display text-lg font-semibold">{r.title}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{who} · {r.plan.audience.map((a) => a.name).join(" + ") || "All users"} · requested {relativeTime(r.createdAt)}</p>
        </div>
        <select aria-label="Status" className="h-9 rounded-full border bg-background px-3 text-sm" value={r.status} onChange={(e) => onSave({ status: e.target.value as StudyRequestItem["status"] })} disabled={saving}>
          {REQ_STATUS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </div>
      {r.note && <p className="mt-3 rounded-xl bg-secondary p-3 text-sm"><span className="eyebrow mr-2">Their note</span>{r.note}</p>}
      <button className="mt-3 text-sm font-medium underline-offset-2 hover:underline" onClick={() => setOpen((o) => !o)}>{open ? "Hide plan" : "Show plan"}</button>
      {open && (
        <div className="mt-3 space-y-3 text-sm">
          <p><span className="eyebrow mr-2">Asked about</span>{r.plan.question}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {([["Objective", r.plan.studyPlan.objective], ["Audience & sample", r.plan.studyPlan.audience], ["Task", r.plan.studyPlan.task], ["Watch for", r.plan.studyPlan.watchFor]] as const).map(([k, v]) => <div key={k}><p className="eyebrow">{k}</p><p className="mt-1">{v}</p></div>)}
          </div>
          <div><p className="eyebrow">Questions</p><ol className="mt-1 list-decimal space-y-1 pl-5">{r.plan.studyPlan.questions.map((x) => <li key={x}>{x}</li>)}</ol></div>
          {r.plan.known.length > 0 && <div><p className="eyebrow">Already well understood</p><ul className="mt-1 list-disc space-y-1 pl-5">{r.plan.known.map((k) => <li key={k.title}><span className="font-medium">{k.title}</span>: {k.body}</li>)}</ul></div>}
          {r.plan.unknowns.length > 0 && <div><p className="eyebrow">Needs validation</p><ul className="mt-1 list-disc space-y-1 pl-5">{r.plan.unknowns.map((k) => <li key={k.title}><span className="font-medium">{k.title}</span>: {k.body}</li>)}</ul></div>}
        </div>
      )}
      <div className="mt-4 flex gap-2">
        <input aria-label="Reply to the requester" className={field} placeholder="Reply to the requester (shown on their plan)" value={reply} onChange={(e) => setReply(e.target.value)} />
        <Button size="sm" className="rounded-full" disabled={saving || reply === (r.teamNote ?? "")} onClick={() => onSave({ teamNote: reply })}>Send reply</Button>
      </div>
    </li>
  );
}

function TeamTab() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ["me"], queryFn: authMe });
  const q = useQuery({ queryKey: ["admin", "users"], queryFn: adminApi.users });
  const update = useMutation({ mutationFn: (v: { id: string; role?: "admin" | "user"; disabled?: boolean }) => adminApi.updateUser(v.id, { ...(v.role ? { role: v.role } : {}), ...(v.disabled !== undefined ? { disabled: v.disabled } : {}) }), onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "users"] }) });
  const reset = useMutation({ mutationFn: (id: string) => adminApi.resetPassword(id) });
  const [shown, setShown] = useState<{ email: string; pw: string } | null>(null);
  if (q.isLoading) return <div className="mt-6"><LoadingBlock /></div>;
  if (q.isError) return <div className="mt-6"><ErrorState onRetry={() => q.refetch()} /></div>;
  const users: TeamUser[] = q.data ?? [];
  return (
    <div className="mt-6">
      <p className="mb-3 text-sm text-muted-foreground">Everyone who has signed up. Admins can upload and approve research and answer study requests. There's no forgotten-password email: reset a password here and give the person the temporary one.</p>
      {shown && <div role="status" className="mb-4 rounded-xl border border-mixed/40 bg-mixed-soft/50 p-4 text-sm">Temporary password for <span className="font-medium">{shown.email}</span>: <code className="rounded bg-card px-2 py-0.5 font-mono">{shown.pw}</code>. It's shown once. They'll be asked to choose their own at next sign-in. <button className="ml-2 underline" onClick={() => setShown(null)}>Dismiss</button></div>}
      {(update.isError || reset.isError) && <p className="mb-3 text-sm text-risk">{((update.error ?? reset.error) as Error).message}</p>}
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-left text-sm">
          <thead className="border-b bg-muted/40"><tr>{["Person", "Role", "Last sign-in", ""].map((h) => <th key={h} className="eyebrow px-4 py-3">{h}</th>)}</tr></thead>
          <tbody>{users.map((u) => {
            const self = me.data?.user?.id === u.id;
            return (
              <tr key={u.id} className={cn("border-b last:border-0", u.disabled && "opacity-60")}>
                <td className="px-4 py-3"><span className="font-medium">{u.name ?? u.email}</span>{self && <span className="ml-2 text-xs text-muted-foreground">(you)</span>}<span className="block text-xs text-muted-foreground">{u.email}{u.disabled ? " · disabled" : ""}</span></td>
                <td className="px-4 py-3"><StatusBadge tone={u.role === "admin" ? "strong" : "neutral"}>{u.role === "admin" ? "Admin" : "User"}</StatusBadge></td>
                <td className="px-4 py-3 text-xs text-muted-foreground">{u.lastLoginAt ? relativeTime(u.lastLoginAt) : "never"}</td>
                <td className="px-4 py-3"><div className="flex flex-wrap justify-end gap-2">
                  <Button size="sm" variant="outline" className="rounded-full" disabled={update.isPending} onClick={() => update.mutate({ id: u.id, role: u.role === "admin" ? "user" : "admin" })}>{u.role === "admin" ? "Make user" : "Make admin"}</Button>
                  <Button size="sm" variant="outline" className="rounded-full" disabled={reset.isPending} onClick={async () => { const r = await reset.mutateAsync(u.id); setShown({ email: u.email, pw: r.temporaryPassword }); }}>Reset password</Button>
                  {!self && <Button size="sm" variant="outline" className="rounded-full" disabled={update.isPending} onClick={() => update.mutate({ id: u.id, disabled: !u.disabled })}>{u.disabled ? "Enable" : "Disable"}</Button>}
                </div></td>
              </tr>);
          })}</tbody>
        </table>
      </div>
    </div>
  );
}

const mmss = (s: number | null) => (s === null ? "" : `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`);
const SPEAKER: Record<string, string> = { interviewer: "Interviewer", participant: "Participant", screen: "On screen", note: "Note", other: "Other" };

/** Read what was stored for a source (already redacted), so machine output can be checked. */
function SourceTextDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ["admin", "source-text", id], queryFn: () => adminApi.sourceText(id!), enabled: !!id });
  return (
    <Dialog open={!!id} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
        <DialogHeader><DialogTitle>{q.data?.title ?? "Stored text"}</DialogTitle></DialogHeader>
        {q.isLoading && <LoadingBlock />}
        {q.isError && <ErrorState onRetry={() => q.refetch()} />}
        {q.data && (
          <div>
            <p className="mb-3 text-xs text-muted-foreground">Names, numbers and cities are already removed. {q.data.quality?.includes("gemini") ? "This was written by a machine from a recording: check it against what you know." : ""}</p>
            <ol className="space-y-2 text-sm">
              {q.data.utterances.map((u) => (
                <li key={u.seq} className={cn("flex gap-3 rounded-lg px-3 py-2", u.speaker === "screen" ? "bg-mixed-soft/50" : "bg-muted/40")}>
                  <span className="w-14 shrink-0 text-xs tabular-nums text-muted-foreground">{mmss(u.startSec)}</span>
                  <span className="w-20 shrink-0 text-xs font-semibold">{SPEAKER[u.speaker] ?? u.speaker}</span>
                  <span className="min-w-0">{u.text}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
