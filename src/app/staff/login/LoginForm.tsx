"use client";
import { useActionState } from "react";
import { login } from "@/lib/actions";
export default function LoginForm() {
  const [state, action, pending] = useActionState(login, {} as { error?: string });
  return (
    <form action={action}>
      <label className="f" htmlFor="role">I am</label>
      <select id="role" name="role" defaultValue="gate">
        <option value="gate">Gate / Security</option>
        <option value="service">Service (chairs, food, bar)</option>
        <option value="admin">Admin (Mrs Dibbs)</option>
      </select>
      <label className="f" htmlFor="pw">Password</label>
      <input id="pw" type="password" name="password" required autoComplete="current-password" />
      {state?.error && <div className="err" role="alert">{state.error}</div>}
      <button className="btn sea block" style={{ marginTop: "1rem" }} disabled={pending}>Sign in</button>
    </form>
  );
}
