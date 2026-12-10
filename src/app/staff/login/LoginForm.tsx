"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/client";

export function LoginForm({ next }: { next: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/login", { email, password });
      // Full navigation so the server layout picks up the new session cookie.
      window.location.assign(next);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Can't reach the server. Check the connection.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <div>
        <label htmlFor="email" className="block font-display text-2xl">
          Email
        </label>
        <input
          id="email"
          type="email"
          inputMode="email"
          autoComplete="username"
          autoCapitalize="none"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="mt-1 w-full border-[3px] border-ink bg-sand px-4 py-4 text-xl font-bold outline-none focus:bg-white"
          placeholder="you@demo"
        />
      </div>
      <div>
        <label htmlFor="password" className="block font-display text-2xl">
          Password
        </label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="mt-1 w-full border-[3px] border-ink bg-sand px-4 py-4 text-xl font-bold outline-none focus:bg-white"
        />
      </div>
      {error && (
        <p role="alert" className="border-[3px] border-ink bg-coral px-4 py-3 font-bold text-white">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy || !email || !password} className="poster-btn w-full bg-teal py-4 text-3xl text-white">
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
