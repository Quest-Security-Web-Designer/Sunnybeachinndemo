import "./patron.css";

export const HOTEL_URL = "https://www.thesunnybeachinn.com";
export const PHONE = "876-512-7421";
export const TEL = "tel:+18765127421";
export const WHATSAPP = "https://wa.me/18765127421";
export const EMAIL = "sunnybeachinnsp@gmail.com";

export function WhatsAppIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" width="20" height="20">
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4a.5.5 0 0 0 0-.5l-.8-1.9c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.2 2.2 2.2 0 0 0 .1-1.3c0-.1-.2-.2-.4-.3z" />
    </svg>
  );
}

/** Guest-facing pages: hotel header (logo back to the hotel website) and contact footer, in the hotel website's style. */
export default function PatronShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="sbi">
      <header className="p-head">
        <div className="p-wrap p-head-in">
          <a href={HOTEL_URL} className="p-logo" aria-label="Sunny Beach Inn — back to the hotel website">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/sunny-beach-inn-logo.webp" alt="Sunny Beach Inn" width={875} height={250} />
          </a>
          <nav className="p-nav" aria-label="Hotel">
            <a href={HOTEL_URL} className="p-navlink">Hotel website</a>
            <a href={TEL} className="p-btn p-btn-line p-btn-sm">Call</a>
          </nav>
        </div>
      </header>
      {children}
      <footer className="p-foot">
        <div className="p-wrap p-foot-in">
          <div>
            <div className="p-foot-name">Sunny Beach Inn</div>
            <p>Cutlass Bay, Shaw Park Beach Road<br />Ocho Rios, Jamaica</p>
          </div>
          <ul className="p-foot-links">
            <li>Phone: <a href={TEL}>{PHONE}</a></li>
            <li>WhatsApp: <a href={WHATSAPP} target="_blank" rel="noopener">{PHONE}</a></li>
            <li>Email: <a href={`mailto:${EMAIL}`}>{EMAIL}</a></li>
          </ul>
          <a href={HOTEL_URL} className="p-btn p-btn-line-light">Back to thesunnybeachinn.com</a>
        </div>
        <div className="p-wrap p-copy">© {new Date().getFullYear()} Sunny Beach Inn, Cutlass Bay, Ocho Rios, Jamaica.</div>
      </footer>
    </div>
  );
}
