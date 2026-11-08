"use client";

/**
 * Open positions and pending orders on the owner's MT5 account, refreshed by
 * useLivePositions (3 s while anything is open). Terminal-style table from
 * `md` up (it needs ~44rem), cards below. Rows are memoized and keyed by
 * ticket; the hook keeps unchanged positions' identity, so only rows whose
 * numbers moved re-render on a poll, and only <UpdatedAt> re-renders for the
 * poll time.
 */
import { ArrowDownRight, ArrowUpRight, LoaderCircle, RefreshCw, TriangleAlert, WifiOff } from "lucide-react";
import { memo } from "react";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { InfoTip } from "@/components/ui/InfoTip";
import { Panel } from "@/components/ui/Panel";
import { useLastUpdated, type LivePositionsState, type UpdatedStore } from "@/hooks/useLivePositions";
import { cn } from "@/lib/cn";
import { fmtPrice } from "@/lib/format";
import { fmtMoney, fmtUtcStamp, pnlTone } from "@/lib/format-money";
import type { Dict } from "@/lib/i18n/dictionary";
import { strictestDailyLossLimit, type LivePosition, type PendingOrder, type PositionsResponse } from "@/lib/mt5-api";

type P = Dict["desk"]["positions"];

const price = (n: number | null) => (n === null ? "—" : fmtPrice(n));
const lots = (n: number) => n.toFixed(2);
const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const signedPct = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(2)}%`;

function Side({ side, p }: { side: LivePosition["side"]; p: P }) {
  const buy = side === "buy";
  const Icon = buy ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex items-center gap-1 font-semibold", buy ? "text-bull" : "text-bear")}>
      <Icon aria-hidden className="size-3.5" />
      {buy ? p.buy : p.sell}
    </span>
  );
}

function ManualBadge({ p }: { p: P }) {
  return (
    <span title={p.manualTip} className="rounded border border-line-strong px-1 text-2xs leading-4 text-fg-3">
      {p.manual}
      <span className="sr-only">: {p.manualTip}</span>
    </span>
  );
}

function Pairs({ items }: { items: readonly (readonly [string, string])[] }) {
  return (
    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
      {items.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-2">
          <dt className="text-fg-3">{label}</dt>
          <dd className="num text-fg-2">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const PositionRow = memo(function PositionRow({ pos, currency, p }: { pos: LivePosition; currency: string; p: P }) {
  return (
    <tr className="border-t border-line hover:bg-raised/40">
      <td className="num py-2 pr-3 pl-5 text-fg-2">
        <span className="inline-flex items-center gap-1.5">
          {pos.ticket}
          {!pos.fromApp && <ManualBadge p={p} />}
        </span>
      </td>
      <td className="py-2 pr-3">
        <Side side={pos.side} p={p} />
      </td>
      <td className="num py-2 pr-3 text-right">{lots(pos.volume)}</td>
      <td className="num py-2 pr-3 text-right">{price(pos.openPrice)}</td>
      <td className="num py-2 pr-3 text-right text-fg">{price(pos.currentPrice)}</td>
      <td className="num py-2 pr-3 text-right text-fg-2">{price(pos.stopLoss)}</td>
      <td className="num py-2 pr-3 text-right text-fg-2">{price(pos.takeProfit)}</td>
      <td className={cn("num py-2 pr-5 text-right font-semibold", pnlTone(pos.profit))}>{fmtMoney(pos.profit, currency, true)}</td>
    </tr>
  );
});

const PositionCard = memo(function PositionCard({ pos, currency, p }: { pos: LivePosition; currency: string; p: P }) {
  return (
    <li className="border-t border-line px-4 py-3 sm:px-5">
      <div className="flex items-center justify-between gap-3">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
          <Side side={pos.side} p={p} />
          <span className="num text-fg">{lots(pos.volume)}</span>
          <span className="num text-2xs text-fg-3">#{pos.ticket}</span>
          {!pos.fromApp && <ManualBadge p={p} />}
        </span>
        <span className={cn("num shrink-0 text-sm font-semibold", pnlTone(pos.profit))}>{fmtMoney(pos.profit, currency, true)}</span>
      </div>
      <Pairs
        items={[
          [p.cols.open, price(pos.openPrice)],
          [p.cols.current, price(pos.currentPrice)],
          [p.cols.sl, price(pos.stopLoss)],
          [p.cols.tp, price(pos.takeProfit)],
        ]}
      />
    </li>
  );
});

const OrderRow = memo(function OrderRow({ order, p }: { order: PendingOrder; p: P }) {
  return (
    <tr className="border-t border-line">
      <td className="num py-1.5 pr-3 pl-5 text-fg-2">
        <span className="inline-flex items-center gap-1.5">
          {order.ticket}
          {!order.fromApp && <ManualBadge p={p} />}
        </span>
      </td>
      <td className="py-1.5 pr-3 whitespace-nowrap">
        <Side side={order.side} p={p} /> <span className="text-fg-3">{p.kind[order.kind]}</span>
      </td>
      <td className="num py-1.5 pr-3 text-right">{lots(order.volume)}</td>
      <td className="num py-1.5 pr-3 text-right">{price(order.price)}</td>
      <td className="num py-1.5 pr-3 text-right text-fg-2">{price(order.stopLoss)}</td>
      <td className="num py-1.5 pr-3 text-right text-fg-2">{price(order.takeProfit)}</td>
      <td className="num py-1.5 pr-5 text-right text-fg-3">{order.expiresAt ? fmtUtcStamp(order.expiresAt) : p.never}</td>
    </tr>
  );
});

const OrderCard = memo(function OrderCard({ order, p }: { order: PendingOrder; p: P }) {
  return (
    <li className="border-t border-line px-4 py-2.5 sm:px-5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
        <Side side={order.side} p={p} />
        <span className="text-xs text-fg-3">{p.kind[order.kind]}</span>
        <span className="num text-fg">{lots(order.volume)}</span>
        <span className="num text-2xs text-fg-3">#{order.ticket}</span>
        {!order.fromApp && <ManualBadge p={p} />}
      </div>
      <Pairs
        items={[
          [p.pendingCols.price, price(order.price)],
          [p.pendingCols.expires, order.expiresAt ? fmtUtcStamp(order.expiresAt) : p.never],
          [p.cols.sl, price(order.stopLoss)],
          [p.cols.tp, price(order.takeProfit)],
        ]}
      />
    </li>
  );
});

function Figure({ label, value, tone, note }: { label: React.ReactNode; value: string; tone?: string; note?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="flex items-center gap-1 text-2xs text-fg-3">{label}</p>
      <p className={cn("num mt-0.5 text-base leading-tight break-words sm:text-lg", tone ?? "text-fg")}>{value}</p>
      {note}
    </div>
  );
}

/** "Updated 13:39:05": the only part of the desk that re-renders on every poll. */
function UpdatedAt({ store, label }: { store: UpdatedStore; label: (time: string) => string }) {
  const t = useLastUpdated(store);
  return t === null ? null : <span className="num">{label(clock(t))}</span>;
}

function DailyLimitMeter({ data, limit, serverStricter, p }: { data: PositionsResponse; limit: number; serverStricter: boolean; p: P }) {
  const pct = data.today.percent;
  const label = (
    <span>
      {p.limit.label}
      {serverStricter && <span className="text-fg-3"> ({p.limit.server})</span>}
    </span>
  );

  if (pct === null) {
    return (
      <div className="px-4 pb-3 sm:px-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-2xs text-fg-3">
          {label}
          <span className="num text-fg-2">—</span>
        </div>
        <p className="mt-1.5 flex items-start gap-1.5 text-xs text-risk">
          <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {p.limit.unknown}. {p.limit.unknownBlocked}
          </span>
        </p>
      </div>
    );
  }

  const loss = pct < 0 ? -pct : 0;
  const ratio = limit > 0 ? loss / limit : 0;
  const reached = ratio >= 1;
  const near = !reached && ratio >= 0.75;
  const text = p.limit.value(loss.toFixed(2), String(limit));
  return (
    <div className="px-4 pb-3 sm:px-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-2xs text-fg-3">
        {label}
        <span className={cn("num", reached ? "text-bear" : near ? "text-risk" : "text-fg-2")}>{text}</span>
      </div>
      <div
        role="meter"
        aria-label={p.limit.label}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(loss, limit)}
        aria-valuetext={text}
        className="mt-1 h-1.5 overflow-hidden rounded-full bg-raised"
      >
        <div
          className={cn("h-full rounded-full transition-[width] motion-reduce:transition-none", reached ? "bg-bear" : near ? "bg-risk" : "bg-fg-3")}
          style={{ width: `${Math.min(1, ratio) * 100}%` }}
        />
      </div>
      {(reached || near) && (
        <p className={cn("mt-1.5 flex items-center gap-1.5 text-xs font-medium", reached ? "text-bear" : "text-risk")}>
          <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
          {reached ? p.limit.reached : p.limit.near}
        </p>
      )}
    </div>
  );
}

interface LivePositionsProps {
  state: LivePositionsState;
  /** The user's Max Daily Drawdown setting (%), or null. */
  dailyLimit: number | null;
  className?: string;
}

export const LivePositions = memo(function LivePositions({ state, dailyLimit, className }: LivePositionsProps) {
  const { t } = useI18n();
  const d = t.desk;
  const p = d.positions;
  const { data, error, loading, stale, updated, refresh } = state;

  const meta = (
    <>
      {data && (
        <span
          className={cn(
            "rounded border px-1.5 py-0.5 text-2xs font-medium",
            data.accountMode === "real" ? "border-bear/60 text-bear" : "border-line-strong text-fg-2",
          )}
        >
          {d.account[data.accountMode]}
        </span>
      )}
      {stale ? (
        <span className="inline-flex items-center gap-1 text-risk">
          <WifiOff aria-hidden className="size-3.5" />
          {p.stale}
        </span>
      ) : (
        <UpdatedAt store={updated} label={p.updated} />
      )}
      <button type="button" onClick={refresh} title={p.retry} aria-label={p.retry} className="-m-2.5 rounded p-2.5 text-fg-3 hover:text-fg">
        <RefreshCw aria-hidden className="size-4" />
      </button>
    </>
  );

  // Announced once per change; the region stays mounted so screen readers pick the text up.
  const alertText = !data && !loading ? p.error : stale ? p.error : "";

  let body: React.ReactNode;
  if (!data && loading) {
    body = (
      <div aria-busy className="space-y-2 px-4 pb-5 sm:px-5">
        <p className="sr-only">{p.loading}</p>
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} aria-hidden className="h-9 animate-pulse rounded-md bg-raised motion-reduce:animate-none" />
        ))}
      </div>
    );
  } else if (!data) {
    body = (
      <div className="px-4 pb-5 sm:px-5">
        <p className="flex items-start gap-2 text-sm text-risk">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            {p.error}
            {error && <span className="mt-1 block text-xs text-fg-3">{error}</span>}
          </span>
        </p>
        <button type="button" onClick={refresh} className="mt-3 min-h-10 rounded-md border border-line-strong px-3 text-xs text-fg-2 hover:text-fg">
          {p.retry}
        </button>
      </div>
    );
  } else {
    const limit = strictestDailyLossLimit(dailyLimit, data.serverDailyLossLimit);
    const serverStricter = data.serverDailyLossLimit !== null && (dailyLimit === null || data.serverDailyLossLimit < dailyLimit);
    const { currency, today } = data;
    body = (
      <>
        {stale && (
          <p className="mx-4 mb-3 flex items-start gap-2 rounded-md border border-risk/40 bg-risk/5 px-3 py-2 text-xs text-risk sm:mx-5">
            <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span>
              {p.error}
              {error && <span className="mt-0.5 block text-fg-3">{error}</span>}
            </span>
          </p>
        )}
        <div className="grid grid-cols-2 gap-x-5 gap-y-3 px-4 pb-3 sm:grid-cols-4 sm:px-5">
          <Figure label={p.equity} value={fmtMoney(data.equity, currency)} />
          <Figure label={p.balance} value={fmtMoney(data.balance, currency)} />
          <Figure label={p.floating} value={fmtMoney(data.floatingPnl, currency, true)} tone={pnlTone(data.floatingPnl)} />
          <Figure
            label={
              <>
                {p.today}
                {today.approximate && <InfoTip term={p.today}>{p.todayApprox}</InfoTip>}
              </>
            }
            value={fmtMoney(today.total, currency, true)}
            tone={pnlTone(today.total)}
            note={
              <p className={cn("num text-2xs", today.percent === null ? "text-fg-3" : pnlTone(today.percent))}>
                {today.percent === null ? "—" : signedPct(today.percent)}
              </p>
            }
          />
        </div>

        {limit !== null && <DailyLimitMeter data={data} limit={limit} serverStricter={serverStricter} p={p} />}

        {data.positions.length === 0 ? (
          <p className="border-t border-line px-4 py-6 text-center text-sm text-fg-3 sm:px-5">{p.empty}</p>
        ) : (
          <>
            {/* Phones and small tablets: cards */}
            <ul aria-label={p.caption} className="md:hidden">
              {data.positions.map((pos) => (
                <PositionCard key={pos.ticket} pos={pos} currency={currency} p={p} />
              ))}
            </ul>
            {/* md and up: the terminal table; scrolls inside itself, never the page */}
            <div className="hidden max-h-96 overflow-auto md:block">
              <table className="w-full min-w-[44rem] text-sm">
                <caption className="sr-only">{p.caption}</caption>
                <thead className="sticky top-0 z-10 bg-panel">
                  <tr className="text-2xs text-fg-3">
                    <th scope="col" className="py-2 pr-3 pl-5 text-left font-normal">{p.cols.ticket}</th>
                    <th scope="col" className="py-2 pr-3 text-left font-normal">{p.cols.type}</th>
                    <th scope="col" className="py-2 pr-3 text-right font-normal">{p.cols.volume}</th>
                    <th scope="col" className="py-2 pr-3 text-right font-normal">{p.cols.open}</th>
                    <th scope="col" className="py-2 pr-3 text-right font-normal">{p.cols.current}</th>
                    <th scope="col" className="py-2 pr-3 text-right font-normal">{p.cols.sl}</th>
                    <th scope="col" className="py-2 pr-3 text-right font-normal">{p.cols.tp}</th>
                    <th scope="col" className="py-2 pr-5 text-right font-normal">{p.cols.pnl}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.positions.map((pos) => (
                    <PositionRow key={pos.ticket} pos={pos} currency={currency} p={p} />
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {data.orders.length > 0 && (
          <div className="border-t border-line pt-3">
            <h3 className="px-4 text-xs font-medium text-fg-2 sm:px-5">{p.pending(data.orders.length)}</h3>
            <ul aria-label={p.pendingCaption} className="mt-1 md:hidden">
              {data.orders.map((o) => (
                <OrderCard key={o.ticket} order={o} p={p} />
              ))}
            </ul>
            <div className="mt-1 hidden overflow-x-auto md:block">
              <table className="w-full text-xs">
                <caption className="sr-only">{p.pendingCaption}</caption>
                <thead>
                  <tr className="text-2xs text-fg-3">
                    <th scope="col" className="py-1.5 pr-3 pl-5 text-left font-normal">{p.cols.ticket}</th>
                    <th scope="col" className="py-1.5 pr-3 text-left font-normal">{p.cols.type}</th>
                    <th scope="col" className="py-1.5 pr-3 text-right font-normal">{p.cols.volume}</th>
                    <th scope="col" className="py-1.5 pr-3 text-right font-normal">{p.pendingCols.price}</th>
                    <th scope="col" className="py-1.5 pr-3 text-right font-normal">{p.cols.sl}</th>
                    <th scope="col" className="py-1.5 pr-3 text-right font-normal">{p.cols.tp}</th>
                    <th scope="col" className="py-1.5 pr-5 text-right font-normal">{p.pendingCols.expires}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.orders.map((o) => (
                    <OrderRow key={o.ticket} order={o} p={p} />
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        <div className="pb-3" />
      </>
    );
  }

  return (
    <Panel
      id="live-positions"
      title={
        <span className="inline-flex items-center gap-2">
          {p.title}
          {data && data.positions.length > 0 && <span className="num rounded bg-raised px-1.5 text-2xs text-fg-2">{data.positions.length}</span>}
          {loading && data === null && <LoaderCircle aria-hidden className="size-3.5 text-fg-3 motion-safe:animate-spin" />}
        </span>
      }
      meta={meta}
      bodyClassName=""
      className={className}
    >
      <p role="alert" className="sr-only">
        {alertText}
      </p>
      {body}
    </Panel>
  );
});
