"use client";

/**
 * Admin dashboard: user list and Premium management, and the trade-alert setup check.
 *
 * Security lives on the server: proxy.ts and app/admin/layout.tsx redirect
 * anyone but the admin, and every /api/admin/* route re-checks the caller
 * (lib/server/admin.ts). This component adds a client guard for the case the
 * page renders anyway: it asks GET /api/admin/me first and leaves for "/"
 * unless the answer is { admin: true }. Nothing is fetched or shown before.
 */
import { ArrowLeft, Check, CircleAlert, Crown, LoaderCircle, MailCheck, MailX, Search, ShieldCheck, Users, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { LanguageToggle } from "@/components/i18n/LanguageToggle";
import type {
  AdminErrorResponse,
  AdminMeResponse,
  AdminPlanResponse,
  AdminUserRow,
  AdminUsersResponse,
  Plan,
} from "@/lib/admin-api";
import { cn } from "@/lib/cn";
import { NotificationsSetup } from "./NotificationsSetup";
import type { Dict } from "@/lib/i18n/dictionary";

type Result<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

/** Fetch an admin route with the session's access token. */
function useAdminFetch() {
  const { getAccessToken } = useAuth();
  return useCallback(
    async <T,>(path: string, init: RequestInit = {}): Promise<Result<T>> => {
      try {
        const token = await getAccessToken();
        const res = await fetch(path, {
          ...init,
          headers: {
            ...(init.body ? { "Content-Type": "application/json" } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          cache: "no-store",
        });
        const body = (await res.json().catch(() => null)) as T | AdminErrorResponse | null;
        if (!res.ok || !body) {
          const error = body && typeof body === "object" && "error" in body ? body.error : `HTTP ${res.status}`;
          return { ok: false, status: res.status, error };
        }
        return { ok: true, data: body as T };
      } catch (err) {
        return { ok: false, status: 0, error: err instanceof Error ? err.message : "Network error" };
      }
    },
    [getAccessToken],
  );
}

/** "2026-11-08" / "2026-11-08 14:05" in UTC: compact, sortable, language-neutral. */
const utcDate = (iso: string) => iso.slice(0, 10);
const utcDateTime = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toISOString().slice(0, 16).replace("T", " ");
};

type UsersState =
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "ready"; data: AdminUsersResponse };

interface PendingAction {
  user: AdminUserRow;
  plan: Plan;
}

export function AdminDashboard() {
  const { status, email } = useAuth();
  const { t } = useI18n();
  const a = t.admin;
  const router = useRouter();
  const adminFetch = useAdminFetch();

  const [access, setAccess] = useState<"checking" | "granted">("checking");
  const [page, setPage] = useState(1);
  const [users, setUsers] = useState<UsersState>({ status: "loading" });
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  // Synchronous double-click guard: React state updates too late for two fast clicks.
  const inFlight = useRef(false);

  // Client guard: only proceed once the server confirms this session is the admin.
  useEffect(() => {
    if (status === "loading") return;
    if (status !== "signed-in") {
      router.replace("/");
      return;
    }
    let cancelled = false;
    adminFetch<AdminMeResponse>("/api/admin/me").then((res) => {
      if (cancelled) return;
      if (res.ok && res.data.admin === true) setAccess("granted");
      else router.replace("/");
    });
    return () => {
      cancelled = true;
    };
  }, [status, adminFetch, router]);

  const load = useCallback(
    async (p: number) => {
      setUsers({ status: "loading" });
      const res = await adminFetch<AdminUsersResponse>(`/api/admin/users?page=${p}`);
      if (res.ok) setUsers({ status: "ready", data: res.data });
      else if (res.status === 401 || res.status === 403) router.replace("/");
      else setUsers({ status: "error", error: res.error });
    },
    [adminFetch, router],
  );

  useEffect(() => {
    if (access === "granted") void load(page);
  }, [access, page, load]);

  const rows = users.status === "ready" ? users.data.users : [];
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? rows.filter((u) => (u.email ?? "").toLowerCase().includes(q)) : rows;
  }, [rows, query]);

  const applyPlan = async (action: PendingAction) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusyId(action.user.id);
    setNotice(null);
    const res = await adminFetch<AdminPlanResponse>(`/api/admin/users/${encodeURIComponent(action.user.id)}/plan`, {
      method: "POST",
      body: JSON.stringify({ plan: action.plan }),
    });
    inFlight.current = false;
    setBusyId(null);
    setPending(null);
    const who = action.user.email ?? action.user.id;
    if (res.ok) {
      setUsers((s) =>
        s.status === "ready"
          ? { ...s, data: { ...s.data, users: s.data.users.map((u) => (u.id === res.data.user.id ? res.data.user : u)) } }
          : s,
      );
      setNotice({ kind: "ok", text: res.data.user.plan === "premium" ? a.actions.granted(who) : a.actions.revoked(who) });
    } else if (res.status === 401 || res.status === 403) {
      router.replace("/");
    } else {
      setNotice({ kind: "error", text: a.actions.failed(res.error) });
    }
  };

  if (access !== "granted") {
    // Nothing sensitive before the server says yes.
    return (
      <main className="grid min-h-dvh place-items-center p-4">
        <p role="status" className="flex items-center gap-2 text-sm text-fg-3">
          <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />
          {a.checking}
        </p>
      </main>
    );
  }

  const data = users.status === "ready" ? users.data : null;
  const premium = rows.filter((u) => u.plan === "premium").length;

  return (
    <main className="mx-auto max-w-[1280px] p-2 sm:p-4">
      <div className="overflow-hidden rounded-xl border border-line bg-line">
        {/* Header */}
        <header className="flex flex-wrap items-center gap-x-6 gap-y-3 bg-frame px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-3">
            <div aria-hidden className="grid size-9 place-items-center rounded-[5px] border border-gold/60 bg-gold/10 leading-none text-gold">
              <span className="num text-[8px] opacity-80">79</span>
              <span className="-mt-1 text-sm font-bold">Au</span>
            </div>
            <h1 className="flex items-center gap-2 text-base font-semibold tracking-[-0.01em]">
              <ShieldCheck aria-hidden className="size-4 text-fg-2" />
              {a.title}
            </h1>
          </div>
          <Link
            href="/"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-xs text-fg-2 hover:bg-raised hover:text-fg"
          >
            <ArrowLeft aria-hidden className="size-3.5" />
            {a.back}
          </Link>
          <div className="ml-auto flex flex-wrap items-center gap-3">
            {email && <span className="max-w-64 truncate text-xs text-fg-3">{a.signedInAs(email)}</span>}
            <LanguageToggle />
          </div>
        </header>

        {/* Summary */}
        <section aria-label={a.users.title} className="mt-px grid grid-cols-3 gap-px">
          <SummaryCard
            Icon={Users}
            label={a.summary.total}
            value={data ? (data.total ?? rows.length) : null}
            note={data && data.total !== null ? null : data?.hasMore ? a.summary.onPage : null}
          />
          <SummaryCard
            Icon={Crown}
            label={a.summary.premium}
            value={data ? premium : null}
            tone="text-bull"
            note={data?.hasMore ? a.summary.onPage : null}
          />
          <SummaryCard label={a.summary.free} value={data ? rows.length - premium : null} note={data?.hasMore ? a.summary.onPage : null} />
        </section>

        {/* Trade alerts: is Telegram and Firebase set up? */}
        <NotificationsSetup />

        {/* User management */}
        <section aria-labelledby="users-title" className="mt-px bg-panel">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 pb-3 sm:px-5">
            <h2 id="users-title" className="text-sm font-semibold text-fg">
              {a.users.title}
            </h2>
            <label className="relative block w-full sm:w-72">
              <span className="sr-only">{a.users.searchLabel}</span>
              <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-fg-3" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={a.users.search}
                autoComplete="off"
                className="w-full rounded-md border border-line bg-raised py-2 pr-3 pl-8 text-base text-fg outline-none focus:border-focus sm:py-1.5 sm:text-sm"
              />
            </label>
          </div>

          <p aria-live="polite" className="px-4 empty:hidden sm:px-5">
            {notice && (
              <span
                className={cn(
                  "mb-3 flex items-center gap-2 rounded-md px-3 py-2 text-xs",
                  notice.kind === "ok" ? "bg-bull/10 text-bull" : "bg-bear/10 text-bear",
                )}
              >
                {notice.kind === "ok" ? <Check aria-hidden className="size-3.5 shrink-0" /> : <CircleAlert aria-hidden className="size-3.5 shrink-0" />}
                {notice.text}
              </span>
            )}
          </p>

          {users.status === "loading" && <Skeleton />}

          {users.status === "error" && (
            <div role="alert" className="flex flex-wrap items-center gap-3 px-4 pb-5 text-sm text-bear sm:px-5">
              <CircleAlert aria-hidden className="size-4" />
              {a.users.loadError} <span className="text-fg-3">({users.error})</span>
              <button
                type="button"
                onClick={() => void load(page)}
                className="rounded-md border border-line-strong px-3 py-1.5 text-xs text-fg hover:bg-raised"
              >
                {a.users.retry}
              </button>
            </div>
          )}

          {users.status === "ready" && rows.length === 0 && <p className="px-4 pb-5 text-sm text-fg-3 sm:px-5">{a.users.empty}</p>}
          {users.status === "ready" && rows.length > 0 && visible.length === 0 && (
            <p className="px-4 pb-5 text-sm text-fg-3 sm:px-5">{a.users.noMatch(query.trim())}</p>
          )}

          {visible.length > 0 && (
            <>
              {/* Desktop and tablet: a table */}
              <div className="hidden md:block">
                <table className="w-full text-sm">
                  <caption className="sr-only">{a.users.caption}</caption>
                  <thead>
                    <tr className="border-y border-line text-left text-2xs text-fg-3">
                      <th scope="col" className="px-5 py-2 font-normal">{a.users.columns.email}</th>
                      <th scope="col" className="px-3 py-2 font-normal">{a.users.columns.registered}</th>
                      <th scope="col" className="px-3 py-2 font-normal">{a.users.columns.status}</th>
                      <th scope="col" className="px-3 py-2 text-center font-normal">{a.users.columns.confirmed}</th>
                      <th scope="col" className="px-3 py-2 font-normal">{a.users.columns.lastSignIn}</th>
                      <th scope="col" className="px-5 py-2 text-right font-normal">{a.users.columns.actions}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((u) => (
                      <tr key={u.id} className="border-b border-line last:border-b-0">
                        <td className="max-w-72 px-5 py-3">
                          <span className="flex items-center gap-2">
                            <span className="truncate text-fg" title={u.email ?? undefined}>
                              {u.email ?? u.id}
                            </span>
                            {u.isAdmin && <AdminBadge label={a.users.adminBadge} />}
                          </span>
                        </td>
                        <td className="num px-3 py-3 text-xs text-fg-2">{utcDate(u.createdAt)}</td>
                        <td className="px-3 py-3">
                          <PlanBadge user={u} a={a} />
                        </td>
                        <td className="px-3 py-3 text-center">
                          <Confirmed confirmed={u.confirmed} a={a} />
                        </td>
                        <td className="num px-3 py-3 text-xs text-fg-2">{u.lastSignInAt ? utcDateTime(u.lastSignInAt) : a.users.never}</td>
                        <td className="px-5 py-3 text-right">
                          <PlanButton user={u} busy={busyId === u.id} disabled={busyId !== null} a={a} onClick={(plan) => setPending({ user: u, plan })} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Phones: stacked cards */}
              <ul className="divide-y divide-line border-t border-line md:hidden">
                {visible.map((u) => (
                  <li key={u.id} className="px-4 py-3.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 truncate text-sm text-fg" title={u.email ?? undefined}>
                        {u.email ?? u.id}
                      </span>
                      <Confirmed confirmed={u.confirmed} a={a} />
                      {u.isAdmin && <AdminBadge label={a.users.adminBadge} />}
                    </div>
                    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-2xs">
                      <dt className="text-fg-3">{a.users.columns.registered}</dt>
                      <dd className="num text-right text-fg-2">{utcDate(u.createdAt)}</dd>
                      <dt className="text-fg-3">{a.users.columns.lastSignIn}</dt>
                      <dd className="num text-right text-fg-2">{u.lastSignInAt ? utcDateTime(u.lastSignInAt) : a.users.never}</dd>
                    </dl>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <PlanBadge user={u} a={a} />
                      <PlanButton user={u} busy={busyId === u.id} disabled={busyId !== null} a={a} onClick={(plan) => setPending({ user: u, plan })} />
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}

          {/* Pagination */}
          {data && (page > 1 || data.hasMore) && (
            <nav aria-label={a.users.page(page)} className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 sm:px-5">
              <button
                type="button"
                disabled={page <= 1 || users.status !== "ready"}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="min-h-11 rounded-md border border-line-strong px-3 text-xs text-fg-2 hover:text-fg disabled:opacity-40 sm:min-h-8"
              >
                {a.users.prev}
              </button>
              <span className="num text-xs text-fg-3">
                {a.users.page(page)}
                {data.total !== null && ` · ${a.summary.registered(data.total)}`}
              </span>
              <button
                type="button"
                disabled={!data.hasMore || users.status !== "ready"}
                onClick={() => setPage((p) => p + 1)}
                className="min-h-11 rounded-md border border-line-strong px-3 text-xs text-fg-2 hover:text-fg disabled:opacity-40 sm:min-h-8"
              >
                {a.users.next}
              </button>
            </nav>
          )}
        </section>
      </div>

      {pending && (
        <ConfirmDialog
          action={pending}
          busy={busyId !== null}
          a={a}
          onConfirm={() => void applyPlan(pending)}
          onCancel={() => setPending(null)}
        />
      )}
    </main>
  );
}

type A = Dict["admin"];

function SummaryCard({
  Icon,
  label,
  value,
  note,
  tone,
}: {
  Icon?: typeof Users;
  label: string;
  value: number | null;
  note?: string | null;
  tone?: string;
}) {
  return (
    <div className="bg-panel px-4 py-3.5 sm:px-5">
      <p className="flex items-center gap-1.5 text-2xs text-fg-3 sm:text-xs">
        {Icon && <Icon aria-hidden className="size-3.5" />}
        {label}
      </p>
      <p className={cn("num mt-1 text-2xl leading-none font-semibold", tone ?? "text-fg")}>
        {value === null ? <span className="inline-block h-6 w-10 animate-pulse rounded bg-raised motion-reduce:animate-none" /> : value}
      </p>
      {note && <p className="mt-1 text-2xs text-fg-3">{note}</p>}
    </div>
  );
}

function AdminBadge({ label }: { label: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded border border-gold/50 bg-gold/10 px-1.5 py-px text-2xs font-semibold text-gold">
      <ShieldCheck aria-hidden className="size-3" />
      {label}
    </span>
  );
}

function PlanBadge({ user, a }: { user: AdminUserRow; a: A }) {
  const premium = user.plan === "premium";
  return (
    <span className="inline-flex flex-col gap-0.5">
      <span
        className={cn(
          "inline-flex w-fit items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-semibold",
          premium ? "bg-bull/15 text-bull" : "bg-fg-3/15 text-fg-2",
        )}
      >
        {premium ? <Crown aria-hidden className="size-3" /> : <Users aria-hidden className="size-3" />}
        {premium ? a.users.premium : a.users.free}
      </span>
      {user.planUpdatedAt && (
        <span className="num text-2xs text-fg-3">{a.users.planSet(utcDate(user.planUpdatedAt), user.planUpdatedBy)}</span>
      )}
    </span>
  );
}

function Confirmed({ confirmed, a }: { confirmed: boolean; a: A }) {
  const label = confirmed ? a.users.confirmedYes : a.users.confirmedNo;
  return confirmed ? (
    <MailCheck role="img" aria-label={label} className="inline size-4 shrink-0 text-bull"><title>{label}</title></MailCheck>
  ) : (
    <MailX role="img" aria-label={label} className="inline size-4 shrink-0 text-risk"><title>{label}</title></MailX>
  );
}

function PlanButton({
  user,
  busy,
  disabled,
  a,
  onClick,
}: {
  user: AdminUserRow;
  busy: boolean;
  disabled: boolean;
  a: A;
  onClick: (plan: Plan) => void;
}) {
  const grant = user.plan !== "premium";
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onClick(grant ? "premium" : "free")}
      className={cn(
        "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-8",
        grant ? "bg-bull text-bull-ink hover:bg-bull/90" : "border border-line-strong text-fg-2 hover:bg-raised hover:text-fg",
      )}
    >
      {busy ? <LoaderCircle aria-hidden className="size-3.5 motion-safe:animate-spin" /> : grant ? <Crown aria-hidden className="size-3.5" /> : <X aria-hidden className="size-3.5" />}
      {busy ? a.actions.working : grant ? a.actions.grant : a.actions.revoke}
    </button>
  );
}

function ConfirmDialog({
  action,
  busy,
  a,
  onConfirm,
  onCancel,
}: {
  action: PendingAction;
  busy: boolean;
  a: A;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const grant = action.plan === "premium";
  const who = action.user.email ?? action.user.id;

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={() => !busy && onCancel()}
      onCancel={(e) => busy && e.preventDefault()}
      className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-xl border border-line bg-panel p-0 text-fg backdrop:bg-canvas/80 backdrop:backdrop-blur-sm"
    >
      <div className="p-5">
        <h2 id={titleId} className="flex items-start gap-2 text-sm font-semibold">
          {grant ? <Crown aria-hidden className="mt-0.5 size-4 shrink-0 text-bull" /> : <X aria-hidden className="mt-0.5 size-4 shrink-0 text-bear" />}
          <span className="break-all">{grant ? a.actions.confirmGrant(who) : a.actions.confirmRevoke(who)}</span>
        </h2>
        <p className="mt-2 text-xs leading-relaxed text-fg-3">{a.actions.confirmNote}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => ref.current?.close()}
            className="min-h-11 rounded-md border border-line-strong px-4 text-sm text-fg-2 hover:text-fg sm:min-h-9"
          >
            {a.actions.cancel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={cn(
              "inline-flex min-h-11 items-center gap-2 rounded-md px-4 text-sm font-semibold disabled:opacity-70 sm:min-h-9",
              grant ? "bg-bull text-bull-ink hover:bg-bull/90" : "bg-bear text-white hover:bg-bear/90",
            )}
          >
            {busy && <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />}
            {busy ? a.actions.working : a.actions.confirm}
          </button>
        </div>
      </div>
    </dialog>
  );
}

function Skeleton() {
  return (
    <div aria-hidden className="space-y-2 px-4 pb-5 sm:px-5">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="h-10 animate-pulse rounded-md bg-raised motion-reduce:animate-none" />
      ))}
    </div>
  );
}
