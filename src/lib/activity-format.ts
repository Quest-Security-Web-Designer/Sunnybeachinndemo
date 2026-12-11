import type { Prisma } from "@prisma/client";
import { formatJmd, formatUsdCents } from "./money";
import { PASS_NAMES } from "./passes";
import { ROLE_LABELS } from "./roles";
import { formatHhmm, formatJmDate, formatJmDateTime, formatJmTime, isDateString } from "./time";

/**
 * Human one-liners for the activity log's JSON `details` column (page + CSV).
 * Pure: no DB access. Pass `outlets` (id -> name) so outlet changes can be named.
 * Guarantees: no "[object Object]", no raw JSON, no ISO timestamps, no internal ids.
 */
export type DetailsContext = { outlets?: Record<string, string> };

type Obj = Record<string, unknown>;

const SETTINGS_LABELS: Record<string, string> = {
  familyPassPriceJmd: "Family Pass price",
  familyPassCredits: "Family Pass credits",
  dayPassPriceJmd: "Single Day Pass price",
  dayPassCredits: "Single Day Pass credits",
  beachAdultPriceJmd: "Beach Entry (12+) price",
  beachChildPriceJmd: "Beach Entry (under 12) price",
  dailyCapacity: "Daily capacity",
  creditExpiryTime: "Credit expiry time",
  usdToJmdRate: "USD to JMD rate",
  enabledProviders: "Online payments",
  holdMinutes: "Hold minutes",
  bookingWindowDays: "Booking window (days)",
};

const MENU_LABELS: Record<string, string> = {
  name: "Name",
  category: "Category",
  description: "Description",
  priceJmd: "Price",
  priceUsdCents: "US price",
  is18Plus: "18+",
  active: "On menu",
  sortOrder: "Order",
};

const PROVIDER_LABELS: Record<string, string> = { lynk: "Lynk", wipay: "WiPay", comp: "Comp", offline: "Offline", card: "Card", cash: "Cash" };

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-JM")} ${n === 1 ? one : many}`;

/** "lateSync" -> "Late sync" */
export function humanKey(k: string): string {
  const s = k
    .replace(/Jmd$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .toLowerCase()
    .trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Friendly tablet label for a device id (never the raw id). */
export function deviceLabel(id: string | null | undefined): string {
  if (!id) return "";
  const tail = id.replace(/[^a-z0-9]/gi, "").slice(-4).toUpperCase();
  return tail ? `Tablet ${tail}` : "Tablet";
}

/** Any scalar, formatted for people: ISO instants in Jamaica time, dates spelled out, booleans yes/no. */
export function humanValue(v: unknown, key = ""): string {
  if (v == null || v === "") return "—";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "number") return /Jmd$|amount|price|credits/i.test(key) ? formatJmd(v) : v.toLocaleString("en-JM");
  if (typeof v === "string") {
    if (ISO_RE.test(v)) {
      const d = new Date(v);
      if (!Number.isNaN(d.getTime())) return formatJmDateTime(d);
    }
    if (isDateString(v)) return formatJmDate(v, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
    return v;
  }
  if (Array.isArray(v)) return v.map((x) => (isObj(x) ? nameOf(x) : humanValue(x))).filter(Boolean).join(", ");
  if (isObj(v)) return genericObject(v);
  return String(v);
}

/** Best display name for an object inside an array. */
function nameOf(o: Obj): string {
  const n = str(o.name) ?? str(o.label) ?? str(o.title) ?? str(o.email) ?? str(o.ref);
  if (n) return n;
  return genericObject(o);
}

/** {from, to} -> "a → b"; other objects -> "Key value · Key value", ids dropped. */
function genericObject(o: Obj, depth = 0): string {
  if ("from" in o && "to" in o && Object.keys(o).length === 2) return `${humanValue(o.from)} → ${humanValue(o.to)}`;
  const parts: string[] = [];
  for (const [k, v] of Object.entries(o)) {
    if (v == null || v === "" || /Id$|^id$/.test(k)) continue;
    if (isObj(v) && depth < 2) {
      const inner = genericObject(v, depth + 1);
      if (inner) parts.push(`${humanKey(k)} ${inner}`);
    } else if (v === true) parts.push(humanKey(k));
    else if (v === false) continue;
    else parts.push(`${humanKey(k)} ${humanValue(v, k)}`);
  }
  return parts.join(", ");
}

function settingValue(k: string, v: unknown): string {
  if (v == null) return "—";
  if (k === "creditExpiryTime" && typeof v === "string" && /^\d{2}:\d{2}$/.test(v)) return formatHhmm(v);
  if (k === "enabledProviders" && Array.isArray(v)) return v.length ? v.map((p) => PROVIDER_LABELS[String(p)] ?? String(p)).join(" + ") : "none";
  if (k === "holdMinutes" && typeof v === "number") return `${v} min`;
  if (/PriceJmd$|Credits$/.test(k) && typeof v === "number") return formatJmd(v);
  if (k === "usdToJmdRate" && typeof v === "number") return `J$${v}/US$`;
  return humanValue(v, k);
}

function formatSettings(d: Obj): string[] {
  const before = isObj(d.before) ? d.before : {};
  const after = isObj(d.after) ? d.after : {};
  const keys = Object.keys(after);
  if (keys.length === 0) return ["No changes"];
  return keys.map((k) => `${SETTINGS_LABELS[k] ?? humanKey(k)} ${settingValue(k, before[k])} → ${settingValue(k, after[k])}`);
}

function roleName(v: unknown): string {
  return typeof v === "string" ? ROLE_LABELS[v as keyof typeof ROLE_LABELS] ?? humanKey(v) : "—";
}

function outletName(v: unknown, ctx: DetailsContext): string {
  if (v == null) return "none";
  return (typeof v === "string" && ctx.outlets?.[v]) || "another outlet";
}

function formatStaffUpdate(d: Obj, ctx: DetailsContext): string[] {
  const parts: string[] = [];
  const who = str(d.email);
  const ch = isObj(d.changes) ? d.changes : {};
  for (const [k, v] of Object.entries(ch)) {
    const c = isObj(v) ? v : {};
    if (k === "name") parts.push(`Name ${humanValue(c.from)} → ${humanValue(c.to)}`);
    else if (k === "role") parts.push(`Role ${roleName(c.from)} → ${roleName(c.to)}`);
    else if (k === "outletId") parts.push(`Outlet ${outletName(c.from, ctx)} → ${outletName(c.to, ctx)}`);
    else if (k === "active") parts.push(c.to ? "Reactivated" : "Deactivated");
    else if (k === "passwordReset") parts.push("Password reset");
    else if (isObj(v)) parts.push(`${humanKey(k)} ${genericObject(v)}`);
    else parts.push(`${humanKey(k)} ${humanValue(v, k)}`);
  }
  if (parts.length === 0) parts.push("No changes");
  return who ? [`${who}: ${parts.join(", ")}`] : parts;
}

function menuValue(k: string, v: unknown): string {
  if (k === "priceJmd" && typeof v === "number") return formatJmd(v);
  if (k === "priceUsdCents") return v == null ? "none" : formatUsdCents(Number(v));
  return humanValue(v, k);
}

function formatMenu(d: Obj): string[] {
  const name = str(d.name) ?? "item";
  switch (d.op) {
    case "create":
      return [`Added ${name}${num(d.priceJmd) != null ? ` · ${formatJmd(num(d.priceJmd)!)}` : ""}${num(d.priceUsdCents) != null ? ` (${formatUsdCents(num(d.priceUsdCents))})` : ""}`];
    case "delete":
      return [`Removed ${name}`];
    case "update": {
      const ch = isObj(d.changes) ? d.changes : {};
      const list = Object.entries(ch).map(([k, v]) => {
        const c = isObj(v) ? v : {};
        return `${MENU_LABELS[k] ?? humanKey(k)} ${menuValue(k, c.from)} → ${menuValue(k, c.to)}`;
      });
      return [`Updated ${name}${list.length ? `: ${list.join(", ")}` : ""}`];
    }
    case "reprice_from_usd": {
      const items = Array.isArray(d.items) ? d.items.filter(isObj) : [];
      const rate = num(d.rate);
      const head = `Repriced ${plural(items.length, "item")}${rate != null ? ` at J$${rate}/US$` : ""}`;
      const sample = items.slice(0, 3).map((i) => `${str(i.name) ?? "item"} ${humanValue(i.from, "priceJmd")} → ${humanValue(i.to, "priceJmd")}`);
      return [sample.length ? `${head}: ${sample.join(", ")}${items.length > 3 ? ` +${items.length - 3} more` : ""}` : head];
    }
  }
  return [genericObject(d)];
}

function formatCheckIn(d: Obj): string[] {
  const parts: string[] = [];
  if (str(d.lateSync)) parts.push(String(d.lateSync));
  const pass = typeof d.passType === "string" ? PASS_NAMES[d.passType as keyof typeof PASS_NAMES] ?? humanKey(d.passType) : null;
  if (pass) parts.push(pass);
  const admitted = num(d.admitted);
  const headcount = num(d.headcount);
  const total = num(d.admittedTotal);
  if (admitted != null) parts.push(plural(admitted, "person", "people"));
  if (d.partial && total != null && headcount != null) parts.push(`partial: ${total} of ${headcount} in`);
  else if (d.additional && total != null && headcount != null) parts.push(`late arrivals: ${total} of ${headcount} in`);
  if (num(d.overflow)) parts.push(`${num(d.overflow)} over the pass`);
  parts.push(d.offline ? "offline" : "online");
  const claimed = str(d.claimedAt);
  if (d.offline && claimed && ISO_RE.test(claimed)) parts.push(`admitted ${formatJmTime(new Date(claimed))}`);
  return parts;
}

function formatDoubleAdmit(d: Obj): string[] {
  const parts: string[] = [];
  const extra = num(d.extra);
  if (extra != null) parts.push(`${plural(extra, "extra person", "extra people")} admitted`);
  if (num(d.headcount) != null) parts.push(`${num(d.headcount)}-person pass`);
  if (Array.isArray(d.tablets) && d.tablets.length) parts.push(`tablets ${d.tablets.map((t) => (t === "unknown" ? "unknown" : deviceLabel(String(t)))).join(" + ")}`);
  if (Array.isArray(d.earlierBy) && d.earlierBy.length) parts.push(`earlier by ${d.earlierBy.join(", ")}`);
  const at = str(d.offlineAt);
  if (at) parts.push(`offline at ${humanValue(at)}`);
  return parts;
}

function generic(d: Obj): string[] {
  const parts: string[] = [];
  // Flags the owner must see come first (jsonb reorders keys, and the summary is truncated).
  const FLAGS = ["lateSync", "refundDue"];
  const entries = Object.entries(d).sort(([a], [b]) => Number(FLAGS.includes(b)) - Number(FLAGS.includes(a)));
  for (const [k, v] of entries) {
    if (v == null || v === "" || v === false) continue;
    if (/Id$|^id$/.test(k)) continue; // internal ids are noise
    if (FLAGS.includes(k) && typeof v === "string") {
      parts.push(v);
      continue;
    }
    if (k === "codeTail") {
      parts.push(`band …${v}`);
      continue;
    }
    if (k === "via" && typeof v === "string") {
      parts.push(`via ${v}`);
      continue;
    }
    if (k === "provider" && typeof v === "string") {
      parts.push(PROVIDER_LABELS[v] ?? v);
      continue;
    }
    if (v === true) {
      parts.push(humanKey(k));
      continue;
    }
    if (Array.isArray(v)) {
      const s = humanValue(v, k);
      if (s) parts.push(k === "items" ? s : `${humanKey(k)} ${s}`);
      continue;
    }
    if (isObj(v)) {
      const s = genericObject(v);
      if (s) parts.push(`${humanKey(k)} ${s}`);
      continue;
    }
    parts.push(`${humanKey(k)} ${humanValue(v, k)}`);
  }
  return parts;
}

/** One-line human summary of an activity row's details. */
export function formatActivityDetails(action: string, d: Prisma.JsonValue | null | undefined, ctx: DetailsContext = {}): string {
  if (d == null) return "";
  let parts: string[];
  if (!isObj(d)) parts = [humanValue(d)];
  else
    switch (action) {
      case "settings_update":
        parts = formatSettings(d);
        break;
      case "staff_update":
        parts = formatStaffUpdate(d, ctx);
        break;
      case "staff_create":
        parts = [`Added ${str(d.name) ?? "staff"}${str(d.email) ? ` (${d.email})` : ""}${d.role ? ` as ${roleName(d.role)}` : ""}`];
        break;
      case "menu_update":
        parts = formatMenu(d);
        break;
      case "check_in":
        parts = formatCheckIn(d);
        break;
      case "offline_double_admit":
        parts = formatDoubleAdmit(d);
        break;
      case "offline_double_admit_ack":
        parts = ["Alert acknowledged"];
        break;
      case "wristband_generate":
        parts = num(d.count) != null ? [`${plural(num(d.count)!, "wristband")} generated`] : generic(d);
        break;
      case "expiry_run":
        parts = [
          `${plural(num(d.expiredCredits) ?? 0, "credit")} expired on ${plural(num(d.expiredAccounts) ?? 0, "account")}${d.forced ? " (forced, demo)" : ""}`,
        ];
        break;
      case "booking_create":
        parts = [
          [str(d.source) ? humanKey(String(d.source)) : null, num(d.headcount) != null ? plural(num(d.headcount)!, "person", "people") : null, str(d.visitDate) ? `for ${humanValue(d.visitDate)}` : null]
            .filter(Boolean)
            .join(" · "),
        ];
        break;
      case "booking_email_resend":
        parts = [`To ${str(d.to) ?? "guest"}${str(d.status) ? ` · ${d.status}` : ""}`];
        break;
      default:
        parts = generic(d);
    }
  return parts.filter(Boolean).join(" · ").slice(0, 300);
}
