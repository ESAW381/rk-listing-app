"use client";

import { useActionState } from "react";
import { login } from "@/app/actions";

export function LoginForm({ members }: { members: string[] }) {
  const [state, action, pending] = useActionState(login, null);
  return (
    <form action={action} className="mt-5 space-y-4">
      <label className="block text-sm">
        <span className="text-zinc-700">Your name</span>
        {/* the server echoes the chosen name back, so a wrong password doesn't make you pick it again */}
        <select key={state?.member ?? ""} name="member" className="input mt-1 w-full" defaultValue={state?.member ?? ""} required>
          <option value="" disabled>Choose…</option>
          {members.map((m) => <option key={m}>{m}</option>)}
        </select>
      </label>
      <label className="block text-sm">
        <span className="text-zinc-700">Team password</span>
        <input name="password" type="password" className="input mt-1 w-full" required autoComplete="current-password" />
      </label>
      {state && !state.ok && <p role="alert" className="text-sm text-red-700">{state.message}</p>}
      <button type="submit" className="btn-primary w-full justify-center" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</button>
    </form>
  );
}
