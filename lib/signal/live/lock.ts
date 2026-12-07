/**
 * Setup locking. The engine already computes levels from closed bars only, so a setup's numbers do not
 * move tick by tick. This store adds a hard guarantee on top: the first levels seen for a setup id are
 * kept for that id's whole life, even if a later evaluation (a shifted candle window, a changed spread)
 * would compute slightly different numbers. A lock is released when the engine stops reporting the id
 * (stop, target or invalidation reached, or the setup aged out of the lookback).
 */
import type { LiveSetup, LiveSetupState } from "./types";

type Locked = Pick<LiveSetup, "entry" | "stopLoss" | "takeProfit" | "rewardToRisk" | "invalidationLevel" | "keyLevels" | "triggeredAt" | "setupType" | "direction">;

export class SetupLock {
  private locks = new Map<string, Locked>();

  /** Apply the locks to a fresh evaluation and record new setups. Returns a new state (input untouched). */
  apply(state: LiveSetupState): LiveSetupState {
    const seen = new Set<string>();
    const setups = state.setups.map((s) => {
      if (!s.id || s.direction === "WAIT") return s;
      seen.add(s.id);
      const held = this.locks.get(s.id);
      if (!held) {
        this.locks.set(s.id, {
          entry: s.entry,
          stopLoss: s.stopLoss,
          takeProfit: s.takeProfit,
          rewardToRisk: s.rewardToRisk,
          invalidationLevel: s.invalidationLevel,
          keyLevels: s.keyLevels.map((k) => ({ ...k })),
          triggeredAt: s.triggeredAt,
          setupType: s.setupType,
          direction: s.direction,
        });
        return s;
      }
      return { ...s, ...held, keyLevels: held.keyLevels.map((k) => ({ ...k })) };
    });
    // Ids no longer reported have ended: release them (charts not evaluated this time keep theirs).
    const evaluated = new Set(state.setups.map((s) => s.tf));
    for (const id of this.locks.keys()) if (!seen.has(id) && evaluated.has(id.split(":")[0] as LiveSetup["tf"])) this.locks.delete(id);
    return { ...state, setups };
  }

  get size(): number {
    return this.locks.size;
  }
}
