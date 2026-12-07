"use client";
import styles from "./Dashboard.module.css";

/**
 * Navigation by category, pinned to the top while scrolling.
 *
 *   Phones (below md): the current category and a ☰ button. It opens a drawer from the right with
 *     the four categories and their parts of the page. Picking one, tapping outside, Escape or
 *     the close button closes it; the page doesn't scroll behind it, focus stays inside it while
 *     open and goes back to ☰ when it's dismissed.
 *   Desktop: the four categories as a top bar, the one in view highlighted.
 *
 * Categories go to sections of the dashboard (Panel ids). "Alerts & Telegram" opens the alert
 * panel (the 🔔 in the chart header, components/dashboard/AlertToggle.tsx) or, signed out,
 * the sign-in dialog.
 */
import { Activity, Bell, Gem, LayoutDashboard, Menu, SlidersHorizontal, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "@/components/auth/AuthProvider";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/cn";
import type { Dict } from "@/lib/i18n/dictionary";
import type { PlanTier } from "@/lib/tier/access";
import { OPEN_ALERTS_EVENT } from "./AlertToggle";

type CategoryKey = keyof Dict["nav"]["categories"];
type LinkKey = keyof Dict["nav"]["links"];

/** A part of the page (its section's id), or the alert panel. */
type Target = { kind: "section"; id: string } | { kind: "alerts" };

const CATEGORIES: { key: CategoryKey; icon: LucideIcon; links: { key: LinkKey; target: Target }[] }[] = [
  {
    key: "dashboard",
    icon: LayoutDashboard,
    links: [
      { key: "verdict", target: { kind: "section", id: "verdict" } },
      { key: "chart", target: { kind: "section", id: "chart" } },
      { key: "scenarios", target: { kind: "section", id: "scenarios" } },
      { key: "trackRecord", target: { kind: "section", id: "track-record" } },
      { key: "evidence", target: { kind: "section", id: "technicals" } },
    ],
  },
  {
    key: "trades",
    icon: Activity,
    links: [
      { key: "active", target: { kind: "section", id: "active-trades" } },
      { key: "pending", target: { kind: "section", id: "pending-setups" } },
    ],
  },
  { key: "alerts", icon: Bell, links: [{ key: "alertSettings", target: { kind: "alerts" } }] },
  {
    key: "settings",
    icon: SlidersHorizontal,
    links: [
      { key: "tradingSettings", target: { kind: "section", id: "trading-settings" } },
      { key: "calculator", target: { kind: "section", id: "position-calculator" } },
    ],
  },
];

/** The section element for an id: a Panel's <section> (the id is on its heading), or the element itself. */
const sectionOf = (id: string): HTMLElement | null => {
  const el = document.getElementById(id);
  return (el?.closest("section") as HTMLElement | null) ?? el;
};

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function SiteNav({
  alertsAvailable,
  tier,
}: {
  /** Signed in: the alert panel exists. */
  alertsAvailable: boolean;
  /** The plan the dashboard data was served for: the Plans link shows it. */
  tier?: PlanTier;
}) {
  const { t } = useI18n();
  const n = t.nav;
  const { openAuth } = useAuth();
  // Tailwind's md: the bar below it is the menu, above it the category bar.
  const desktop = useMediaQuery("(min-width: 768px)", true);
  const barRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const drawerId = useId();
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState<CategoryKey>("dashboard");

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) menuButtonRef.current?.focus();
  }, []);

  /** Scroll a section to just below the bar and move focus to its heading. */
  const go = useCallback(
    (target: Target) => {
      if (target.kind === "alerts") {
        if (alertsAvailable) window.dispatchEvent(new Event(OPEN_ALERTS_EVENT));
        else openAuth("sign-in");
        return;
      }
      const section = sectionOf(target.id);
      if (!section) return;
      const offset = (barRef.current?.getBoundingClientRect().bottom ?? 0) + 8;
      window.scrollTo({ top: section.getBoundingClientRect().top + window.scrollY - offset, behavior: reducedMotion() ? "auto" : "smooth" });
      const heading = (section.querySelector("h2") as HTMLElement | null) ?? section;
      if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: true });
    },
    [alertsAvailable, openAuth],
  );

  const pick = (target: Target) => {
    close(false);
    go(target);
  };

  // The category in view: the last section whose top has passed just under the bar.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const line = (barRef.current?.getBoundingClientRect().bottom ?? 0) + 80;
      let found: CategoryKey = "dashboard";
      let best = -Infinity;
      for (const c of CATEGORIES) {
        for (const l of c.links) {
          if (l.target.kind !== "section") continue;
          const top = sectionOf(l.target.id)?.getBoundingClientRect().top;
          if (top !== undefined && top <= line && top > best) {
            best = top;
            found = c.key;
          }
        }
      }
      setCurrent(found);
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  // While the drawer is open: no page scroll behind it, Escape closes it, Tab stays inside it.
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    drawerRef.current?.querySelector<HTMLElement>("a, button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return close(true);
      if (e.key !== "Tab" || !drawerRef.current) return;
      const items = [...drawerRef.current.querySelectorAll<HTMLElement>("a, button")];
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      root.style.overflow = before;
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);

  // Turning a phone (or widening the window) to desktop: the bar replaces the drawer.
  useEffect(() => {
    if (desktop && open) close(false);
  }, [desktop, open, close]);

  const CurrentIcon = CATEGORIES.find((c) => c.key === current)!.icon;
  const firstTarget = (key: CategoryKey) => CATEGORIES.find((c) => c.key === key)!.links[0].target;
  const href = (target: Target) => (target.kind === "section" ? `#${target.id}` : "#chart");

  return (
    <>
      <div
        ref={barRef}
        className={`${styles.navigation} sticky z-30 bg-canvas/90 backdrop-blur`}
      >
        <nav aria-label={n.label} className="mx-auto flex h-12 max-w-[1680px] items-center gap-2">
          {/* Phones: where you are, and the menu. */}
          <p className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium text-fg md:hidden">
            <CurrentIcon aria-hidden className="size-4 shrink-0 text-fg-3" />
            <span className="truncate">{n.categories[current]}</span>
          </p>
          {/* Plans: the user's tier and a way to the pricing page (right end of the bar on desktop). */}
          <Link
            href="/pricing"
            className={cn(
              "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors md:order-last md:ml-auto",
              tier === "premium" ? "border-info/40 text-info hover:bg-info/10" : "border-line-strong text-fg-2 hover:text-fg",
            )}
          >
            <Gem aria-hidden className="size-3.5" />
            {tier === "premium" ? t.tier.premium : tier === "free" ? `${t.tier.free} · ${t.tier.plansLink}` : t.tier.plansLink}
          </Link>
          <button
            ref={menuButtonRef}
            type="button"
            onClick={() => setOpen(true)}
            aria-expanded={open}
            aria-controls={drawerId}
            aria-label={n.open}
            className="inline-flex size-11 items-center justify-center rounded-md text-fg-2 transition-colors hover:bg-raised hover:text-fg md:hidden"
          >
            <Menu aria-hidden className="size-5" />
          </button>

          {/* Desktop: the categories as a bar. */}
          <ul className="hidden items-center gap-1 md:flex">
            {CATEGORIES.map(({ key, icon: Icon }) => {
              const target = firstTarget(key);
              const here = current === key;
              return (
                <li key={key}>
                  <a
                    href={href(target)}
                    aria-current={here ? "location" : undefined}
                    onClick={(e) => {
                      e.preventDefault();
                      go(target);
                    }}
                    className={cn(
                      "relative inline-flex h-12 items-center gap-2 px-3 text-sm transition-colors after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:transition-colors motion-reduce:transition-none",
                      here ? "font-medium text-fg after:bg-fg" : "text-fg-3 after:bg-transparent hover:text-fg-2",
                    )}
                  >
                    <Icon aria-hidden className="size-4" />
                    {n.categories[key]}
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>

      {/* The drawer: above every popover (the alert panel and tips are z-50). */}
      {createPortal(
        <div className={cn("fixed inset-0 z-[60] md:hidden", !open && "pointer-events-none")} inert={!open}>
          {/* Tapping outside the drawer closes it. */}
          <div
            aria-hidden
            onClick={() => close(true)}
            className={cn("motion-scrim absolute inset-0 bg-black/60 transition-opacity duration-200 motion-reduce:transition-none", open ? "opacity-100" : "opacity-0")}
          />
          <div
            ref={drawerRef}
            id={drawerId}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className={cn(
              "motion-drawer absolute inset-y-0 right-0 flex w-[min(20rem,85vw)] flex-col border-l border-line bg-panel shadow-2xl transition-transform duration-200 ease-out motion-reduce:transition-none",
              open ? "translate-x-0" : "translate-x-full",
            )}
            style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}
          >
            <div className="flex h-14 items-center justify-between border-b border-line px-4">
              <h2 id={titleId} className="text-sm font-semibold text-fg">
                {n.title}
              </h2>
              <button
                type="button"
                onClick={() => close(true)}
                aria-label={n.close}
                className="inline-flex size-11 items-center justify-center rounded-md text-fg-2 hover:bg-raised hover:text-fg"
              >
                <X aria-hidden className="size-5" />
              </button>
            </div>
            <nav aria-label={n.label} className="flex-1 overflow-y-auto overscroll-contain px-2 py-3">
              {CATEGORIES.map(({ key, icon: Icon, links }) => (
                <section key={key} aria-labelledby={`${drawerId}-${key}`} className="mb-3">
                  <h3
                    id={`${drawerId}-${key}`}
                    className={cn(
                      "flex items-center gap-2 px-3 pt-1 pb-1.5 text-2xs font-semibold tracking-wide uppercase",
                      current === key ? "text-fg" : "text-fg-3",
                    )}
                  >
                    <Icon aria-hidden className="size-3.5" />
                    {n.categories[key]}
                  </h3>
                  <ul>
                    {links.map(({ key: link, target }) => (
                      <li key={link}>
                        <a
                          href={href(target)}
                          onClick={(e) => {
                            e.preventDefault();
                            pick(target);
                          }}
                          className="flex min-h-11 items-center rounded-md px-3 text-sm text-fg-2 transition-colors hover:bg-raised hover:text-fg"
                        >
                          {target.kind === "alerts" && !alertsAvailable ? n.links.signInAlerts : n.links[link]}
                        </a>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </nav>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
