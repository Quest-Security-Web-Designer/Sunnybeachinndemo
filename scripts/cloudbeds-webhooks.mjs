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
 */
const API = "https://api.cloudbeds.com/api/v1.2/";
const EVENTS = [["reservation", "created"], ["reservation", "status_changed"]];
const HEADER = "X-SBI-Webhook";

const key = process.env.CLOUDBEDS_API_KEY?.trim();
const property = process.env.CLOUDBEDS_PROPERTY_ID?.trim() || "240736962195648";
const [mode, url] = process.argv.slice(2);

function die(msg) { console.error(msg); process.exit(1); }
const hide = (s) => (key ? String(s).split(key).join("***") : String(s));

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
    endpoint: String(w.subscriptionData?.endpoint ?? ""), header: w.authHeader?.name ?? null,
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
  for (const w of ws) console.log(`${w.id}\t${w.event}\t${w.endpoint}\t${w.header ? "header " + w.header : "NO auth header"}`);
} else if (mode === "register") {
  const endpoint = needUrl();
  const secret = process.env.CLOUDBEDS_WEBHOOK_SECRET?.trim();
  if (!secret) die("Set CLOUDBEDS_WEBHOOK_SECRET (the same value as on the server).");
  const existing = await list();
  for (const [object, action] of EVENTS) {
    for (const w of existing.filter((x) => x.endpoint === endpoint && x.event === `${object}/${action}`)) {
      await call("DELETE", "deleteWebhook", { subscriptionID: w.id, propertyIDs: property });
      console.log(`Deleted old ${w.event} subscription ${w.id}`);
    }
    const j = await call("POST", "postWebhook", { propertyID: property, object, action, endpointUrl: endpoint, authHeaderName: HEADER, authHeaderValue: secret });
    console.log(`Registered ${object}/${action} → ${endpoint} (subscription ${j.data?.subscriptionID ?? "?"})`);
  }
} else if (mode === "delete") {
  const endpoint = needUrl();
  const ws = (await list()).filter((w) => w.endpoint === endpoint);
  if (!ws.length) console.log("Nothing registered for that URL.");
  for (const w of ws) {
    await call("DELETE", "deleteWebhook", { subscriptionID: w.id, propertyIDs: property });
    console.log(`Deleted ${w.event} subscription ${w.id}`);
  }
} else {
  die("Usage: node scripts/cloudbeds-webhooks.mjs list | register <url> | delete <url>");
}
