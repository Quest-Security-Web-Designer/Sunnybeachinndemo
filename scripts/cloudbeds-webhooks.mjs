#!/usr/bin/env node
/**
 * Manage the two Cloudbeds webhooks that keep beach-pass tickets up to date:
 * reservation/created and reservation/status_changed → POST <url> with header X-SBI-Webhook: <secret>.
 *
 *   CLOUDBEDS_API_KEY=... node scripts/cloudbeds-webhooks.mjs list
 *   CLOUDBEDS_API_KEY=... CLOUDBEDS_WEBHOOK_SECRET=... node scripts/cloudbeds-webhooks.mjs register https://passes.thesunnybeachinn.com/api/cloudbeds/webhook
 *   CLOUDBEDS_API_KEY=... node scripts/cloudbeds-webhooks.mjs delete https://passes.thesunnybeachinn.com/api/cloudbeds/webhook
 *
 * Optional CLOUDBEDS_PROPERTY_ID (default 240736962195648). Keys are read from the environment and never printed.
 * register: any existing subscription for the same URL + event is deleted first (Cloudbeds keeps an old
 * subscription delivering WITHOUT the header if you re-post it with one), then both are created with the header.
 * delete: removes every subscription (any event) pointing at the URL.
 *
 * After register, run `list`: each line must say "header X-SBI-Webhook". Then make one real booking and check the
 * server log shows the webhook answered 200 (not 401). If Cloudbeds turns out not to send the header, re-run
 * register with --token-in-url: the secret then also travels as ?token=<secret> on the URL (the server accepts
 * either). This script never prints the secret (it shows token=***).
 */
const API = "https://api.cloudbeds.com/api/v1.2/";
const EVENTS = [["reservation", "created"], ["reservation", "status_changed"]];
const HEADER = "X-SBI-Webhook";

const key = process.env.CLOUDBEDS_API_KEY?.trim();
const property = process.env.CLOUDBEDS_PROPERTY_ID?.trim() || "240736962195648";
const args = process.argv.slice(2);
const tokenInUrl = args.includes("--token-in-url");
const [mode, url] = args.filter((a) => a !== "--token-in-url");

function die(msg) { console.error(msg); process.exit(1); }
const secretEnv = process.env.CLOUDBEDS_WEBHOOK_SECRET?.trim();
const hide = (s) => {
  let out = String(s);
  for (const v of [key, secretEnv, secretEnv && encodeURIComponent(secretEnv)]) if (v) out = out.split(v).join("***");
  return out.replace(/([?&]token=)[^&\s]*/g, "$1***");
};
/** The registered URL without its ?token= part, to match subscriptions with or without it. */
const bare = (u) => { try { const x = new URL(u); x.searchParams.delete("token"); return x.toString(); } catch { return String(u); } };

async function call(method, path, params) {
  const qs = new URLSearchParams(method === "POST" ? {} : params).toString();
  const res = await fetch(API + path + (qs ? "?" + qs : ""), {
    method,
    headers: { "x-api-key": key, accept: "application/json", ...(method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
    body: method === "POST" ? new URLSearchParams(params).toString() : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j || j.success === false) die(hide(`${method} ${path} failed: HTTP ${res.status} ${j?.message ?? ""}`));
  return j;
}

async function list() {
  const j = await call("GET", "getWebhooks", { propertyID: property });
  return (Array.isArray(j.data) ? j.data : []).map((w) => ({
    id: String(w.id ?? ""), event: `${w.event?.entity ?? "?"}/${w.event?.action ?? "?"}`,
    endpoint: String(w.subscriptionData?.url ?? w.subscriptionData?.endpoint ?? ""), header: w.authHeader?.name ?? null,
  }));
}

function needUrl() {
  if (!url || !/^https:\/\/[^\s/]+\/\S*$/.test(url)) die("Give the endpoint URL, e.g. https://passes.thesunnybeachinn.com/api/cloudbeds/webhook");
  return url;
}

if (!key) die("Set CLOUDBEDS_API_KEY.");
if (mode === "list") {
  const ws = await list();
  if (!ws.length) console.log("No webhooks.");
  for (const w of ws) console.log(hide(`${w.id}\t${w.event}\t${w.endpoint}\t${w.header ? "header " + w.header : "NO auth header"}`));
} else if (mode === "register") {
  const base = bare(needUrl());
  const secret = secretEnv;
  if (!secret) die("Set CLOUDBEDS_WEBHOOK_SECRET (the same value as on the server).");
  let endpoint = base;
  if (tokenInUrl) { const x = new URL(base); x.searchParams.set("token", secret); endpoint = x.toString(); }
  const existing = await list();
  for (const [object, action] of EVENTS) {
    for (const w of existing.filter((x) => bare(x.endpoint) === base && x.event === `${object}/${action}`)) {
      await call("DELETE", "deleteWebhook", { subscriptionID: w.id, propertyIDs: property });
      console.log(`Deleted old ${w.event} subscription ${w.id}`);
    }
    const j = await call("POST", "postWebhook", { propertyID: property, object, action, endpointUrl: endpoint, authHeaderName: HEADER, authHeaderValue: secret });
    console.log(hide(`Registered ${object}/${action} → ${endpoint} (subscription ${j.data?.subscriptionID ?? "?"})`));
  }
  console.log("Now run `list` and check each line says \"header X-SBI-Webhook\", then make one test booking and check the webhook got 200.");
} else if (mode === "delete") {
  const base = bare(needUrl());
  const ws = (await list()).filter((w) => bare(w.endpoint) === base);
  if (!ws.length) console.log("Nothing registered for that URL.");
  for (const w of ws) {
    await call("DELETE", "deleteWebhook", { subscriptionID: w.id, propertyIDs: property });
    console.log(`Deleted ${w.event} subscription ${w.id}`);
  }
} else {
  die("Usage: node scripts/cloudbeds-webhooks.mjs list | register <url> [--token-in-url] | delete <url>");
}
