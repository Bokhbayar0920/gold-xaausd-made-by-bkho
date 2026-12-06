/** Local, user-authored notes for the educational replay. No market data or trading decisions live here. */
export const HISTORICAL_JOURNAL_KEY = "gold-desk-historical-journal-v1";

export interface JournalDraft {
  fact: string;
  evidence: string;
  competing: string;
  missing: string;
  uncertainty: string;
}

export interface JournalEntry extends JournalDraft {
  id: string;
  asOf: string;
}

const FIELDS: (keyof JournalDraft)[] = ["fact", "evidence", "competing", "missing", "uncertainty"];
const MAX_FIELD_LENGTH = 2000;

function validUtc(value: string): boolean {
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) && new Date(epoch).toISOString() === value;
}

export function makeJournalEntry(id: string, asOf: string, draft: JournalDraft): JournalEntry {
  if (!id || !validUtc(asOf)) throw new Error("A verified historical UTC step is required");
  const clean = Object.fromEntries(FIELDS.map((field) => [field, draft[field].trim()])) as unknown as JournalDraft;
  if (!FIELDS.some((field) => clean[field]) || FIELDS.some((field) => clean[field].length > MAX_FIELD_LENGTH)) {
    throw new Error("Add a note of up to 2,000 characters per field");
  }
  return { id, asOf, ...clean };
}

export function decodeJournal(raw: string | null): JournalEntry[] {
  if (raw === null) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.length > 500) throw new Error("Invalid session journal");
  const ids = new Set<string>();
  return parsed.map((entry: unknown) => {
    if (!entry || typeof entry !== "object") throw new Error("Invalid session journal");
    const row = entry as Record<string, unknown>;
    if (typeof row.id !== "string" || !row.id || ids.has(row.id) || typeof row.asOf !== "string" || !validUtc(row.asOf)
      || FIELDS.some((field) => typeof row[field] !== "string" || (row[field] as string).length > MAX_FIELD_LENGTH)) throw new Error("Invalid session journal");
    ids.add(row.id);
    return { id: row.id, asOf: row.asOf, ...Object.fromEntries(FIELDS.map((field) => [field, row[field]])) } as JournalEntry;
  });
}

/** Later user notes stay in storage but cannot be read or exported from an earlier replay step. */
export function visibleJournalEntries(entries: JournalEntry[], clock: string | null): JournalEntry[] {
  if (clock === null || !validUtc(clock)) return [];
  return entries.filter((entry) => validUtc(entry.asOf) && entry.asOf <= clock).sort((a, b) => a.asOf.localeCompare(b.asOf));
}

const body = (text: string) => text ? text.replace(/\r\n?/g, "\n").split("\n").map((line, i) => i ? `  ${line}` : line).join("\n") : "Pending.";

/** A vault-compatible draft with explicit evidence state and no claim of independent verification. */
export function exportJournalMarkdown(entries: JournalEntry[], clock: string): string {
  if (!validUtc(clock)) throw new Error("A verified historical UTC step is required");
  const visible = visibleJournalEntries(entries, clock);
  const lines = [
    "---", "type: historical-research-journal", "status: draft", "tags: [xauusd, historical-replay, educational]", "---", "# XAUUSD Historical Research Journal", "",
    `**Replay through:** ${clock.replace("T", " ").replace(".000Z", " UTC")}`,
    "**Source context:** Gold Web App Phase 08.10 unified December 2019 case study; check original release links in the replay.",
    "**Evidence state:** User-authored notes, unverified until their sources and dates are checked.", "",
  ];
  for (const entry of visible) {
    lines.push(`## ${entry.asOf.replace("T", " ").replace(".000Z", " UTC")}`, "",
      `- **Observed fact (user note):** ${body(entry.fact)}`,
      `- **Supporting evidence / source (user note):** ${body(entry.evidence)}`,
      `- **Competing explanations (hypotheses):** ${body(entry.competing)}`,
      `- **Missing information:** ${body(entry.missing)}`,
      `- **Uncertainty:** ${body(entry.uncertainty)}`, "");
  }
  lines.push("**Related vault notes:** [[Historical Simulation Integrity]] · [[Limits of Historical Evidence]]", "", "*Educational research; not trading advice.*", "");
  return lines.join("\n");
}
