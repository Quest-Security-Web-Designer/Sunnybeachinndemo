import QRCode from "qrcode";

/** Server-rendered QR image (PNG data URL) so demo codes can be scanned from another device. */
export async function QrImage({ value, size = 180, alt, className = "" }: { value: string; size?: number; alt: string; className?: string }) {
  const src = await QRCode.toDataURL(value, { errorCorrectionLevel: "M", margin: 2, width: size * 2, color: { dark: "#0a0a0a", light: "#ffffff" } });
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} width={size} height={size} alt={alt} className={`border-[3px] border-ink bg-white ${className}`} />;
}
