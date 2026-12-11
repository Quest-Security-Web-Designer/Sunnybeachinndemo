"use client";

import { clearGateCacheForSignOut } from "./gate-offline";

/** Sign-out form for the staff/admin shells. Clears the gate tablet's cached guest list before posting. */
export function SignOutButton({ className }: { className: string }) {
  return (
    <form action="/api/auth/logout" method="post" onSubmit={() => clearGateCacheForSignOut()}>
      <button className={className}>Sign out</button>
    </form>
  );
}
