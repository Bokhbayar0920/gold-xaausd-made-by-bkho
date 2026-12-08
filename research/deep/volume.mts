// Deep Research Engine, module Volume (descriptive). The only volume in the data is the broker's TICK COUNT per bar from a MetaQuotes
// demo server: not traded volume, not order flow. Murphy's rules (volume should expand with the trend, OBV, "volume precedes price") are
// predictive claims with no data in the source and are not used; only the arithmetic is reported. Harris cautions that volume is hard
// to interpret and that its link to volatility "is not simple" (vault: Volume and Open Interest). real_volume is never read.
import { num, type Prepared } from "./context.mts";
import { iso, type Convention, type ModuleResult } from "./types.mts";

export const VOLUME_CONVENTIONS: Convention[] = [
  { name: "Tick volume relative to the previous 20 bars; up-volume share and signed sum over 20 bars", source: "Volume and Open Interest; Murphy ch. 7, pdf pp. 154-163 (OBV listed with its own flaws: a tiny up-close counts as a full up-day); Harris ch. 8 pdf p. 39 and ch. 20 pdf p. 78 (cautions)", tag: "Opinion · descriptive", evidence: "none in the source", use: "formula only" },
  { name: "Correlation of |close change| with tick volume over 100 bars", source: "Volume and Open Interest; Harris ch. 20, pdf p. 78: volume and volatility are 'often correlated' but 'the relation ... is not simple'", tag: "Opinion · descriptive", evidence: "none in the source", use: "formula only" },
];

export interface VolumeFacts {
  tf: string;
  kind: "broker tick count (MetaQuotes demo server); not traded volume";
  tickVolume: number;
  tickVolumeRecorded: boolean;
  relativeToPrev20: number | null;
  upVolumeShare20: number | null;
  signedTickSum20: number | null;
  corrAbsChangeTickVolume100: { value: number | null; n: number };
}

const corr = (x: number[], y: number[]): number | null => {
  const n = x.length;
  if (n < 30) return null;
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let k = 0; k < n; k++) {
    sxy += (x[k] - mx) * (y[k] - my);
    sxx += (x[k] - mx) ** 2;
    syy += (y[k] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
};

export function volumeAt(p: Prepared, i: number): ModuleResult<VolumeFacts> {
  const tv = p.s.tickVolume;
  const c = p.s.candles;
  const recorded = tv[i] > 0;
  let rel: number | null = null;
  if (i >= 20 && recorded) {
    const prev = tv.slice(i - 20, i).filter((v) => v > 0);
    if (prev.length >= 15) rel = tv[i] / (prev.reduce((a, b) => a + b, 0) / prev.length);
  }
  let up = 0;
  let down = 0;
  let signed = 0;
  let upShare: number | null = null;
  let signedSum: number | null = null;
  if (i >= 20) {
    let usable = 0;
    for (let k = i - 19; k <= i; k++) {
      if (!(tv[k] > 0)) continue;
      usable++;
      if (c[k].close > c[k].open) up += tv[k];
      else if (c[k].close < c[k].open) down += tv[k];
      if (k >= 1) signed += Math.sign(c[k].close - c[k - 1].close) * tv[k];
    }
    if (usable >= 15 && up + down > 0) {
      upShare = up / (up + down);
      signedSum = signed;
    }
  }
  const xs: number[] = [];
  const ys: number[] = [];
  for (let k = Math.max(1, i - 99); k <= i; k++) {
    if (tv[k] > 0) {
      xs.push(Math.abs(c[k].close - c[k - 1].close));
      ys.push(tv[k]);
    }
  }
  const missing: string[] = [];
  if (!recorded) missing.push("tick volume: zero for this bar (not recorded)");
  if (rel === null) missing.push("relative volume: fewer than 15 recorded bars in the previous 20");
  missing.push("traded volume, order-flow volume and volume profile: not in the data");
  return {
    module: "volume",
    asOfUtc: iso(c[i].time + p.periodSec),
    status: "partial",
    facts: {
      tf: p.s.tf,
      kind: "broker tick count (MetaQuotes demo server); not traded volume",
      tickVolume: tv[i],
      tickVolumeRecorded: recorded,
      relativeToPrev20: num(rel, 4),
      upVolumeShare20: num(upShare, 4),
      signedTickSum20: signedSum,
      corrAbsChangeTickVolume100: { value: num(corr(xs, ys), 4), n: xs.length },
    },
    missing,
    caveats: ["a demo server's tick count depends on that server's quote stream; it says nothing about market-wide participation", "the up-volume share and signed sum are arithmetic, not a confirmation or divergence reading"],
    conventions: VOLUME_CONVENTIONS,
  };
}
