"use client";
import { useActionState, useEffect, useRef } from "react";
import type { ActionResult } from "@/server/session";

type Action = (prev: ActionResult<unknown> | undefined, form: FormData) => Promise<ActionResult<unknown>>;

/**
 * A form wired to a server action that shows the error or success message under it.
 * `confirm` asks "are you sure?" first (SRS 4.1: confirm before deleting, returns and restore).
 */
export default function ActionForm({
  action,
  children,
  submitLabel = "Save",
  className = "",
  confirm,
  resetOnSuccess = false,
  danger = false,
  inline = false,
}: {
  action: Action;
  children?: React.ReactNode;
  submitLabel?: string;
  className?: string;
  confirm?: string;
  resetOnSuccess?: boolean;
  danger?: boolean;
  inline?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok && resetOnSuccess) ref.current?.reset();
  }, [state, resetOnSuccess]);
  return (
    <form
      ref={ref}
      action={formAction}
      className={className}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      {children}
      <div className={inline ? "inline-flex items-center gap-2" : "mt-3 flex items-center gap-3"}>
        <button className={`btn ${danger ? "btn-danger" : "btn-primary"} ${inline ? "btn-sm" : ""}`} disabled={pending}>
          {pending ? "Saving…" : submitLabel}
        </button>
        {state && !state.ok && <span className="text-sm text-red-700">{state.error}</span>}
        {state?.ok && state.message && <span className="text-sm text-green-700">{state.message}</span>}
      </div>
    </form>
  );
}
