import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Lightbulb, MessagesSquare, Search, Compass, Paperclip, Send, ShieldCheck, Loader2, Check, Mic, Square, FileText, X } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { api } from "@/api";
import { useAudiences, useParticipantCount, useProfile, useSaveProfile } from "@/api/hooks";
import { ROLE_OPTIONS, ROLE_STARTERS, roleLabel } from "@/lib/roleLens";
import type { Role } from "@/types/research";
import { AudienceChips, Eyebrow, PageHeader } from "@/components/research/primitives";
import { AudiencePickerDialog, type AudienceMode } from "@/components/research/AudiencePickerDialog";
import { PersonaChips } from "@/components/research/PersonaChips";
import type { Attachment, AudienceRef } from "@/types/research";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useDictation } from "@/hooks/use-dictation";

export const Route = createFileRoute("/")({
  validateSearch: (s: Record<string, unknown>): { audience?: string } => typeof s['audience'] === "string" ? { audience: s['audience'] } : {},
  head: () => ({ meta: [{ property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" }, { title: "Ask — Research Hub" }, { name: "description", content: "Ask what your team's research suggests, with evidence and confidence." }, { property: "og:title", content: "Ask — Research Hub" }, { property: "og:description", content: "Evidence-only answers from your team's research." }] }),
  component: AskPage,
});

// Text-bearing files are sent with their contents (the server reads them, e.g. to review a research script);
// anything else, or anything over 10 MB, goes as a name only.
const READABLE = /\.(txt|md|docx|pdf)$/i;
async function readAttachment(f: File): Promise<Attachment> {
  if (!READABLE.test(f.name) || f.size > 10 * 1024 * 1024) return { name: f.name, kind: "local" };
  const data = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
  return { name: f.name, kind: "local", mimeType: f.type || "application/octet-stream", data };
}

const STEPS = ["Finding relevant evidence", "Checking agreement", "Checking contradictions", "Assessing evidence strength"];
// A browser can only listen for one language at a time. The Hindi setting understands Hindi, English and the mix of both people speak naturally.
const VOICE_LANGUAGE = "hi-IN";

function AskPage() {
  const { audience: pre } = Route.useSearch();
  const navigate = useNavigate();
  const audiences = useAudiences();
  const profile = useProfile();
  const saveProfile = useSaveProfile();
  const [roleOverride, setRoleOverride] = useState<Role | null>(null);
  const role = roleOverride ?? profile.data?.role ?? "designer";
  const switchRole = (r: Role) => {
    setRoleOverride(r);
    if (profile.data) saveProfile.mutate({ ...profile.data, role: r });
  };
  const [audience, setAudience] = useState<AudienceRef[]>([]);
  const [auto, setAuto] = useState(true); // until the person picks an audience, we choose it from the question
  const initialized = useRef(false);
  useEffect(() => {
    if (initialized.current || !audiences.data) return;
    const chosen = audiences.data.find((a) => a.ref.id === pre);
    if (pre && !chosen) return; // a just-saved audience may not be in the list yet: wait for the next load
    if (chosen) { setAudience([chosen.ref]); setAuto(false); }
    initialized.current = true;
  }, [audiences.data, pre]);
  const [mode, setMode] = useState<AudienceMode>("combine");
  const [picker, setPicker] = useState(false);
  const [q, setQ] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [transcript, setTranscript] = useState("");
  const [showTranscript, setShowTranscript] = useState(false);
  const dictation = useDictation((text) => setQ((current) => `${current}${current ? " " : ""}${text}`));
  const [step, setStep] = useState(-1);
  const fileRef = useRef<HTMLInputElement>(null);
  const count = useParticipantCount(audience);
  const ask = useMutation({
    mutationFn: async () => {
      const attachments: Attachment[] = await Promise.all(files.map((f) => readAttachment(f)));
      if (transcript.trim()) attachments.push({ name: "Pasted CX transcript", kind: "transcript", text: transcript.trim() });
      return api.ask({ question: q.trim(), audience, mode, attachments, ...(auto && audience.length === 0 ? { autoAudience: true } : {}) });
    },
  });

  useEffect(() => {
    if (step < 0) return;
    if (step < STEPS.length) { const t = setTimeout(() => setStep((s) => s + 1), 450); return () => clearTimeout(t); }
    if (ask.data) navigate({ to: "/ask/$id", params: { id: ask.data.id } });
    return;
  }, [step, ask.data, navigate]);

  const submit = () => { if (!q.trim()) return; dictation.stop(); setStep(0); ask.mutate(); };

  if (step >= 0) {
    return (
      <div className="mx-auto max-w-md py-24">
        <Eyebrow className="text-brand">Working inside your research</Eyebrow>
        <p className="mt-3 font-display text-2xl font-semibold">“{q}”</p>
        <ul className="mt-8 space-y-3">
          {STEPS.map((s, i) => (
            <li key={s} className={cn("flex items-center gap-3", i > step && "text-muted-foreground/60")}>
              {i < step ? <Check className="size-4 text-strong" /> : i === step ? <Loader2 className="size-4 animate-spin" /> : <span className="size-4" />}{s}
            </li>
          ))}
        </ul>
        {ask.isError && <Button className="mt-6 rounded-full" onClick={() => { setStep(0); ask.mutate(); }}>Try again</Button>}
      </div>
    );
  }

  return (
    <div>
      <PageHeader eyebrow="Evidence-only assistant" title="What do you want to understand?" sub="Ask about behaviour, assess an idea, or improve your research. Answers stay inside the evidence your team already has." />
      <div className="ask-composer rounded-2xl border bg-card p-3 focus-within:border-brand/40">
        <label htmlFor="ask" className="sr-only">Your question</label>
        <textarea id="ask" rows={3} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (q.trim() && (auto || audience.length > 0) && !ask.isPending) submit(); } }} placeholder="Ask about your users, or share an idea…" className="w-full resize-none bg-transparent p-3 text-lg outline-none placeholder:text-muted-foreground" />
        {dictation.listening && <p role="status" className="px-3 pb-3 text-sm text-brand">Listening… {dictation.interim}</p>}
        {dictation.error && <p role="alert" className="px-3 pb-3 text-xs text-risk">{dictation.error}</p>}
        {showTranscript && <section className="mx-3 mb-3 rounded-lg border bg-muted/40 p-3"><div className="mb-2 flex items-center justify-between"><label htmlFor="cx-transcript" className="text-xs font-semibold">CX transcript · your material</label><Button variant="ghost" size="icon" aria-label="Remove pasted transcript" onClick={() => { setShowTranscript(false); setTranscript(""); }}><X /></Button></div><textarea id="cx-transcript" rows={4} value={transcript} onChange={(e) => setTranscript(e.target.value)} placeholder="Paste caller notes or a transcript in English, Hindi or Hinglish…" className="w-full resize-y bg-transparent text-sm outline-none" /><p className="mt-2 text-xs text-muted-foreground">Not added to repository evidence. The mock answer does not analyse this transcript.</p></section>}
        {files.length > 0 && <div className="flex flex-wrap gap-2 px-3 pb-2">{files.map((f) => <span key={f.name} className="rounded-full bg-secondary px-3 py-1 text-xs">Your material · {f.name}</span>)}</div>}
        <section aria-label="Audience" className="space-y-2 border-t px-1 py-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Eyebrow>Audience</Eyebrow>
            {auto && audience.length === 0 && <span className="flex items-center gap-2 text-xs text-muted-foreground"><span className="shrink-0 whitespace-nowrap rounded-full bg-brand-soft px-2.5 py-0.5 font-semibold text-brand">Auto</span>Chosen from your question</span>}
            <AudienceChips audience={audience} onRemove={(id) => setAudience((a) => { const n = a.filter((x) => x.id !== id); if (!n.length) setAuto(true); return n; })} onAdd={() => setPicker(true)} />
            <span className="ml-auto text-xs tabular-nums text-muted-foreground">{count.data ?? "–"} represented participants{mode === "compare" && audience.length > 1 ? " · comparing" : ""}</span>
          </div>
          <PersonaChips selected={audience.map((a) => a.id)} onSelect={(p) => { setAuto(false); setAudience((a) => a.some((x) => x.id === p.id) ? a.filter((x) => x.id !== p.id) : [...a, p]); }} />
        </section>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
          <div className="flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="icon" title="Add material" aria-label="Add material" onClick={() => fileRef.current?.click()} className="rounded-full text-muted-foreground"><Paperclip /></Button>
          <Button variant="ghost" size="icon" title="Paste CX transcript" aria-label="Paste CX transcript" aria-pressed={showTranscript} onClick={() => setShowTranscript((s) => !s)} className={cn("rounded-full text-muted-foreground", showTranscript && "bg-brand-soft text-brand")}><FileText /></Button>
          <Button variant="ghost" size="icon" title={dictation.supported ? "Dictate question" : "Voice input unavailable in this browser"} aria-label={dictation.listening ? "Stop dictation" : "Dictate question"} aria-pressed={dictation.listening} onClick={() => dictation.listening ? dictation.stop() : dictation.start(VOICE_LANGUAGE)} className={cn("rounded-full text-muted-foreground", dictation.listening && "bg-risk-soft text-risk")}>{dictation.listening ? <Square /> : <Mic />}</Button>
          </div>
          <input ref={fileRef} type="file" multiple hidden onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
          <Button className="rounded-full px-5" disabled={!q.trim() || (!auto && audience.length === 0)} onClick={submit}><Send className="size-4" />Ask research</Button>
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Enter to send, Shift+Enter for a new line. Voice input requires microphone permission and may use your browser’s speech service.</p>
      <p className="mt-1 flex items-start gap-2 text-xs text-muted-foreground"><ShieldCheck className="mt-0.5 size-3.5 shrink-0" />Attachments are your material, not repository evidence. Local files must be reattached after a reload.</p>
      <div className="mt-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <Eyebrow>Starter prompts for {roleLabel(role)}</Eyebrow>
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Switch role to preview prompts">
            {ROLE_OPTIONS.map((r) => (
              <button key={r.id} role="radio" aria-checked={role === r.id} onClick={() => switchRole(r.id)} className={cn("rounded-full border px-2.5 py-1 text-[11px] font-medium transition", role === r.id ? "border-brand bg-brand-soft text-brand" : "text-muted-foreground hover:text-foreground")}>
                {r.label}
              </button>
            ))}
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
        {ROLE_STARTERS[role].map(([k, t], i) => { const Icon = [Lightbulb, Search, MessagesSquare, Compass][i % 4]!; return (
          <Button variant="outline" key={t} onClick={() => setQ(t)} className="research-card group flex h-auto items-center justify-between gap-4 whitespace-normal rounded-2xl border bg-card p-5 text-left font-normal">
            <span className={`tint-${i % 4} tint-soft grid size-11 shrink-0 place-items-center rounded-2xl`} aria-hidden><Icon className="size-5" /></span>
            <span className="flex-1"><span className="eyebrow text-brand">{k}</span><span className="mt-1.5 block">{t}</span></span>
            <ArrowRight className="size-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5" />
          </Button>
        ); })}
        </div>
      </div>
      <AudiencePickerDialog open={picker} onOpenChange={setPicker} value={audience} mode={mode} onApply={(v, m) => { setAudience(v); setAuto(v.length === 0); setMode(m); }} />
    </div>
  );
}
