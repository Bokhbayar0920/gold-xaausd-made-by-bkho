import { cn } from "@/lib/cn";

interface PanelProps {
  id: string;
  title: React.ReactNode;
  /** Right-aligned context: timeframe, timestamp or a control. */
  meta?: React.ReactNode;
  className?: string;
  /** Replaces the default body padding rather than adding to it. */
  bodyClassName?: string;
  children: React.ReactNode;
}

/**
 * One tile of the terminal grid. Panels sit edge to edge, separated by
 * the 1px gap of the parent grid rather than by their own borders.
 */
export function Panel({ id, title, meta, className, bodyClassName, children }: PanelProps) {
  return (
    <section aria-labelledby={id} className={cn("flex min-w-0 flex-col bg-panel", className)}>
      <header className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 pt-3.5 pb-3 sm:px-5">
        <h2 id={id} className="text-sm font-semibold tracking-[-0.005em] text-fg">
          {title}
        </h2>
        {meta && <div className="flex items-center gap-3 text-xs text-fg-3">{meta}</div>}
      </header>
      <div className={cn("flex-1", bodyClassName ?? "px-4 pb-5 sm:px-5")}>{children}</div>
    </section>
  );
}
