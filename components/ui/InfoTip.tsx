"use client";

/**
 * A small (?) next to a term. Hover or keyboard focus shows a one-sentence
 * explanation; a tap toggles it on touch screens; Escape closes it.
 *
 * The bubble is portalled to <body> with fixed positioning, because the
 * dashboard grid clips overflow and would cut it off at panel edges.
 */
import { CircleHelp } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/components/i18n/LanguageProvider";
import { cn } from "@/lib/cn";

const WIDTH = 256; // px, matches w-64
const GAP = 6;
const MARGIN = 8;

interface InfoTipProps {
  /** The term being explained, for the button's accessible name ("What is Conviction?"). */
  term: string;
  children: React.ReactNode;
  className?: string;
}

export function InfoTip({ term, children, className }: InfoTipProps) {
  const { t } = useI18n();
  const id = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const bubbleRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  // Pinned by a click/tap: stays open when the pointer leaves.
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    setPinned(false);
  }, []);

  // Place above the button, or below when there's no room; keep inside the viewport.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const b = buttonRef.current?.getBoundingClientRect();
      const height = bubbleRef.current?.offsetHeight ?? 0;
      if (!b) return;
      const left = Math.min(Math.max(MARGIN, b.left + b.width / 2 - WIDTH / 2), window.innerWidth - WIDTH - MARGIN);
      const above = b.top - GAP - height;
      setPos({ left, top: above >= MARGIN ? above : b.bottom + GAP });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  // Escape, or a tap anywhere else, closes it.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    const onDown = (e: PointerEvent) => {
      if (!buttonRef.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open, close]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={t.tip.label(term)}
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => !pinned && setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => !pinned && setOpen(false)}
        onClick={() => {
          if (pinned) return close();
          setPinned(true);
          setOpen(true);
        }}
        className={cn(
          // The icon is 14px; the ::after box widens the touch target to about 36px.
          "relative inline-grid size-4 shrink-0 place-items-center rounded-full align-middle text-fg-3 transition-colors after:absolute after:-inset-2.5 hover:text-fg focus-visible:text-fg",
          className,
        )}
      >
        <CircleHelp aria-hidden className="size-3.5" />
      </button>
      {open &&
        createPortal(
          <span
            ref={bubbleRef}
            id={id}
            role="tooltip"
            style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, width: WIDTH }}
            className="motion-popover pointer-events-none fixed z-50 rounded-md border border-line-strong bg-raised px-3 py-2 text-left text-xs leading-relaxed font-normal text-fg shadow-lg shadow-black/40"
          >
            {children}
          </span>,
          document.body,
        )}
    </>
  );
}
