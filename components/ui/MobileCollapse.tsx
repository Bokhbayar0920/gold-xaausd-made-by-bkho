"use client";

import { ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { useIsDesktop } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/cn";

/**
 * Secondary detail that is always shown on desktop but folded behind a
 * "Show …" toggle on phones, where vertical space is scarce.
 */
export function MobileCollapse({
  label,
  children,
  className,
  toggleClassName,
}: {
  /** Toggle text on small screens, e.g. "Compare with the better entry". */
  label: string;
  children: React.ReactNode;
  className?: string;
  /** Extra classes for the toggle button (e.g. padding to line up with a card's content). */
  toggleClassName?: string;
}) {
  const desktop = useIsDesktop();
  const [open, setOpen] = useState(false);
  const id = useId();
  if (desktop) return <div className={className}>{children}</div>;

  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className={cn("flex min-h-11 w-full items-center gap-1 text-left text-xs text-fg-2 hover:text-fg", toggleClassName)}
      >
        <ChevronRight
          aria-hidden
          className={cn("size-3.5 transition-transform motion-reduce:transition-none", open && "rotate-90")}
        />
        {label}
      </button>
      {open && <div id={id}>{children}</div>}
    </div>
  );
}
