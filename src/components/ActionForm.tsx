"use client";

import { useActionState } from "react";
import type { ActionResult } from "@/app/actions";

/** A form whose server action returns {ok, message}; shows the result right under the form. */
export function ActionForm({
  action,
  children,
  className = "",
  submitLabel,
  pendingLabel = "Working…",
  submitClass = "btn-primary",
  encType,
}: {
  action: (prev: ActionResult | null, form: FormData) => Promise<ActionResult>;
  children?: React.ReactNode;
  className?: string;
  submitLabel: string;
  pendingLabel?: string;
  submitClass?: string;
  encType?: string;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className={className} encType={encType}>
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={submitClass}>
          {pending ? pendingLabel : submitLabel}
        </button>
        {state && (
          <p role="status" className={`text-sm ${state.ok ? "text-emerald-700" : "text-red-700"}`}>
            {state.message}
          </p>
        )}
      </div>
    </form>
  );
}
