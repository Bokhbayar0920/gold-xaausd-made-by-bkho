"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Panel } from "@/components/ui/Panel";
import {
  HISTORICAL_JOURNAL_KEY,
  decodeJournal,
  exportJournalMarkdown,
  makeJournalEntry,
  visibleJournalEntries,
  type JournalDraft,
  type JournalEntry,
} from "@/lib/historical-journal";

const emptyDraft: JournalDraft = { fact: "", evidence: "", competing: "", missing: "", uncertainty: "" };
const fields: { key: keyof JournalDraft; label: string; hint: string }[] = [
  { key: "fact", label: "Observed fact", hint: "What was visible at this historical step?" },
  { key: "evidence", label: "Supporting evidence or source", hint: "Name the displayed source, date, or other evidence." },
  { key: "competing", label: "Competing explanations", hint: "Separate possible interpretations from observed facts." },
  { key: "missing", label: "Missing information", hint: "What information was unavailable or unverified?" },
  { key: "uncertainty", label: "Uncertainty", hint: "Record timing, vintage, or instrument limitations." },
];
const displayUtc = (iso: string) => iso.replace("T", " ").replace(".000Z", " UTC");

export function HistoricalJournal({ clock, playing }: { clock: string | null; playing: boolean }) {
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [draft, setDraft] = useState<JournalDraft>(emptyDraft);
  const [draftClock, setDraftClock] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<{ clock: string; message: string } | null>(null);

  useEffect(() => {
    try { setEntries(decodeJournal(window.sessionStorage.getItem(HISTORICAL_JOURNAL_KEY))); }
    catch { setError("Session journal could not be read. Existing notes were left untouched."); }
    setLoaded(true);
  }, []);

  const visible = visibleJournalEntries(entries, clock);
  const activeDraft = draftClock === clock ? draft : emptyDraft;
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!clock || playing || error || !loaded) return;
    try {
      if (entries.length >= 500) throw new Error("Export this journal before adding more than 500 entries.");
      const entry = makeJournalEntry(crypto.randomUUID(), clock, activeDraft);
      const next = [...entries, entry];
      window.sessionStorage.setItem(HISTORICAL_JOURNAL_KEY, JSON.stringify(next));
      setEntries(next);
      setDraft(emptyDraft);
      setDraftClock(clock);
      setNotice({ clock, message: `Saved at ${displayUtc(clock)}.` });
    } catch (cause) { setNotice({ clock, message: cause instanceof Error ? cause.message : "Could not save the entry in this session." }); }
  };

  const download = () => {
    if (!clock || visible.length === 0) return;
    const blob = new Blob([exportJournalMarkdown(entries, clock)], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `xauusd-historical-journal-through-${clock.slice(0, 16).replace("T", "-").replace(":", "")}.md`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <Panel id="historical-journal-heading" title="Historical research journal" className="mt-3">
      <p className="text-xs text-fg-3">Write your own notes for the current UTC close. Notes stay in this browser tab session; export Markdown before closing it. Later notes stay hidden when you reset to an earlier step.</p>
      {error ? <p role="alert" className="mt-3 text-sm text-risk">{error}</p> : null}
      <p className="mt-3 text-xs text-fg-2">Entry timestamp: <span className="num text-fg">{clock ? displayUtc(clock) : "Wait for a verified replay step"}</span>{playing ? " · Pause to save a note." : ""}</p>
      <form onSubmit={save} className="mt-4">
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map(({ key, label, hint }) => <label key={key} className="block text-xs text-fg-2">
            <span className="font-semibold text-fg">{label}</span>
            <textarea value={activeDraft[key]} onChange={(event) => { setDraft((current) => ({ ...(draftClock === clock ? current : emptyDraft), [key]: event.target.value })); setDraftClock(clock); }} disabled={!loaded || !!error || !clock} maxLength={2000} rows={3} placeholder={hint} className="mt-1 block w-full resize-y rounded border border-line-strong bg-raised px-3 py-2 text-sm text-fg placeholder:text-fg-3 disabled:opacity-40" />
          </label>)}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="submit" disabled={!loaded || !!error || !clock || playing} className="rounded border border-line-strong bg-raised px-3 py-2 text-sm text-fg disabled:opacity-40">Save note at this step</button>
          <button type="button" onClick={download} disabled={!clock || visible.length === 0} className="rounded border border-line-strong bg-raised px-3 py-2 text-sm text-fg disabled:opacity-40">Export visible notes as Markdown</button>
          {notice?.clock === clock ? <p role="status" className="text-xs text-fg-2">{notice.message}</p> : null}
        </div>
      </form>
      <section aria-labelledby="journal-saved-heading" className="mt-6 border-t border-line pt-4">
        <h3 id="journal-saved-heading" className="text-sm font-semibold text-fg">Notes available by this step</h3>
        {visible.length === 0 ? <p className="mt-2 text-xs text-fg-3">No notes recorded by this historical UTC close.</p> : <ol className="mt-3 space-y-3">
          {visible.map((entry) => <li key={entry.id} className="border border-line bg-raised p-4 text-xs text-fg-2">
            <time dateTime={entry.asOf} className="num font-semibold text-fg">{displayUtc(entry.asOf)}</time>
            <dl className="mt-2 space-y-1">{fields.map(({ key, label }) => entry[key] ? <div key={key} className="whitespace-pre-wrap"><dt className="inline font-semibold text-fg">{label}: </dt><dd className="inline">{entry[key]}</dd></div> : null)}</dl>
          </li>)}
        </ol>}
      </section>
    </Panel>
  );
}
