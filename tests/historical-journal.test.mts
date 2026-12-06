import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decodeJournal, exportJournalMarkdown, makeJournalEntry, visibleJournalEntries } from "../lib/historical-journal.ts";

const first = "2019-12-05T03:00:00.000Z";
const later = "2019-12-11T19:00:00.000Z";
const draft = { fact: "  Earlier observed fact  ", evidence: "Source dated December 5", competing: "Alternative remains a hypothesis", missing: "Consensus not recorded", uncertainty: "Intraday release time unknown" };

describe("historical session journal", () => {
  it("keeps earlier notes and withholds later notes after replay reset", () => {
    const early = makeJournalEntry("early", first, draft);
    const future = makeJournalEntry("later", later, { ...draft, fact: "Later observed fact" });
    const stored = decodeJournal(JSON.stringify([early, future]));
    assert.equal(early.fact, "Earlier observed fact");
    assert.deepEqual(visibleJournalEntries(stored, first).map((entry) => entry.id), ["early"]);
    assert.deepEqual(visibleJournalEntries(stored, later).map((entry) => entry.id), ["early", "later"]);
    assert.deepEqual(visibleJournalEntries(stored, null), []);
    const markdown = exportJournalMarkdown(stored, first);
    assert.match(markdown, /status: draft/);
    assert.match(markdown, /Earlier observed fact/);
    assert.match(markdown, /Supporting evidence \/ source/);
    assert.doesNotMatch(markdown, /Later observed fact|2019-12-11/);
  });

  it("rejects invalid timestamps and damaged session data", () => {
    assert.throws(() => makeJournalEntry("bad", "2019-12-05", draft), /UTC step/);
    assert.throws(() => makeJournalEntry("empty", first, { fact: "", evidence: "", competing: "", missing: "", uncertainty: "" }), /Add a note/);
    assert.throws(() => decodeJournal("not-json"));
    assert.throws(() => decodeJournal(JSON.stringify([{ id: "bad", asOf: "tomorrow", ...draft }])));
    assert.deepEqual(decodeJournal(null), []);
  });
});
