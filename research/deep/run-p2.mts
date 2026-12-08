// Deep Research Engine, Phase P2: a DESCRIPTIVE census of the Technical, Regime, Volume and Microstructure analyzers over the XAUUSD
// development bars. Counts only: how many bars carry each label, how much is missing, what the clock caveat covers. No hypothesis, no
// forward return, no outcome, no backtest. One run; the look is recorded in the report's lookRegister.
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs research/deep/run-p2.mts
import { existsSync } from "node:fs";
import { writeReport } from "../src/meta.mts";
import { prepare } from "./context.mts";
import { loadCut } from "./gate.mts";
import { FILE_TF, loadDevelopment, xauUrl } from "./loader.mts";
import { microAt, spreadCensus } from "./microstructure.mts";
import { REGIME_CONSTANTS, clockUncertain, regimeAt } from "./regime.mts";
import { technicalAt } from "./technical.mts";
import { volumeAt } from "./volume.mts";

const cut = loadCut();
if (!existsSync(xauUrl("H1"))) throw new Error("research/data/raw is not on this machine");
const perTf: Record<string, unknown> = {};
for (const f of ["M15", "M30", "H1", "H4", "D1", "W1"] as const) {
  const l = loadDevelopment(xauUrl(f), "XAUUSD", FILE_TF[f], cut.epoch);
  const p = prepare(l.series);
  const n = p.s.candles.length;
  const byYear: Record<string, { bars: number; adxBand: Record<string, number>; volatilityRankAvailable: number; clockUncertain: number; tickVolumeRecorded: number; spreadRecorded: number; spreadAboveHalfAtr: number }> = {};
  const sessions: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    const y = String(new Date(p.s.candles[i].time * 1000).getUTCFullYear());
    const e = (byYear[y] ??= { bars: 0, adxBand: {}, volatilityRankAvailable: 0, clockUncertain: 0, tickVolumeRecorded: 0, spreadRecorded: 0, spreadAboveHalfAtr: 0 });
    const r = regimeAt(p, i).facts;
    e.bars++;
    const b = r.trend.band ?? "not-computable";
    e.adxBand[b] = (e.adxBand[b] ?? 0) + 1;
    if (r.volatilityPercentile.value !== null) e.volatilityRankAvailable++;
    if (r.clock.uncertainByUpTo1Hour) e.clockUncertain++;
    if (p.s.tickVolume[i] > 0) e.tickVolumeRecorded++;
    if (r.spread.recorded) e.spreadRecorded++;
    if (r.spread.aboveHalfAtr) e.spreadAboveHalfAtr++;
    if (p.periodSec <= 3600) {
      const k = Array.isArray(r.session.names) ? r.session.names.join("+") : String(r.session.names);
      sessions[k] = (sessions[k] ?? 0) + 1;
    }
  }
  const last = n - 1;
  perTf[f] = {
    tf: FILE_TF[f],
    developmentBars: n,
    droppedAfterCut: l.droppedAfterCut,
    firstBarUtc: new Date(p.s.candles[0].time * 1000).toISOString(),
    lastBarCloseUtc: new Date((p.s.candles[last].time + p.periodSec) * 1000).toISOString(),
    byYear,
    sessionMixH1AndBelow: p.periodSec <= 3600 ? sessions : null,
    spreadCensus: spreadCensus(p),
    clockUncertainBars: p.s.candles.filter((c) => clockUncertain(c.time)).length,
    exampleAtLastDevelopmentBar: { technical: technicalAt(p, last), regime: regimeAt(p, last), volume: volumeAt(p, last), microstructure: microAt(p, last) },
  };
}
writeReport("deep-p2-descriptive-census.json", {
  purpose: "P2 descriptive census of the Technical, Regime, Volume and Microstructure analyzers over XAUUSD development bars. Counts and coverage only: no hypothesis, forward return, outcome or backtest.",
  cut: { epoch: cut.epoch, utc: cut.utc, source: cut.source },
  regimeConstants: REGIME_CONSTANTS,
  lookRegister: [
    { id: "deep-p2-census-v1", date: "2026-12-08", data: "XAUUSD M15/M30/H1/H4/D1/W1 development bars (closed at or before the cut)", what: "label counts per year and coverage of missing values", hypothesisTested: false, outcomesComputed: false, note: "The 2010-2024 history had already been used for three strategy families (docs/research/book-strategies-evaluation.md); this look relates no label to any later price and adds no test." },
  ],
  timeframes: perTf,
});
console.log("ok");
