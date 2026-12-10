"use client";

import { useMemo, useState } from "react";
import { formatJmd, formatUsdCents, usdCentsToJmd } from "@/lib/money";
import { AgeNotice } from "@/components/brand";
import { ConfirmAction, ErrorBox, OkBox, useAdminAction } from "./client";

export type MenuItemRow = {
  id: string;
  name: string;
  category: string;
  description: string | null;
  priceJmd: number;
  priceUsdCents: number | null;
  is18Plus: boolean;
  active: boolean;
  sortOrder: number;
  sold: number;
};

type Theme = { wrap: string; head: string; price: string; btn: string; row: string; muted: string; form: string };
const THEMES: Record<"MARHABA" | "CLUB_INN", Theme> = {
  MARHABA: {
    wrap: "moroccan-tile-light text-night",
    head: "bg-chili text-cream",
    price: "text-chili",
    btn: "bg-saffron text-night",
    row: "bg-cream",
    muted: "text-night/60",
    form: "bg-cream text-night",
  },
  CLUB_INN: {
    wrap: "bg-club scanlines text-white",
    head: "bg-magenta text-white",
    price: "text-acid",
    btn: "bg-cyan text-ink",
    row: "bg-ink text-white border-white/30",
    muted: "text-white/60",
    form: "bg-white text-ink",
  },
};

const input = "w-full border-[3px] border-ink bg-white px-3 py-2 text-base font-semibold text-ink focus:outline-none focus:ring-4 focus:ring-coral/50";
const lbl = "text-xs font-extrabold uppercase tracking-wider";

type Draft = { id?: string; name: string; category: string; description: string; priceJmd: string; priceUsd: string; is18Plus: boolean; active: boolean; sortOrder: string };
const blank = (category = ""): Draft => ({ name: "", category, description: "", priceJmd: "", priceUsd: "", is18Plus: false, active: true, sortOrder: "0" });
const toDraft = (i: MenuItemRow): Draft => ({
  id: i.id,
  name: i.name,
  category: i.category,
  description: i.description ?? "",
  priceJmd: String(i.priceJmd),
  priceUsd: i.priceUsdCents == null ? "" : (i.priceUsdCents / 100).toFixed(2).replace(/\.00$/, ""),
  is18Plus: i.is18Plus,
  active: i.active,
  sortOrder: String(i.sortOrder),
});

function ItemForm({ draft, setDraft, outletId, categories, rate, theme, onDone }: { draft: Draft; setDraft: (d: Draft | null) => void; outletId: string; categories: string[]; rate: number; theme: Theme; onDone: (msg: string) => void }) {
  const { run, busy, error } = useAdminAction();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft({ ...draft, [k]: v });
  const usdCents = /^\d{1,5}(\.\d{1,2})?$/.test(draft.priceUsd.trim()) ? Math.round(Number(draft.priceUsd) * 100) : null;
  const suggested = usdCents ? usdCentsToJmd(usdCents, rate) : null;
  return (
    <form
      className={`poster-card flex flex-col gap-3 p-4 ${theme.form}`}
      onSubmit={async (e) => {
        e.preventDefault();
        const body = {
          name: draft.name,
          category: draft.category,
          description: draft.description || null,
          priceJmd: Number(draft.priceJmd),
          priceUsd: draft.priceUsd.trim() || null,
          is18Plus: draft.is18Plus,
          active: draft.active,
          sortOrder: Number(draft.sortOrder) || 0,
        };
        const r = draft.id ? await run(`/api/admin/menus/items/${draft.id}`, body) : await run("/api/admin/menus/items", { outletId, ...body });
        if (r) {
          onDone(draft.id ? `Saved ${draft.name}.` : `Added ${draft.name}.`);
          setDraft(null);
        }
      }}
    >
      <div className="flex items-center justify-between">
        <h3 className="font-display text-3xl">{draft.id ? "Edit item" : "New item"}</h3>
        <button type="button" onClick={() => setDraft(null)} className="border-2 border-ink bg-white px-2 py-1 text-sm font-extrabold" aria-label="Close form">
          ✕
        </button>
      </div>
      <label className="flex flex-col gap-1">
        <span className={lbl}>Name</span>
        <input required minLength={2} maxLength={80} value={draft.name} onChange={(e) => set("name", e.target.value)} className={input} />
      </label>
      <label className="flex flex-col gap-1">
        <span className={lbl}>Category</span>
        <input required minLength={2} maxLength={40} list="menu-categories" value={draft.category} onChange={(e) => set("category", e.target.value)} className={input} />
        <datalist id="menu-categories">
          {categories.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </label>
      <label className="flex flex-col gap-1">
        <span className={lbl}>Description (optional)</span>
        <textarea rows={2} maxLength={300} value={draft.description} onChange={(e) => set("description", e.target.value)} className={input} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1">
          <span className={lbl}>Price JMD (= credits)</span>
          <input required inputMode="numeric" pattern="[0-9]*" value={draft.priceJmd} onChange={(e) => set("priceJmd", e.target.value.replace(/[^\d]/g, "").slice(0, 7))} className={input} />
        </label>
        <label className="flex flex-col gap-1">
          <span className={lbl}>USD reference (optional)</span>
          <input inputMode="decimal" placeholder="e.g. 18.95" value={draft.priceUsd} onChange={(e) => set("priceUsd", e.target.value.replace(/[^\d.]/g, "").slice(0, 8))} className={input} />
        </label>
      </div>
      {suggested !== null && String(suggested) !== draft.priceJmd && (
        <button type="button" onClick={() => set("priceJmd", String(suggested))} className="self-start border-2 border-ink bg-sun px-2 py-1 text-xs font-extrabold uppercase text-ink">
          Use {formatJmd(suggested)} (US${draft.priceUsd} × {rate}, nearest 10)
        </button>
      )}
      <div className="grid grid-cols-2 gap-3">
        <label className="flex items-center gap-2 font-bold">
          <input type="checkbox" className="size-6 accent-coral" checked={draft.is18Plus} onChange={(e) => set("is18Plus", e.target.checked)} />
          Alcohol · 18+
        </label>
        <label className="flex items-center gap-2 font-bold">
          <input type="checkbox" className="size-6 accent-coral" checked={draft.active} onChange={(e) => set("active", e.target.checked)} />
          On sale (active)
        </label>
      </div>
      <label className="flex flex-col gap-1">
        <span className={lbl}>Sort order (lower shows first)</span>
        <input inputMode="numeric" value={draft.sortOrder} onChange={(e) => set("sortOrder", e.target.value.replace(/[^\d]/g, "").slice(0, 4))} className={input} />
      </label>
      <ErrorBox error={error} />
      <button type="submit" disabled={busy} className={`poster-btn ${theme.btn}`}>
        {busy ? "Saving…" : draft.id ? "Save changes" : "Add to menu"}
      </button>
    </form>
  );
}

function Reprice({ outletId, rate, items, theme }: { outletId: string; rate: number; items: MenuItemRow[]; theme: Theme }) {
  const withUsd = items.filter((i) => i.priceUsdCents != null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<{ id: string; name: string; priceUsdCents: number; fromJmd: number; toJmd: number }[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const { run, busy, error } = useAdminAction<{ preview: typeof preview; applied?: number }>();
  const ids = sel.size ? [...sel] : undefined;
  const changed = (preview ?? []).filter((p) => p.fromJmd !== p.toJmd);
  return (
    <section className="poster-card mt-6 bg-white p-4 text-ink">
      <h3 className="font-display text-3xl">Reprice from USD</h3>
      <p className="text-sm font-semibold">
        Sets JMD = USD × the current rate ({rate} JMD per US$1, an assumption until the owner confirms it), rounded to the nearest J$10. Only items with a USD price. Tick items below to limit it, or leave all unticked for every item.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {withUsd.map((i) => (
          <label key={i.id} className={`flex cursor-pointer items-center gap-2 border-2 border-ink px-2 py-1 text-sm font-bold ${sel.has(i.id) ? "bg-sun" : "bg-sand"}`}>
            <input
              type="checkbox"
              className="accent-coral"
              checked={sel.has(i.id)}
              onChange={(e) => {
                const s = new Set(sel);
                if (e.target.checked) s.add(i.id);
                else s.delete(i.id);
                setSel(s);
                setPreview(null);
              }}
            />
            {i.name}
          </label>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-3">
        <button
          type="button"
          disabled={busy || withUsd.length === 0}
          className={`poster-btn ${theme.btn}`}
          onClick={async () => {
            setMsg(null);
            const r = await run("/api/admin/menus/reprice", { outletId, itemIds: ids, confirm: false }, { refresh: false });
            if (r) setPreview(r.preview);
          }}
        >
          Preview {sel.size ? `${sel.size} selected` : "all"}
        </button>
        {preview && changed.length > 0 && (
          <ConfirmAction
            path="/api/admin/menus/reprice"
            body={{ outletId, itemIds: ids, confirm: true }}
            label={`Apply ${changed.length} price change${changed.length === 1 ? "" : "s"}`}
            title="Apply new prices?"
            message={<p>{changed.length} item(s) get new JMD prices immediately on the POS and public menu. This is logged.</p>}
            confirmLabel="Apply prices"
            onDone={(r) => {
              setMsg(`Updated ${(r as { applied: number }).applied} price(s).`);
              setPreview(null);
              setSel(new Set());
            }}
          />
        )}
      </div>
      <ErrorBox error={error} />
      {msg && <OkBox>{msg}</OkBox>}
      {preview && (
        <table className="mt-3 w-full text-left text-sm">
          <thead className="bg-ink text-sand">
            <tr>
              <th className="px-2 py-1">Item</th>
              <th className="px-2 py-1">USD</th>
              <th className="px-2 py-1">Now</th>
              <th className="px-2 py-1">New</th>
            </tr>
          </thead>
          <tbody>
            {preview.map((p) => (
              <tr key={p.id} className={`border-b-2 border-ink/15 ${p.fromJmd !== p.toJmd ? "bg-sun/40 font-bold" : ""}`}>
                <td className="px-2 py-1">{p.name}</td>
                <td className="px-2 py-1">{formatUsdCents(p.priceUsdCents)}</td>
                <td className="px-2 py-1">{formatJmd(p.fromJmd)}</td>
                <td className="px-2 py-1">{p.fromJmd === p.toJmd ? "no change" : formatJmd(p.toJmd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function MenuEditor({ outletId, venue, items, rate, canReprice }: { outletId: string; venue: "MARHABA" | "CLUB_INN"; items: MenuItemRow[]; rate: number; canReprice: boolean }) {
  const theme = THEMES[venue];
  const [draft, setDraft] = useState<Draft | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(true);
  const { run, busy, error } = useAdminAction();
  const categories = useMemo(() => [...new Set(items.map((i) => i.category))], [items]);
  const groups = useMemo(() => {
    const m = new Map<string, MenuItemRow[]>();
    for (const i of items) if (showInactive || i.active) m.set(i.category, [...(m.get(i.category) ?? []), i]);
    return [...m.entries()];
  }, [items, showInactive]);

  return (
    <div className={`border-x-[3px] border-b-[3px] border-ink p-4 shadow-[6px_6px_0_#0a0a0a] ${theme.wrap}`}>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <button type="button" className={`poster-btn ${theme.btn}`} onClick={() => { setMsg(null); setDraft(blank(categories[0] ?? "")); }}>
          + Add item
        </button>
        <label className="flex items-center gap-2 font-bold">
          <input type="checkbox" className="size-5 accent-coral" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show inactive items
        </label>
        {msg && <OkBox>{msg}</OkBox>}
        <ErrorBox error={error} />
      </div>
      <div className="grid gap-5 lg:grid-cols-[1.5fr_1fr]">
        <div className="flex flex-col gap-5">
          {groups.length === 0 && <p className="font-display text-2xl">NO ITEMS YET</p>}
          {groups.map(([cat, list]) => (
            <section key={cat} className="border-[3px] border-ink shadow-[5px_5px_0_#0a0a0a]">
              <h3 className={`px-3 py-1.5 font-display text-2xl ${theme.head}`}>{cat}</h3>
              <ul>
                {list.map((i) => (
                  <li key={i.id} className={`flex flex-wrap items-center gap-3 border-t-2 border-ink/20 px-3 py-2.5 ${theme.row} ${i.active ? "" : "opacity-60"}`}>
                    <div className="min-w-0 flex-1">
                      <p className="font-display text-xl leading-tight">
                        {i.name}{" "}
                        {i.is18Plus && <AgeNotice className="ml-1 align-middle font-sans text-[10px] tracking-normal" />}
                        {!i.active && <span className="ml-2 border-2 border-current px-1 align-middle font-sans text-[10px] font-extrabold">INACTIVE</span>}
                      </p>
                      {i.description && <p className={`text-xs ${theme.muted}`}>{i.description}</p>}
                      <p className={`text-xs font-bold ${theme.muted}`}>
                        {i.priceUsdCents != null ? `${formatUsdCents(i.priceUsdCents)} ref · ` : ""}sort {i.sortOrder}
                        {i.sold ? ` · sold ${i.sold}×` : ""}
                      </p>
                    </div>
                    <p className={`font-display text-2xl ${theme.price}`}>{formatJmd(i.priceJmd)}</p>
                    <div className="flex gap-2">
                      <button type="button" className={`border-2 border-ink px-3 py-1.5 text-sm font-extrabold uppercase ${theme.btn}`} onClick={() => { setMsg(null); setDraft(toDraft(i)); }}>
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="border-2 border-ink bg-white px-3 py-1.5 text-sm font-extrabold uppercase text-ink"
                        onClick={async () => {
                          setMsg(null);
                          if (await run(`/api/admin/menus/items/${i.id}`, { active: !i.active })) setMsg(`${i.name} ${i.active ? "deactivated" : "back on sale"}.`);
                        }}
                      >
                        {i.active ? "Deactivate" : "Activate"}
                      </button>
                      {i.sold === 0 && (
                        <ConfirmAction
                          path={`/api/admin/menus/items/${i.id}/delete`}
                          label="Delete"
                          className="border-2 border-ink bg-coral px-3 py-1.5 text-sm font-extrabold uppercase text-white"
                          title={`Delete ${i.name}?`}
                          message={<p>It has never been sold, so it can be removed completely.</p>}
                          confirmLabel="Delete"
                          onDone={() => setMsg(`${i.name} deleted.`)}
                        />
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {venue === "CLUB_INN" || items.some((i) => i.is18Plus) ? <AgeNotice className={venue === "CLUB_INN" ? "self-start text-acid" : "self-start"} /> : null}
        </div>
        <aside className="lg:sticky lg:top-4 lg:self-start">
          {draft ? (
            <ItemForm key={draft.id ?? "new"} draft={draft} setDraft={setDraft} outletId={outletId} categories={categories} rate={rate} theme={theme} onDone={setMsg} />
          ) : (
            <div className={`poster-card p-4 ${theme.form}`}>
              <p className="font-display text-2xl">Pick an item to edit</p>
              <p className="mt-1 text-sm font-semibold">Prices are in JMD (1 credit = J$1). Items that have been sold can&apos;t be deleted, only deactivated, so sales history stays intact.</p>
            </div>
          )}
          {canReprice && <Reprice outletId={outletId} rate={rate} items={items} theme={theme} />}
        </aside>
      </div>
    </div>
  );
}
