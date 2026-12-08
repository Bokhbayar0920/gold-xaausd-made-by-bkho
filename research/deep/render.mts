// Deep Research Engine, P4: a plain-text rendering of one snapshot. Pure. It repeats what the snapshot says, with statuses and missing
// items; it adds no reading, direction or advice.
import { FILE_TFS, PAIR_TFS, type Section, type Snapshot } from "./assemble.mts";

const v = (x: number | null | undefined, d = 2): string => (x === null || x === undefined ? "n/a" : x.toFixed(d));
const st = (s: Section<unknown>): string => s.status;

export function renderSnapshot(s: Snapshot): string[] {
  const out: string[] = [];
  out.push(`XAUUSD descriptive snapshot as of ${s.asOfUtc} (cut ${s.cutUtc}); no signal, score or direction`);
  out.push(`integrity: as-of at or before the cut: ${s.integrity.asOfAtOrBeforeCut}; every bar closed by as-of: ${s.integrity.everyBarClosedByAsOf}; latest bar close ${s.integrity.latestBarCloseUtc ?? "n/a"}; reserve read: ${s.integrity.reserveRead}; revised vintages used: ${s.integrity.revisedVintagesUsed}`);
  for (const f of FILE_TFS) {
    const t = s.technical[f];
    const r = s.regime[f];
    if (!t.facts || !r.facts) {
      out.push(`${f}: ${t.status} (${t.missing[0] ?? ""})`);
      continue;
    }
    const x = t.facts;
    const g = r.facts;
    out.push(`${f}: close ${x.close}; ADX ${v(x.adx14, 1)} (${g.trend.band ?? "n/a"}, ${g.trend.diDirection ?? "n/a"}); RSI ${v(x.rsi14, 1)}; structure ${x.structure.highs ?? "n/a"}/${x.structure.lows ?? "n/a"}; ATR% ${v(x.atrPctOfClose, 3)}; volatility percentile ${v(g.volatilityPercentile.value, 0)}; session ${Array.isArray(g.session.names) ? g.session.names.join("+") : (g.session.names ?? "not given for bars over 1 h")}; spread ${s.microstructure[f].facts?.spreadRecorded ? v(s.microstructure[f].facts?.spread, 2) : "not recorded"}; tick count ${s.volume[f].facts?.tickVolumeRecorded ? s.volume[f].facts?.tickVolume : "not recorded"}${g.clock.uncertainByUpTo1Hour ? "; clock uncertain by up to 1 h" : ""} [${st(t)}/${st(r)}]`);
  }
  for (const f of PAIR_TFS) {
    const m = s.intermarket[f];
    if (!m.facts) {
      out.push(`XAUUSD/XAGUSD ${f}: ${m.status} (${m.missing[0] ?? ""})`);
      continue;
    }
    out.push(`XAUUSD/XAGUSD ${f}: ${m.facts.correlations.map((c) => `${c.window}-bar ${v(c.corr)} (n ${c.pairs}, previous ${v(c.previousWindowCorr)})`).join("; ")} [${m.status}]`);
  }
  out.push(`fundamental: ${s.fundamental.status} (${s.fundamental.missing[0] ?? ""})`);
  const rep = s.sentiment.facts?.latestReport;
  out.push(`sentiment: ${s.sentiment.status}${rep ? `; report ${rep.reportDate}, public ${rep.availableAtUtc}, age ${v(rep.ageDays, 1)} d${rep.stale ? " (stale)" : ""}; managed-money net share of open interest ${v(rep.netShareOfOpenInterest, 3)}` : ` (${s.sentiment.missing[0] ?? ""})`}`);
  const q = s.quantitative.facts;
  if (q) {
    const d1 = q.correlationUncertainty.filter((c) => c.pairTf === "1D");
    out.push(`quantitative: bars per timeframe ${Object.entries(q.sampleCoverage).map(([k, c]) => `${k} ${c.barsAvailable}`).join(", ")}; D1 correlation intervals (approximate, n_eff): ${d1.map((c) => `${c.window}-bar ${c.interval95Approx ? `${c.interval95Approx[0]}..${c.interval95Approx[1]} (n_eff ${v(c.nEffApprox, 0)})` : "n/a"}`).join("; ")}`);
  }
  out.push(s.conflicts.length ? `data conflicts listed, not netted: ${s.conflicts.map((c) => c.id).join(", ")}` : "data conflicts: none by the fixed rules");
  out.push(`knowledge conflicts that bear on this snapshot: ${s.knowledgeConflictIds.join(", ")}`);
  out.push(`missing: ${s.missing.length} distinct items; withheld: ${s.fundamental.status === "withheld-terms" ? "fundamental (FRED terms)" : "none"}`);
  return out;
}
