"use client";
import { useActionState } from "react";
import { loginAction } from "./actions";

export default function LoginForm({ counters, remembered }: { counters: { id: number; name: string }[]; remembered: string }) {
  const [state, action, pending] = useActionState(loginAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <div>
        <label className="label" htmlFor="username">Username</label>
        <input id="username" name="username" className="input" autoFocus autoComplete="username" required />
      </div>
      <div>
        <label className="label" htmlFor="password">Password</label>
        <input id="password" name="password" type="password" className="input" autoComplete="current-password" required />
      </div>
      <div>
        <label className="label" htmlFor="counterId">This computer is</label>
        <select id="counterId" name="counterId" className="input" defaultValue={remembered}>
          <option value="">Back office (no billing)</option>
          {counters.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <p className="mt-1 text-xs text-slate-500">Remembered on this computer. Choose a counter to make bills.</p>
      </div>
      {state?.error && <p className="rounded bg-red-50 p-2 text-sm text-red-800">{state.error}</p>}
      <button className="btn btn-primary w-full" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</button>
    </form>
  );
}
