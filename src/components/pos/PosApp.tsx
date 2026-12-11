"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client";
import { formatJmd } from "@/lib/money";
import { AgeNotice, ClubInnWordmark, MarhabaWordmark } from "@/components/brand";
import { Badge18, SummaryStrip } from "./bits";
import { ChargeSheet } from "./ChargeSheet";
import { TopUpPanel, type TopUpPrefill } from "./TopUpPanel";
import { posTheme } from "./theme";
import type { PosAccount, PosMenuItem, PosSummary } from "./types";

const ALL = "All";

type Outlet = { id: string; slug: string; name: string; venue: string; kind: string };

export function PosApp({
  outlet,
  staffName,
  initialMenu,
  expiryLabel,
  topUpMax,
  topUpManagerAbove = null,
  lynkQrSvg,
}: {
  outlet: Outlet;
  staffName: string;
  initialMenu: PosMenuItem[];
  expiryLabel: string;
  topUpMax: number;
  /** Outlet staff: top-ups above this need a manager (null: no role ceiling). */
  topUpManagerAbove?: number | null;
  lynkQrSvg: string;
}) {
  const theme = posTheme(outlet.venue);
  const club = theme.venue === "CLUB_INN";
  const [menu, setMenu] = useState<PosMenuItem[]>(initialMenu);
  // Small menus (the bars) get an "All" tab so every drink is one tap away.
  const categories = useMemo(() => {
    const cats = [...new Set(menu.map((m) => m.category))];
    return menu.length <= 12 && cats.length > 1 ? [ALL, ...cats] : cats;
  }, [menu]);
  const [cat, setCat] = useState<string>(categories[0] ?? "");
  const activeCat = categories.includes(cat) ? cat : (categories[0] ?? "");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [mode, setMode] = useState<"sell" | "topup">("sell");
  const [sheet, setSheet] = useState<{ resumeCode: string | null } | null>(null);
  const [prefill, setPrefill] = useState<TopUpPrefill | null>(null);
  const [topUpKey, setTopUpKey] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [summary, setSummary] = useState<PosSummary | null>(null);
  const [summaryErr, setSummaryErr] = useState(false);

  const byId = useMemo(() => new Map(menu.map((m) => [m.id, m])), [menu]);
  const lines = useMemo(
    () =>
      Object.entries(cart)
        .filter(([id, q]) => q > 0 && byId.has(id))
        .map(([id, qty]) => {
          const m = byId.get(id)!;
          return { id, name: m.name, qty, priceJmd: m.priceJmd, is18Plus: m.is18Plus };
        }),
    [cart, byId],
  );
  const total = lines.reduce((s, l) => s + l.qty * l.priceJmd, 0);
  const count = lines.reduce((s, l) => s + l.qty, 0);

  const refreshSummary = useCallback(async () => {
    try {
      setSummary(await api<PosSummary>(`/api/pos/summary?outlet=${encodeURIComponent(outlet.slug)}`));
      setSummaryErr(false);
    } catch {
      setSummaryErr(true);
    }
  }, [outlet.slug]);

  useEffect(() => {
    void refreshSummary();
    const t = window.setInterval(() => void refreshSummary(), 60_000);
    return () => window.clearInterval(t);
  }, [refreshSummary]);

  const reloadMenu = useCallback(
    async (why?: string) => {
      try {
        const { items } = await api<{ items: PosMenuItem[] }>(`/api/pos/menu?outlet=${encodeURIComponent(outlet.slug)}`);
        const ids = new Set(items.map((i) => i.id));
        const dropped = Object.keys(cart).filter((id) => !ids.has(id)).map((id) => byId.get(id)?.name ?? "An item");
        setMenu(items);
        setCart((c) => Object.fromEntries(Object.entries(c).filter(([id]) => ids.has(id))));
        const parts = [why, dropped.length ? `Removed from the order: ${dropped.join(", ")}.` : null].filter(Boolean);
        setNotice(parts.length ? parts.join(" ") : "Menu reloaded.");
      } catch {
        setNotice("Couldn't reload the menu. Check the connection.");
      }
    },
    [outlet.slug, cart, byId],
  );

  function add(id: string, d: number) {
    setCart((c) => {
      const q = Math.max(0, Math.min(99, (c[id] ?? 0) + d));
      const next = { ...c };
      if (q === 0) delete next[id];
      else next[id] = q;
      return next;
    });
  }

  function openTopUp(p: TopUpPrefill | null) {
    setPrefill(p);
    setTopUpKey((k) => k + 1);
    setMode("topup");
    setSheet(null);
  }

  const visible = activeCat === ALL ? menu : menu.filter((m) => m.category === activeCat);
  const catHas18 = visible.some((m) => m.is18Plus);
  const orderHas18 = lines.some((l) => l.is18Plus);

  return (
    <div className={`flex min-h-[calc(100dvh-52px)] flex-col lg:h-[calc(100dvh-52px)] ${theme.page}`} data-venue={theme.venue}>
      {/* Venue bar */}
      <div className={`no-print flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-1.5 sm:gap-x-6 sm:px-4 sm:py-2 ${theme.bar}`}>
        <div className="flex items-center gap-2 sm:gap-4">
          {club ? (
            <div className="leading-none">
              <ClubInnWordmark className="flicker text-3xl sm:text-5xl" />
              <span className="ml-2 font-display text-lg tracking-widest text-cyan sm:ml-3 sm:text-2xl">{outlet.kind === "night_club" ? "NIGHT CLUB" : "BAR"}</span>
            </div>
          ) : (
            <MarhabaWordmark className="[&>span:first-child]:text-3xl sm:[&>span:first-child]:text-5xl" />
          )}
          {club && <AgeNotice className="text-acid" />}
        </div>

        <div className="flex border-[3px] border-ink shadow-[4px_4px_0_#0a0a0a]" role="tablist" aria-label="Till mode">
          {(
            [
              ["sell", "Sell"],
              ["topup", "Top-up"],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              data-testid={`mode-${m}`}
              onClick={() => (m === "topup" ? openTopUp(null) : setMode("sell"))}
              className={`min-h-12 px-4 font-display text-xl tracking-wide sm:px-6 sm:text-2xl ${mode === m ? theme.modeOn : theme.modeOff}`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void reloadMenu()}
          aria-label="Reload menu"
          className={`min-h-12 border-2 px-3 text-sm font-extrabold uppercase tracking-wider ${club ? "border-cyan/60 text-cyan" : "border-cream/60 text-cream"}`}
          title="Reload the menu from the server"
        >
          ↻<span className="hidden sm:inline"> Reload menu</span>
        </button>

        <div className={`ml-auto text-right text-xs font-bold leading-tight sm:text-sm ${club ? "text-white/80" : "text-cream"}`}>
          <p>
            Till: <span className="font-extrabold">{outlet.name}</span> · {staffName}
          </p>
          <p className="hidden text-xs uppercase tracking-[0.18em] opacity-80 sm:block">Credits expire {expiryLabel} today</p>
        </div>
      </div>

      {notice && (
        <div role="status" className="no-print flex items-center justify-between gap-3 border-b-[3px] border-ink bg-sun px-4 py-2 font-bold text-ink" data-testid="pos-notice">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="border-2 border-ink bg-white px-3 py-1 text-sm font-extrabold" aria-label="Dismiss message">
            OK
          </button>
        </div>
      )}

      {mode === "topup" ? (
        <TopUpPanel
          key={topUpKey}
          theme={theme}
          outletId={outlet.id}
          topUpMax={topUpMax}
          managerAbove={topUpManagerAbove}
          prefill={prefill}
          lynkQrSvg={lynkQrSvg}
          onDone={() => void refreshSummary()}
          onBackToOrder={(code) => {
            setMode("sell");
            setPrefill(null);
            if (code && lines.length) setSheet({ resumeCode: code });
          }}
        />
      ) : (
        <div className="grid min-h-0 flex-1 gap-4 p-4 lg:grid-cols-[1fr_380px]">
          {/* Menu */}
          <section className="flex min-h-0 flex-col gap-4" aria-label="Menu">
            <div className={`flex flex-wrap gap-2 ${theme.tabs}`} role="tablist" aria-label="Menu categories">
              {categories.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="tab"
                  aria-selected={c === activeCat}
                  onClick={() => setCat(c)}
                  className={`min-h-14 px-2.5 font-display text-xl tracking-wide ${c === activeCat ? theme.tabActive : theme.tab}`}
                >
                  {c}
                </button>
              ))}
            </div>
            {catHas18 && !club && <AgeNotice className="self-start text-saffron" />}
            {menu.length === 0 ? (
              <p className="poster-card bg-white p-5 font-bold text-ink">No active items on this menu. A manager can add them in Admin → Menus.</p>
            ) : (
              <div className="grid min-h-0 flex-1 auto-rows-[minmax(140px,auto)] grid-cols-2 content-start gap-4 overflow-y-auto pb-2 pr-2 sm:grid-cols-3">
                {visible.map((m) => {
                  const q = cart[m.id] ?? 0;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => add(m.id, 1)}
                      data-testid={`tile-${m.name}`}
                      aria-label={`Add ${m.name}, ${formatJmd(m.priceJmd)}${m.is18Plus ? ", 18 plus" : ""}${q ? `, ${q} on order` : ""}`}
                      className={`relative flex flex-col justify-between p-3 text-left transition-transform active:translate-x-[3px] active:translate-y-[3px] active:shadow-none ${theme.tile}`}
                    >
                      <span className={`pr-10 font-display text-[1.7rem] leading-[0.95] ${theme.tileName}`}>{m.name}</span>
                      <span className="mt-3 flex items-end justify-between gap-2">
                        <span className={`px-2 py-1 font-display text-2xl leading-none tracking-wide ${theme.tilePrice}`}>{formatJmd(m.priceJmd)}</span>
                        {m.is18Plus && <Badge18 theme={theme} />}
                      </span>
                      {q > 0 && (
                        <span className={`absolute -right-2 -top-2 grid h-10 min-w-10 place-items-center px-1 font-display text-2xl ${theme.tileQty}`} aria-hidden>
                          {q}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Current order */}
          <section id="pos-order" className={`flex min-h-[420px] scroll-mt-3 flex-col lg:min-h-0 ${theme.panel}`} aria-label="Current order">
            <div className={`flex items-center justify-between gap-3 border-b-[3px] border-ink px-4 py-2 ${theme.panelHead}`}>
              <h2 className="font-display text-3xl">
                Order{count ? ` · ${count}` : ""}
              </h2>
              <button type="button" onClick={() => setCart({})} disabled={!lines.length} className="min-h-11 border-2 border-current px-3 text-sm font-extrabold uppercase tracking-wider disabled:opacity-40" data-testid="clear-order">
                Clear
              </button>
            </div>
            <ul className="min-h-0 flex-1 overflow-y-auto px-3" data-testid="order-lines">
              {lines.length === 0 && (
                <li className={`grid h-full min-h-40 place-items-center text-center font-display text-3xl ${theme.muted}`}>
                  Tap the menu
                  <br />
                  to start an order
                </li>
              )}
              {lines.map((l) => (
                <li key={l.id} className={`flex items-center gap-2 py-2 ${theme.line}`}>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 text-lg font-extrabold leading-tight">
                      <span className="line-clamp-2">{l.name}</span>
                      {l.is18Plus && <Badge18 theme={theme} />}
                    </p>
                    <p className={`text-sm font-bold tabular-nums ${theme.muted}`}>
                      {formatJmd(l.priceJmd)} × {l.qty} = <span className="font-extrabold">{formatJmd(l.priceJmd * l.qty)}</span>
                    </p>
                  </div>
                  <QtyBtn label={`Remove one ${l.name}`} onClick={() => add(l.id, -1)}>
                    −
                  </QtyBtn>
                  <span className="w-7 text-center font-display text-2xl tabular-nums" aria-label={`${l.qty} ${l.name}`}>
                    {l.qty}
                  </span>
                  <QtyBtn label={`Add one ${l.name}`} onClick={() => add(l.id, 1)}>
                    +
                  </QtyBtn>
                  <button type="button" onClick={() => add(l.id, -99)} className="grid h-12 w-10 place-items-center text-2xl font-black opacity-70 hover:opacity-100" aria-label={`Remove ${l.name} from the order`}>
                    ✕
                  </button>
                </li>
              ))}
            </ul>
            {orderHas18 && (
              <div className="px-4 pb-2">
                <AgeNotice className={club ? "text-acid" : "text-chili"} />
              </div>
            )}
            <div className={`px-4 py-3 ${theme.total}`}>
              <div className="flex items-end justify-between gap-3">
                <span className="font-display text-3xl">Total</span>
                <span className="font-display text-6xl leading-none tabular-nums" data-testid="order-total">
                  {formatJmd(total)}
                </span>
              </div>
              <button
                type="button"
                disabled={!lines.length}
                onClick={() => {
                  setNotice(null);
                  setSheet({ resumeCode: null });
                }}
                data-testid="charge"
                className={`poster-btn mt-3 min-h-20 w-full text-4xl ${theme.charge}`}
              >
                Charge {lines.length ? formatJmd(total) : ""}
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Phones / small tablets: the order panel sits below the menu, so keep the running total + CHARGE on screen. */}
      {mode === "sell" && lines.length > 0 && (
        <div className={`no-print sticky bottom-0 z-30 flex min-h-16 items-center gap-3 border-t-[3px] border-ink px-3 py-2 shadow-[0_-4px_0_#0a0a0a] lg:hidden ${theme.total}`} data-testid="pos-sticky-bar">
          <a href="#pos-order" className="min-w-0 flex-1 leading-none" aria-label={`Order, ${count} item${count === 1 ? "" : "s"}, ${formatJmd(total)}. Show the order`}>
            <span className="block text-xs font-extrabold uppercase tracking-[0.2em] opacity-80">Order · {count} item{count === 1 ? "" : "s"}</span>
            <span className="font-display text-4xl tabular-nums" data-testid="sticky-total">
              {formatJmd(total)}
            </span>
          </a>
          <button
            type="button"
            onClick={() => {
              setNotice(null);
              setSheet({ resumeCode: null });
            }}
            data-testid="sticky-charge"
            className={`poster-btn min-h-14 px-5 text-3xl ${theme.charge}`}
          >
            Charge
          </button>
        </div>
      )}

      <SummaryStrip summary={summary} theme={theme} error={summaryErr} />

      {sheet && mode === "sell" && lines.length > 0 && (
        <ChargeSheet
          theme={theme}
          outletId={outlet.id}
          lines={lines}
          total={total}
          lynkQrSvg={lynkQrSvg}
          resumeCode={sheet.resumeCode}
          onClose={() => setSheet(null)}
          onSold={() => void refreshSummary()}
          onNewOrder={() => {
            setCart({});
            setSheet(null);
          }}
          onMenuChanged={(msg) => {
            setSheet(null);
            void reloadMenu(msg);
          }}
          onTopUp={(code: string, account: PosAccount, shortfall: number) =>
            openTopUp({ code, account, amount: Math.max(500, Math.ceil(shortfall / 500) * 500), fromOrder: true })
          }
        />
      )}
    </div>
  );
}

function QtyBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} className="grid h-12 w-12 place-items-center border-[3px] border-ink bg-white font-display text-3xl text-ink shadow-[3px_3px_0_#0a0a0a] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none">
      {children}
    </button>
  );
}
