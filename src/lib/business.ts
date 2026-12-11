/**
 * Real business details. Use these EXACTLY; do not invent others.
 * Never claim: swimming pool, spa, gym, marina, casino, star rating, "best in Jamaica", awards, 24-hour security.
 * Never mention the old Shaw Park Beach Hotel.
 */
export const INN = {
  name: "Sunny Beach Inn",
  tagline: "Sunny Days, Irie Nights At Sunny Beach",
  owner: "Mrs Dibbs",
  website: "https://thesunnybeachinn.com",
  websiteLabel: "thesunnybeachinn.com",
  phone: "876-512-7421",
  phoneE164: "+18765127421",
  whatsappUrl: "https://wa.me/18765127421",
  instagram: "@sunnybeachinn",
  instagramUrl: "https://instagram.com/sunnybeachinn",
  email: "sunnybeachinnsp@gmail.com",
  address: "Cutlass Bay, Shaw Park Beach Road, Ocho Rios, St. Ann, Jamaica",
  locationNote: "About 1.9 miles east of downtown Ocho Rios",
  checkIn: "3 PM",
  checkOut: "11 AM",
  rooms: "Ocean-view Single and Double rooms with A/C and Wi-Fi",
  roomsBookingUrl: "https://thesunnybeachinn.com",
  amenities: [
    { key: "beach", title: "Private beach", text: "Loungers on our own stretch of sand at Cutlass Bay." },
    { key: "pier", title: "The pier", text: "Walk out over the bay." },
    { key: "terrace", title: "Waterfront terrace", text: "A tiled terrace right on the water." },
    { key: "lounge", title: "Lobby lounge", text: "Cool off inside." },
    { key: "games", title: "Games room", text: "Pool table and good company." },
    { key: "tennis", title: "Red-clay tennis court", text: "One red-clay court." },
  ],
} as const;

export const MARHABA = {
  name: "Marhaba",
  tagline: "Jamaican Centered with a Mediterranean Flair",
  meaning: '"Marhaba" means "welcome" in Arabic.',
  website: "https://marhabaochorios.com",
  websiteLabel: "marhabaochorios.com",
  phone: "876-548-1061",
  phoneTel: "+18765481061",
  services: ["Dine-in", "Take-out", "Delivery", "Reservations up to 30 days ahead", "Private events"],
} as const;

export const CLUB_INN = {
  name: "Club Inn",
  barLine: "A cool drink after a day in the sun.",
  clubLine: "Open every night",
  notStaying: "Not staying over? Make a night of it.",
  entryRate: "WhatsApp us for tonight's rate",
  whatsappUrl: "https://wa.me/18765127421?text=" + encodeURIComponent("Hi! What's tonight's Club Inn entry rate?"),
  phone: "876-512-7421",
  ageNotice: "18+ · Drink responsibly",
} as const;

export const NEARBY = [
  { name: "White River Reggae Park", distance: "8-min walk" },
  { name: "Coconut Grove Shopping Village", distance: "0.9 mi" },
  { name: "Dunn's River Falls", distance: "~16 min drive" },
  { name: "Ian Fleming International Airport", distance: "~18 min drive" },
  { name: "Blue Hole", distance: null },
  { name: "Mystic Mountain", distance: null },
  { name: "Dolphin Cove", distance: null },
] as const;

export function whatsappLink(text?: string): string {
  return text ? `${INN.whatsappUrl}?text=${encodeURIComponent(text)}` : INN.whatsappUrl;
}

/** Google Maps search for the inn's address (no API key, works on every phone). */
export const DIRECTIONS_URL = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(INN.address)}`;

/**
 * Google Calendar "add event" link: an all-day event on `visitDate` (YYYY-MM-DD) at the inn.
 * End date is exclusive, so it is the following day.
 */
export function calendarUrl(visitDate: string, title: string, details?: string): string {
  const start = visitDate.replace(/-/g, "");
  const d = new Date(`${visitDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  const end = d.toISOString().slice(0, 10).replace(/-/g, "");
  const p = new URLSearchParams({ action: "TEMPLATE", text: title, dates: `${start}/${end}`, location: INN.address });
  if (details) p.set("details", details);
  return `https://calendar.google.com/calendar/render?${p.toString()}`;
}
