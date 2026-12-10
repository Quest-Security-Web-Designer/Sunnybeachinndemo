/** Payment brand marks drawn in SVG/CSS (no third-party logo files). Decorative; always paired with text. */

export function VisaMark({ className = "h-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 40" className={className} role="img" aria-label="Visa">
      <rect width="64" height="40" rx="5" fill="#1A1F71" />
      <text x="32" y="27" textAnchor="middle" fontFamily="Arial Black, Arial, sans-serif" fontWeight="900" fontStyle="italic" fontSize="17" fill="#fff" letterSpacing="0.5">
        VISA
      </text>
      <rect x="6" y="31" width="52" height="3" fill="#F7B600" />
    </svg>
  );
}

export function MastercardMark({ className = "h-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 40" className={className} role="img" aria-label="Mastercard">
      <rect width="64" height="40" rx="5" fill="#111" />
      <circle cx="26" cy="20" r="11" fill="#EB001B" />
      <circle cx="38" cy="20" r="11" fill="#F79E1B" />
      <path d="M32 10.8a11 11 0 0 1 0 18.4 11 11 0 0 1 0-18.4Z" fill="#FF5F00" />
    </svg>
  );
}

export function CardMarks() {
  return (
    <span className="flex gap-1">
      <VisaMark className="h-7" />
      <MastercardMark className="h-7" />
    </span>
  );
}

/** Lynk-style wallet mark (approximation for the simulated screen; not the real logo). */
export function LynkMark({ className = "h-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 72 32" className={className} role="img" aria-label="Lynk">
      <rect width="72" height="32" rx="16" fill="#0B2B33" />
      <circle cx="16" cy="16" r="9" fill="none" stroke="#2EE6C5" strokeWidth="3" />
      <circle cx="24" cy="16" r="9" fill="none" stroke="#2EE6C5" strokeWidth="3" opacity=".6" />
      <text x="51" y="21" textAnchor="middle" fontFamily="Arial, sans-serif" fontWeight="800" fontSize="14" fill="#fff">
        lynk
      </text>
    </svg>
  );
}
