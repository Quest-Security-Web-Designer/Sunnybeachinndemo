/** Venue palettes for the outlet tills. Class strings only (Tailwind v4 tokens from globals.css). */
export type PosTheme = {
  venue: "MARHABA" | "CLUB_INN";
  page: string;
  bar: string;
  tabs: string;
  tab: string;
  tabActive: string;
  tile: string;
  tileName: string;
  tilePrice: string;
  tileQty: string;
  panel: string;
  panelHead: string;
  line: string;
  muted: string;
  total: string;
  charge: string;
  primary: string;
  secondary: string;
  tertiary: string;
  ghost: string;
  overlay: string;
  sheet: string;
  sheetHead: string;
  badge18: string;
  scannerTone: "saffron" | "magenta";
  strip: string;
  modeOn: string;
  modeOff: string;
};

const MARHABA: PosTheme = {
  venue: "MARHABA",
  page: "bg-night text-cream",
  bar: "moroccan-tile border-b-[3px] border-ink",
  tabs: "bg-night",
  tab: "border-[3px] border-cream/70 bg-night text-cream hover:bg-cream/10",
  tabActive: "border-[3px] border-ink bg-saffron text-night shadow-[4px_4px_0_#0a0a0a]",
  tile: "border-[3px] border-ink bg-cream text-night shadow-[5px_5px_0_#0a0a0a] hover:bg-white",
  tileName: "text-night",
  tilePrice: "bg-chili text-cream",
  tileQty: "bg-saffron text-night border-[3px] border-ink",
  panel: "moroccan-tile-light border-[3px] border-ink text-night shadow-[6px_6px_0_#0a0a0a]",
  panelHead: "bg-chili text-cream",
  line: "border-b-2 border-dashed border-night/30",
  muted: "text-night/70",
  total: "bg-night text-saffron",
  charge: "bg-saffron text-night",
  primary: "bg-saffron text-night",
  secondary: "bg-olive text-cream",
  tertiary: "bg-chili text-cream",
  ghost: "bg-cream text-night",
  overlay: "bg-night/85",
  sheet: "bg-cream text-night border-[3px] border-ink shadow-[8px_8px_0_#0a0a0a]",
  sheetHead: "moroccan-tile text-cream border-b-[3px] border-ink",
  badge18: "bg-chili text-cream border-2 border-ink",
  scannerTone: "saffron",
  strip: "bg-ink text-cream",
  modeOn: "bg-saffron text-night",
  modeOff: "bg-night text-cream",
};

const CLUB: PosTheme = {
  venue: "CLUB_INN",
  page: "bg-club text-white",
  bar: "scanlines bg-club border-b-[3px] border-magenta",
  tabs: "bg-club",
  tab: "border-[3px] border-cyan/70 bg-club text-cyan hover:bg-cyan/10",
  tabActive: "border-[3px] border-white bg-magenta text-white shadow-[4px_4px_0_#00e5ff]",
  tile: "border-[3px] border-cyan bg-[#141414] text-white shadow-[5px_5px_0_#ff1f8e] hover:bg-[#1c1c1c]",
  tileName: "text-white",
  tilePrice: "bg-acid text-ink",
  tileQty: "bg-magenta text-white border-[3px] border-white",
  panel: "scanlines bg-[#111] border-[3px] border-magenta text-white shadow-[6px_6px_0_#00e5ff]",
  panelHead: "bg-magenta text-white",
  line: "border-b-2 border-dashed border-white/20",
  muted: "text-white/70",
  total: "bg-ink text-acid border-t-[3px] border-magenta",
  charge: "bg-acid text-ink",
  primary: "bg-acid text-ink",
  secondary: "bg-cyan text-ink",
  tertiary: "bg-magenta text-white",
  ghost: "bg-[#1a1a1a] text-white",
  overlay: "bg-black/85",
  sheet: "bg-[#0f0f0f] text-white border-[3px] border-cyan shadow-[8px_8px_0_#ff1f8e]",
  sheetHead: "scanlines bg-club text-white border-b-[3px] border-magenta",
  badge18: "bg-magenta text-white border-2 border-white",
  scannerTone: "magenta",
  strip: "bg-[#151515] text-white border-t-[3px] border-cyan",
  modeOn: "bg-magenta text-white",
  modeOff: "bg-club text-cyan",
};

export function posTheme(venue: string): PosTheme {
  return venue === "MARHABA" ? MARHABA : CLUB;
}
