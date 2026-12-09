/**
 * Connection watchdog of the R003 monitor: pure, clock passed in. An outage shorter than ALERT_AFTER_SECONDS (10 s)
 * stays silent; a longer one sends one error message, at most one per ERROR_RATE_LIMIT_SECONDS (300 s) even when
 * the link flaps; and a recovery message is sent only if an error message went out for that outage.
 */
import { PA } from "./params";

export type OutageAction = { kind: "error"; downMs: number; reason: string } | { kind: "recovered"; downMs: number };

export class OutageWatch {
  private downSince: number | null = null;
  private alerted = false;
  private lastErrorAt: number | null = null;

  get isDown(): boolean {
    return this.downSince !== null;
  }

  markDown(nowMs: number): void {
    this.downSince ??= nowMs;
  }

  /** The link is back: a recovery message if this outage was announced. */
  markUp(nowMs: number): OutageAction[] {
    if (this.downSince === null) return [];
    const downMs = nowMs - this.downSince;
    const announced = this.alerted;
    this.downSince = null;
    this.alerted = false;
    return announced ? [{ kind: "recovered", downMs }] : [];
  }

  /** Call regularly (e.g. every second) while down: the error message once the outage passes 10 s. */
  check(nowMs: number, reason: string): OutageAction[] {
    if (this.downSince === null || this.alerted) return [];
    const downMs = nowMs - this.downSince;
    if (downMs < PA.ALERT_AFTER_SECONDS * 1000) return [];
    if (this.lastErrorAt !== null && nowMs - this.lastErrorAt < PA.ERROR_RATE_LIMIT_SECONDS * 1000) {
      this.alerted = false; // rate-limited: stay silent, and stay silent on recovery too
      return [];
    }
    this.alerted = true;
    this.lastErrorAt = nowMs;
    return [{ kind: "error", downMs, reason }];
  }
}
