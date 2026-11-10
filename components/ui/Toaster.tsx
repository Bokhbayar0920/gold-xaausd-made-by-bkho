"use client";

/**
 * Small toast notifications: `toast({ kind, title, body })` from anywhere, shown by the one
 * <Toaster /> in the root layout. Bottom of the screen (above the phone's home bar), newest
 * last, dismissed after 5 s (errors 8 s) or by tapping ✕. Errors are announced assertively.
 */
import { CircleCheck, CircleX, Info, X } from "lucide-react";
import { useSyncExternalStore } from "react";
import { cn } from "@/lib/cn";

export interface ToastInput {
  kind: "success" | "error" | "info";
  title: string;
  body?: string;
}
interface Toast extends ToastInput {
  id: number;
}

let toasts: Toast[] = [];
let nextId = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function dismissToast(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

export function toast(input: ToastInput): number {
  const id = ++nextId;
  toasts = [...toasts.slice(-3), { ...input, id }]; // at most 4 on screen
  emit();
  window.setTimeout(() => dismissToast(id), input.kind === "error" ? 8000 : 5000);
  return id;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const EMPTY: Toast[] = [];

const STYLE = {
  success: { Icon: CircleCheck, box: "border-bull/40", icon: "text-bull" },
  error: { Icon: CircleX, box: "border-bear/50", icon: "text-bear" },
  info: { Icon: Info, box: "border-info/40", icon: "text-info" },
} as const;

export function Toaster() {
  const list = useSyncExternalStore(subscribe, () => toasts, () => EMPTY);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-center gap-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      {list.map((t) => {
        const s = STYLE[t.kind];
        return (
          <div
            key={t.id}
            role={t.kind === "error" ? "alert" : "status"}
            className={cn("pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-lg border bg-raised px-3.5 py-3 text-sm shadow-lg shadow-black/40", s.box)}
          >
            <s.Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", s.icon)} />
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-fg">{t.title}</p>
              {t.body && <p className="mt-0.5 text-xs leading-relaxed break-words text-fg-2">{t.body}</p>}
            </div>
            <button type="button" onClick={() => dismissToast(t.id)} aria-label="Dismiss" className="-m-1 rounded p-1 text-fg-3 hover:text-fg">
              <X aria-hidden className="size-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
