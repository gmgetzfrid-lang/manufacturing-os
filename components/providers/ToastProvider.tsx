"use client";

import React, { createContext, useContext, useState, useCallback, ReactNode } from "react";
import { X, CheckCircle, AlertCircle, Info, Bell } from "lucide-react";
import { CornerPortal } from "@/components/ui/CornerDock";

export type ToastType = "success" | "error" | "info" | "warning";

interface Toast {
  id: string;
  type: ToastType;
  title: string;
  message?: string;
  duration?: number;
  /** A notice pop-up: the title stops at two lines and the message at three
   *  (the whole notice is on the bell). An error or a result stays whole. */
  clamp?: boolean;
  /** One button on the toast, such as Undo: it runs, then the toast closes. */
  action?: { label: string; onClick: () => void };
}

interface ToastContextValue {
  showToast: (props: Omit<Toast, "id">) => void;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return context;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  // Declared before showToast so it can be referenced from the timeout without
  // a use-before-declaration; useCallback keeps the reference stable.
  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(({ type, title, message, duration = 5000, action, clamp }: Omit<Toast, "id">) => {
    const id = Math.random().toString(36).substring(2, 9);
    setToasts((prev) => [...prev, { id, type, title, message, duration, action, clamp }]);

    if (duration > 0) {
      setTimeout(() => {
        removeToast(id);
      }, duration);
    }
  }, [removeToast]);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      
      {/* Toast Container — stacks with the other corner widgets in the
          shared dock; falls back to its own corner on public pages. The list
          is a live region, so a screen reader says a toast when it arrives.
          Under 400 px the toast's button goes on a line of its own, so the
          words keep the width. */}
      <CornerPortal>
      <div role="status" aria-live="polite" aria-atomic="false" className="flex flex-col gap-2 pointer-events-none">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className="
 pointer-events-auto w-80 max-w-full p-4 rounded-xl shadow-lg border animate-in slide-in-from-right-full fade-in duration-300
              flex items-start gap-3 max-[399px]:flex-wrap bg-[var(--color-surface)] border-[var(--color-border)] text-[var(--color-text)]
            "
          >
            <div className={`mt-0.5 shrink-0 
              ${toast.type === "success" ? "text-[var(--state-released-text)]" : ""}
              ${toast.type === "error" ? "text-[var(--state-overdue-text)]" : ""}
              ${toast.type === "info" ? "text-[var(--color-text)]" : ""}
              ${toast.type === "warning" ? "text-[var(--state-held-text)]" : ""}
            `}>
              {toast.type === "success" && <CheckCircle className="w-5 h-5" />}
              {toast.type === "error" && <AlertCircle className="w-5 h-5" />}
              {toast.type === "info" && <Info className="w-5 h-5" />}
              {toast.type === "warning" && <Bell className="w-5 h-5" />}
            </div>
            
            <div className="flex-1 min-w-0">
              <h4 className={`text-body font-medium text-[var(--color-text)] break-words ${toast.clamp ? "line-clamp-2" : ""}`}>
                {toast.title}
              </h4>
              {toast.message && (
                <p className={`text-caption text-[var(--color-text-muted)] mt-1 leading-relaxed break-words ${toast.clamp ? "line-clamp-3" : ""}`}>
                  {toast.message}
                </p>
              )}
            </div>

            {toast.action && (
              <button
                type="button"
                onClick={() => { toast.action?.onClick(); removeToast(toast.id); }}
                className="shrink-0 max-[399px]:order-last max-[399px]:basis-full max-[399px]:text-right -my-1 h-9 pointer-coarse:h-11 px-3 rounded-lg text-body font-semibold text-[var(--color-link)] hover:bg-[var(--color-surface-2)] transition-colors"
              >
                {toast.action.label}
              </button>
            )}
            <button
              type="button"
              aria-label="Close"
              onClick={() => removeToast(toast.id)}
              className="shrink-0 -m-1.5 p-1.5 pointer-coarse:-m-[14px] pointer-coarse:p-[14px] rounded-lg text-[var(--color-text-faint)] hover:text-[var(--color-text)] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
      </CornerPortal>
    </ToastContext.Provider>
  );
}
