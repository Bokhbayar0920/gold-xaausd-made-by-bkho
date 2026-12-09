/** Shapes of the R003 price-action monitor (lib/signal/v2/pa). Descriptive monitor only: no orders, UNTESTED. */
import type { Candle } from "../../../types";
import type { PaTf } from "./params";

export type Side = "BUY" | "SELL";
export type TfTrend = "UP" | "DOWN" | "RANGE";
export type SweepTf = "M15" | "M30";

export interface Swing {
  /** Index in the bar array. */
  i: number;
  time: number;
  price: number;
}

export interface TfStatus {
  tf: PaTf;
  bars: number;
  trend: TfTrend;
  atr: number | null;
  lastClose: number | null;
  lastSwingHigh: number | null;
  lastSwingLow: number | null;
  /** Plain-language role / state of this timeframe in the setup. */
  note: string;
}

export interface Gate {
  id: string;
  /** null = not evaluated (an earlier gate already blocked). */
  ok: boolean | null;
  text: string;
}

export interface KeyZoneHit {
  tf: "H1" | "H4" | "D1";
  swingPrice: number;
  swingTime: number;
  low: number;
  high: number;
}

export interface PaSignal {
  /** pa:<sweep timeframe>:<side>:<sweep bar open time (UTC s)> : stable for the setup's life. */
  id: string;
  side: Side;
  sweepTf: SweepTf;
  entry: number;
  stopLoss: number;
  takeProfit: number;
  /** (TP - entry) / (entry - SL), on the published whole-cent levels. */
  rewardToRisk: number;
  risk: number;
  atrM15: number;
  spread: number;
  keyZone: KeyZoneHit;
  sweep: { time: number; extreme: number; sweptLevel: number; sweptTime: number };
  bos: { time: number; close: number; sweptSwing: number };
  zone: { kind: "FVG" | "OB"; low: number; high: number; time: number };
  trigger: { time: number; closeTime: number };
  /** UTC ISO of the trigger bar's close. */
  triggeredAt: string;
  /** Human-readable reasons (which zone, which swing, which BOS, which FVG/OB). */
  reasons: string[];
}

export interface SweepProgress {
  tf: SweepTf;
  stage: "none" | "sweep" | "bos" | "zone" | "waiting-retest" | "signal" | "blocked";
  text: string;
}

export interface PaState {
  system: string;
  registryId: string;
  evidence: "UNTESTED";
  nowSec: number;
  bid: number | null;
  ask: number | null;
  spread: number | null;
  /** The only direction the big timeframes allow, or null (sideways / disagreement: no signal). */
  direction: Side | null;
  tf: TfStatus[];
  gates: Gate[];
  progress: SweepProgress[];
  /** A fresh, fully gated signal, or null. */
  signal: PaSignal | null;
  /** Why there is no signal right now (first blocking gate), or null when there is one. */
  blockedBy: string | null;
}

export type PaBars = Record<PaTf, Candle[]>;
