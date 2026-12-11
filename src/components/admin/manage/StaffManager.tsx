"use client";

import { useRef, useState } from "react";
import type { Role } from "@prisma/client";
import { ROLE_LABELS } from "@/lib/roles";
import { ErrorBox, OkBox, useAdminAction } from "./client";

export type StaffRow = { id: string; email: string; name: string; role: Role; outletId: string | null; outletName: string | null; active: boolean };
type Outlet = { id: string; name: string };

const OUTLET_ROLES: Role[] = ["outlet_manager", "outlet_staff"];
const input = "w-full border-[3px] border-ink bg-white px-3 py-2 text-base font-semibold focus:outline-none focus:ring-4 focus:ring-coral/50";
const lbl = "text-xs font-extrabold uppercase tracking-wider";
const ROLE_TONE: Record<Role, string> = {
  super_admin: "bg-coral text-white",
  admin: "bg-teal text-white",
  outlet_manager: "bg-sun text-ink",
  gate_staff: "bg-turquoise text-ink",
  outlet_staff: "bg-white text-ink",
};

function RoleOutletFields({ role, setRole, outletId, setOutletId, roles, outlets, lockRole }: { role: Role; setRole: (r: Role) => void; outletId: string; setOutletId: (s: string) => void; roles: Role[]; outlets: Outlet[]; lockRole?: boolean }) {
  return (
    <>
      <label className="flex flex-col gap-1">
        <span className={lbl}>Role</span>
        <select value={role} disabled={lockRole} onChange={(e) => setRole(e.target.value as Role)} className={input}>
          {roles.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
      </label>
      {OUTLET_ROLES.includes(role) && (
        <label className="flex flex-col gap-1">
          <span className={lbl}>Outlet (required)</span>
          <select required value={outletId} onChange={(e) => setOutletId(e.target.value)} className={input}>
            <option value="">Choose…</option>
            {outlets.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}

function CreateStaff({ roles, outlets }: { roles: Role[]; outlets: Outlet[] }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>(roles.includes("outlet_staff") ? "outlet_staff" : roles[0]);
  const [outletId, setOutletId] = useState("");
  const [password, setPassword] = useState("");
  const [ok, setOk] = useState<string | null>(null);
  const { run, busy, error } = useAdminAction();
  return (
    <form
      className="poster-card grid gap-3 bg-sun p-4 sm:grid-cols-2 lg:grid-cols-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setOk(null);
        const r = await run("/api/admin/staff", { email, name, role, outletId: OUTLET_ROLES.includes(role) ? outletId || null : null, password });
        if (r) {
          setOk(`${name} can now sign in as ${email.trim().toLowerCase()}.`);
          setEmail("");
          setName("");
          setPassword("");
        }
      }}
    >
      <h2 className="font-display text-3xl sm:col-span-2 lg:col-span-3">Add staff member</h2>
      <label className="flex flex-col gap-1">
        <span className={lbl}>Name</span>
        <input required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className={input} autoComplete="off" />
      </label>
      <label className="flex flex-col gap-1">
        <span className={lbl}>Email (login)</span>
        <input required type="email" maxLength={120} value={email} onChange={(e) => setEmail(e.target.value)} className={input} autoComplete="off" />
      </label>
      <label className="flex flex-col gap-1">
        <span className={lbl}>Temporary password (min 8)</span>
        <input required type="password" minLength={8} maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} className={input} autoComplete="new-password" />
      </label>
      <RoleOutletFields role={role} setRole={setRole} outletId={outletId} setOutletId={setOutletId} roles={roles} outlets={outlets} />
      <div className="flex items-end">
        <button type="submit" disabled={busy} className="poster-btn w-full bg-ink text-sun">
          {busy ? "Saving…" : "Create login"}
        </button>
      </div>
      <div className="sm:col-span-2 lg:col-span-3">
        <ErrorBox error={error} />
        {ok && <OkBox>{ok}</OkBox>}
      </div>
    </form>
  );
}

function EditStaff({ row, roles, outlets, self }: { row: StaffRow; roles: Role[]; outlets: Outlet[]; self: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(row.name);
  const [role, setRole] = useState<Role>(row.role);
  const [outletId, setOutletId] = useState(row.outletId ?? "");
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const { run, busy, error, setError } = useAdminAction<{ changed: boolean; endsOwnSession: boolean }>();
  const roleChoices = roles.includes(row.role) ? roles : [row.role, ...roles];

  async function save(body: Record<string, unknown>, okMsg: string) {
    setMsg(null);
    const r = await run(`/api/admin/staff/${row.id}`, body);
    if (r) {
      if (r.endsOwnSession) {
        window.location.href = "/staff/login";
        return;
      }
      setMsg(r.changed ? okMsg : "No changes.");
      setPassword("");
      setCurrentPassword("");
    }
  }

  return (
    <>
      <button type="button" className="border-2 border-ink bg-sun px-3 py-1.5 text-sm font-extrabold uppercase" onClick={() => { setError(null); setMsg(null); ref.current?.showModal(); }}>
        Edit
      </button>
      <dialog ref={ref} aria-label={`Edit ${row.name}`} className="m-auto w-[min(94vw,34rem)] text-left font-normal normal-case border-[3px] border-ink bg-sand p-0 shadow-[8px_8px_0_#0a0a0a] backdrop:bg-ink/60">
        <div className="flex flex-col gap-4 p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-3xl">{row.name}</h2>
              <p className="text-sm font-semibold">{row.email}</p>
            </div>
            <button type="button" className="border-2 border-ink bg-white px-3 py-1 font-extrabold" onClick={() => ref.current?.close()} aria-label="Close">
              ✕
            </button>
          </div>

          <form
            className="grid gap-3 border-[3px] border-ink bg-white p-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              save({ name, role, outletId: OUTLET_ROLES.includes(role) ? outletId || null : null }, "Saved. Role/outlet changes sign the person out everywhere.");
            }}
          >
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className={lbl}>Name</span>
              <input required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className={input} />
            </label>
            <RoleOutletFields role={role} setRole={setRole} outletId={outletId} setOutletId={setOutletId} roles={roleChoices} outlets={outlets} lockRole={self} />
            {self && <p className="text-xs font-bold sm:col-span-2">You can&apos;t change your own role or outlet.</p>}
            <button type="submit" disabled={busy} className="poster-btn bg-ink text-sun sm:col-span-2">
              Save details
            </button>
          </form>

          <form
            className="flex flex-col gap-2 border-[3px] border-ink bg-white p-3"
            onSubmit={(e) => {
              e.preventDefault();
              save(self ? { password, currentPassword } : { password }, "Password reset. They have been signed out everywhere.");
            }}
          >
            {self && (
              <label className="flex flex-col gap-1">
                <span className={lbl}>Your current password</span>
                <input type="password" required maxLength={200} value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className={input} autoComplete="current-password" />
              </label>
            )}
            <label className="flex flex-col gap-1">
              <span className={lbl}>{self ? "New password (min 8)" : "Reset password (min 8)"}</span>
              <input type="password" required minLength={8} maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} className={input} autoComplete="new-password" />
            </label>
            <button type="submit" disabled={busy || password.length < 8} className="poster-btn bg-turquoise text-ink">
              Reset password
            </button>
          </form>

          {!self && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-[3px] border-ink bg-white p-3">
              <p className="text-sm font-bold">{row.active ? "Deactivating signs them out immediately." : "This login is deactivated."}</p>
              {row.active ? (
                <button type="button" disabled={busy} className="poster-btn bg-coral text-white" onClick={() => save({ active: false }, "Deactivated and signed out.")}>
                  Deactivate
                </button>
              ) : (
                <button type="button" disabled={busy} className="poster-btn bg-turquoise text-ink" onClick={() => save({ active: true }, "Reactivated.")}>
                  Reactivate
                </button>
              )}
            </div>
          )}
          <ErrorBox error={error} />
          {msg && <OkBox>{msg}</OkBox>}
        </div>
      </dialog>
    </>
  );
}

export function StaffManager({ rows, outlets, meId, myRole, manageable }: { rows: StaffRow[]; outlets: Outlet[]; meId: string; myRole: Role; manageable: Role[] }) {
  const [filter, setFilter] = useState("");
  const f = filter.trim().toLowerCase();
  const shown = f ? rows.filter((r) => `${r.name} ${r.email} ${ROLE_LABELS[r.role]} ${r.outletName ?? ""}`.toLowerCase().includes(f)) : rows;
  return (
    <div className="flex flex-col gap-6">
      <CreateStaff roles={manageable} outlets={outlets} />
      {myRole === "admin" && <p className="text-sm font-bold">As an admin you can manage outlet managers, gate staff and outlet staff. Only the super admin can add or change admins.</p>}
      <label className="flex max-w-md flex-col gap-1">
        <span className={lbl}>Filter staff</span>
        <input value={filter} onChange={(e) => setFilter(e.target.value)} className={input} placeholder="name, email, role, outlet" />
      </label>
      <div className="poster-card overflow-x-auto bg-white">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="bg-ink text-sand">
            <tr>
              {["Name", "Email", "Role", "Outlet", "Status", ""].map((h) => (
                <th key={h} scope="col" className="px-3 py-2 font-display text-lg font-normal tracking-wide">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const self = r.id === meId;
              const canEdit = self || manageable.includes(r.role);
              return (
                <tr key={r.id} className={`border-b-2 border-ink/15 ${r.active ? "" : "bg-sand/60 text-ink/60"}`}>
                  <td className="px-3 py-2 font-bold">
                    {r.name} {self && <span className="ml-1 border-2 border-ink bg-sun px-1 text-[10px] font-extrabold uppercase">You</span>}
                  </td>
                  <td className="px-3 py-2">{r.email}</td>
                  <td className="px-3 py-2">
                    <span className={`border-2 border-ink px-2 py-0.5 text-xs font-extrabold uppercase ${ROLE_TONE[r.role]}`}>{ROLE_LABELS[r.role]}</span>
                  </td>
                  <td className="px-3 py-2">{r.outletName ?? "—"}</td>
                  <td className="px-3 py-2">
                    <span className={`border-2 border-ink px-2 py-0.5 text-xs font-extrabold uppercase ${r.active ? "bg-turquoise" : "bg-ink text-white"}`}>{r.active ? "Active" : "Inactive"}</span>
                  </td>
                  <td className="px-3 py-2 text-right">{canEdit ? <EditStaff row={r} roles={manageable} outlets={outlets} self={self} /> : <span className="text-xs font-bold text-ink/50">Super admin only</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
