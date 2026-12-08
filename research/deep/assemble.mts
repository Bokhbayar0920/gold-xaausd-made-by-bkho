// Deep Research Engine, layer L4 (P4): the evidence assembler. One as-of instant in, one DESCRIPTIVE snapshot out: every module of P2 and
// P3 plus the Quantitative module, with status, registry source ids, conflicts and missing items. Nothing here is a lean, score, signal or
// forward return. Sources that are not "admitted" in the committed registry are never read around: their section is missing or withheld.
// Not a wrapper over market-context (docs/research/deep-research-engine-architecture.md section 14 gives the reason).
import { indexAsOf, type Prepared } from "./context.mts";
import { detectConflicts, type Conflict } from "./conflicts.mts";
import type { Datum } from "./evidence.mts";
import { fundamentalAt, type FundamentalFacts } from "./fundamental.mts";
import { intermarketAt, type IntermarketFacts } from "./intermarket.mts";
import { microAt, type MicroFacts } from "./microstructure.mts";
import { KNOWLEDGE_CONFLICTS } from "./prior-evidence.mts";
import { quantitativeAt, type QuantFacts } from "./quantitative.mts";
import { regimeAt, type RegimeFacts } from "./regime.mts";
import { sentimentAt, type SentimentFacts } from "./sentiment.mts";
import { technicalAt, type TechnicalFacts } from "./technical.mts";
import { iso, type ModuleResult, type ModuleStatus } from "./types.mts";
import { volumeAt, type VolumeFacts } from "./volume.mts";

export const FILE_TFS = ["M15", "M30", "H1", "H4", "D1", "W1"] as const;
export type FileTf = (typeof FILE_TFS)[number];
/** Timeframes on which XAUUSD is paired with XAGUSD (the admitted silver series). */
export const PAIR_TFS = ["H1", "H4", "D1"] as const;
export const ALFRED_IDS = ["dfii10-alfred", "dtwexbgs-alfred", "cpiaucsl-alfred", "payems-alfred"] as const;
export const CFTC_ID = "cftc-cmx-gold-verified-2019-12";

export interface DeepInputs {
  cutEpoch: number;
  cutUtc: string;
  xau: Partial<Record<FileTf, Prepared>>;
  xag: Partial<Record<FileTf, Prepared>>;
  cftc: Datum[];
  alfred: Datum[];
  /** FRED_TERMS_CLEARED from registry.mts. */
  termsCleared: boolean;
  /** Registry id -> status, from the committed deep-source-registry.json. */
  registry: Record<string, string>;
}

export interface SourceRef {
  id: string;
  registryStatus: string;
}

export interface Section<F> {
  status: ModuleStatus;
  facts: F | null;
  missing: string[];
  caveats: string[];
  sources: SourceRef[];
}

export interface MissingItem {
  module: string;
  text: string;
  scopes: string[];
}

export interface Snapshot {
  descriptiveOnly: true;
  asOfUtc: string;
  cutUtc: string;
  integrity: {
    asOfAtOrBeforeCut: boolean;
    /** The latest bar used on each timeframe had closed by the as-of time. */
    everyBarClosedByAsOf: boolean;
    latestBarCloseUtc: string | null;
    sentimentAvailableByAsOf: boolean;
    reserveRead: false;
    revisedVintagesUsed: false;
  };
  technical: Record<string, Section<TechnicalFacts>>;
  regime: Record<string, Section<RegimeFacts>>;
  volume: Record<string, Section<VolumeFacts>>;
  microstructure: Record<string, Section<MicroFacts>>;
  intermarket: Record<string, Section<IntermarketFacts>>;
  fundamental: Section<FundamentalFacts>;
  sentiment: Section<SentimentFacts>;
  quantitative: Section<QuantFacts>;
  conflicts: Conflict[];
  missing: MissingItem[];
  /** Ids of the knowledge-conflict register entries (in the report) that bear on the sections present. */
  knowledgeConflictIds: string[];
}

const ref = (inp: DeepInputs, id: string): SourceRef => ({ id, registryStatus: inp.registry[id] ?? "absent" });
const wrap = <F,>(r: ModuleResult<F>, sources: SourceRef[], extraCaveat?: string): Section<F> => ({ status: r.status, facts: r.facts, missing: r.missing, caveats: extraCaveat ? [...r.caveats, extraCaveat] : r.caveats, sources });
const absent = <F,>(reason: string, sources: SourceRef[], status: ModuleStatus = "missing"): Section<F> => ({ status, facts: null, missing: [reason], caveats: [], sources });

/** Prepared series of an admitted, loaded source; otherwise the reason it cannot be used. */
function usable(inp: DeepInputs, p: Prepared | undefined, id: string): { p: Prepared } | { why: string } {
  const st = inp.registry[id] ?? "absent";
  if (st !== "admitted") return { why: `source ${id} is not admitted (registry status: ${st})` };
  if (!p) return { why: `source ${id} is admitted but not loaded on this machine` };
  return { p };
}

export function assembleAt(inp: DeepInputs, asOfEpoch: number): Snapshot {
  if (!Number.isFinite(asOfEpoch)) throw new Error("assembleAt: as-of must be a finite epoch");
  if (asOfEpoch > inp.cutEpoch) throw new Error(`assembleAt: as-of ${iso(asOfEpoch)} is after the cut ${inp.cutUtc}; the reserve is not read`);

  const technical: Record<string, Section<TechnicalFacts>> = {};
  const regime: Record<string, Section<RegimeFacts>> = {};
  const volume: Record<string, Section<VolumeFacts>> = {};
  const microstructure: Record<string, Section<MicroFacts>> = {};
  const intermarket: Record<string, Section<IntermarketFacts>> = {};
  const tfLabels: string[] = [];
  const closeEpochs: number[] = [];
  const xauUsed: Record<string, Prepared> = {};

  for (const f of FILE_TFS) {
    const id = `xauusd-${f.toLowerCase()}`;
    const src = [ref(inp, id)];
    const u = usable(inp, inp.xau[f], id);
    if ("why" in u) {
      technical[f] = absent(u.why, src);
      regime[f] = absent(u.why, src);
      volume[f] = absent(u.why, src);
      microstructure[f] = absent(u.why, src);
      continue;
    }
    const p = u.p;
    tfLabels.push(f);
    const i = indexAsOf(p.s, asOfEpoch);
    if (i < 0) {
      // no start date here: it would name a date after the as-of time
      const why = `no closed ${p.s.tf} bar at the as-of time`;
      technical[f] = absent(why, src);
      regime[f] = absent(why, src);
      volume[f] = absent(why, src);
      microstructure[f] = absent(why, src);
      continue;
    }
    xauUsed[f] = p;
    closeEpochs.push(p.s.candles[i].time + p.periodSec);
    technical[f] = wrap(technicalAt(p, i), src);
    regime[f] = wrap(regimeAt(p, i), src);
    volume[f] = wrap(volumeAt(p, i), src);
    microstructure[f] = wrap(microAt(p, i), src);
  }

  const pairs: Array<{ base: Prepared; other: Prepared }> = [];
  const pairIds: string[] = [];
  for (const f of PAIR_TFS) {
    const ids = [`xauusd-${f.toLowerCase()}`, `xagusd-${f.toLowerCase()}`];
    const src = ids.map((id) => ref(inp, id));
    const a = usable(inp, inp.xau[f], ids[0]);
    const b = usable(inp, inp.xag[f], ids[1]);
    if ("why" in a) intermarket[f] = absent(a.why, src);
    else if ("why" in b) intermarket[f] = absent(b.why, src);
    else {
      intermarket[f] = wrap(intermarketAt(a.p, b.p, asOfEpoch), src);
      pairs.push({ base: a.p, other: b.p });
      pairIds.push(ids[1]);
    }
  }

  // A dated record is shown to a module only if it was observed AND public by the as-of time. Even a refusal count ("8 not yet public") would
  // reveal that later records exist, which is information from after the as-of time; tests/deep-p4.test.mts C1 found this in the P3 counts.
  // Records with no availability time stay visible (they are refused and counted as unknown, which does not depend on later data).
  const seen = (ds: Datum[]) => ds.filter((d) => d.observedAt <= asOfEpoch && (d.availability.at === null || d.availability.at <= asOfEpoch));
  const hiddenNote = "records not yet public at the as-of time are not shown to the module at all (even their count would be information from after the as-of time)";
  const alfredSrc = ALFRED_IDS.map((id) => ref(inp, id));
  const cleared = inp.termsCleared && alfredSrc.every((s) => s.registryStatus === "admitted");
  const fundamental = wrap(fundamentalAt(seen(inp.alfred), asOfEpoch, inp.cutEpoch, cleared), alfredSrc);
  fundamental.caveats = [...fundamental.caveats, hiddenNote];

  const cftcSrc = [ref(inp, CFTC_ID)];
  const sentiment: Section<SentimentFacts> = cftcSrc[0].registryStatus === "admitted" ? wrap(sentimentAt(seen(inp.cftc), asOfEpoch, inp.cutEpoch), cftcSrc, hiddenNote) : absent(`source ${CFTC_ID} is not admitted (registry status: ${cftcSrc[0].registryStatus})`, cftcSrc);

  const quantSrc = [...Object.keys(xauUsed).map((f) => ref(inp, `xauusd-${f.toLowerCase()}`)), ...pairIds.map((id) => ref(inp, id))];
  const quantitative = wrap(quantitativeAt(xauUsed, pairs, asOfEpoch), quantSrc);

  const conflicts = detectConflicts({
    tfs: tfLabels,
    technical: Object.fromEntries(tfLabels.map((f) => [f, technical[f].facts])),
    regime: Object.fromEntries(tfLabels.map((f) => [f, regime[f].facts])),
    intermarket: Object.fromEntries(PAIR_TFS.map((f) => [f, intermarket[f].facts])),
  });

  // consolidated missing list: one line per (module, text), with the scopes it applies to
  const acc = new Map<string, MissingItem>();
  const add = (module: string, scope: string, texts: string[]) => {
    for (const text of texts) {
      const k = `${module}\u0000${text}`;
      const e = acc.get(k) ?? { module, text, scopes: [] };
      if (!e.scopes.includes(scope)) e.scopes.push(scope);
      acc.set(k, e);
    }
  };
  for (const [m, rec] of [["technical", technical], ["regime", regime], ["volume", volume], ["microstructure", microstructure], ["intermarket", intermarket]] as const) {
    for (const [scope, s] of Object.entries(rec)) add(m, scope, s.missing);
  }
  add("fundamental", "all", fundamental.missing);
  add("sentiment", "all", sentiment.missing);
  add("quantitative", "all", quantitative.missing);

  const present = new Set<string>();
  for (const [m, rec] of [["technical", technical], ["regime", regime], ["volume", volume], ["microstructure", microstructure], ["intermarket", intermarket]] as const) {
    if (Object.values(rec).some((s) => s.status !== "missing")) present.add(m);
  }
  if (fundamental.status !== "missing") present.add("fundamental");
  if (sentiment.status !== "missing") present.add("sentiment");
  if (quantitative.status !== "missing") present.add("quantitative");
  const knowledgeConflictIds = KNOWLEDGE_CONFLICTS.filter((k) => k.modules.some((m) => present.has(m))).map((k) => k.id);

  const latestClose = closeEpochs.length ? Math.max(...closeEpochs) : null;
  const availableAt = sentiment.facts?.latestReport ? Date.parse(sentiment.facts.latestReport.availableAtUtc) / 1000 : null;
  return {
    descriptiveOnly: true,
    asOfUtc: iso(asOfEpoch),
    cutUtc: inp.cutUtc,
    integrity: {
      asOfAtOrBeforeCut: asOfEpoch <= inp.cutEpoch,
      everyBarClosedByAsOf: closeEpochs.every((c) => c <= asOfEpoch),
      latestBarCloseUtc: latestClose === null ? null : iso(latestClose),
      sentimentAvailableByAsOf: availableAt === null || availableAt <= asOfEpoch,
      reserveRead: false,
      revisedVintagesUsed: false,
    },
    technical,
    regime,
    volume,
    microstructure,
    intermarket,
    fundamental,
    sentiment,
    quantitative,
    conflicts,
    missing: [...acc.values()],
    knowledgeConflictIds,
  };
}

