"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { useIsDesktop } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/cn";

interface PanelProps {
  id: string;
  title: React.ReactNode;
  /** Right-aligned context: timeframe, timestamp or a control. */
  meta?: React.ReactNode;
  className?: string;
  /** Replaces the default body padding rather than adding to it. */
  bodyClassName?: string;
  /**
   * On phones and tablets (below `lg`), start collapsed: the title becomes a
   * button that opens the body. Desktop always shows the body.
   */
  collapsible?: boolean;
  children: React.ReactNode;
}

/**
 * One tile of the terminal grid. Panels sit edge to edge, separated by
 * the 1px gap of the parent grid rather than by their own borders.
 */
export function Panel({ id, title, meta, className, bodyClassName, collapsible = false, children }: PanelProps) {
  const desktop = useIsDesktop();
  const [open, setOpen] = useState(false);
  const toggles = collapsible && !desktop;
  const showBody = !toggles || open;

  return (
    <section aria-labelledby={id} className={cn("motion-panel flex min-w-0 flex-col bg-panel", className)}>
      <header
        className={cn(
          "flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 pt-3.5 pb-3 sm:px-5",
          toggles && !open && "pb-3.5",
        )}
      >
        <h2 id={id} className="text-sm font-semibold tracking-[-0.005em] text-fg">
          {toggles ? (
            // The whole title is the tap target (at least 44px tall with the header padding).
            <button
              type="button"
              aria-expanded={open}
              aria-controls={`${id}-body`}
              onClick={() => setOpen((o) => !o)}
              className="-my-2 flex items-center gap-2 py-2 text-left"
            >
              <ChevronDown
                aria-hidden
                className={cn("size-4 shrink-0 text-fg-3 transition-transform motion-reduce:transition-none", !open && "-rotate-90")}
              />
              {title}
            </button>
          ) : (
            title
          )}
        </h2>
        {meta && <div className="flex items-center gap-3 text-xs text-fg-3">{meta}</div>}
      </header>
      {showBody && (
        <div id={`${id}-body`} className={cn("flex-1", bodyClassName ?? "px-4 pb-5 sm:px-5")}>
          {children}
        </div>
      )}
    </section>
  );
}
