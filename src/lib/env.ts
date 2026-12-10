/** Centralised environment access. Secrets fall back to dev values ONLY outside production. */
const isProd = process.env.NODE_ENV === "production";

function secret(name: string, devFallback: string): string {
  const v = process.env[name];
  if (v && v.length >= 16) return v;
  if (isProd) throw new Error(`${name} must be set (min 16 chars) in production`);
  return devFallback;
}

export const env = {
  get qrSecret() {
    return secret("QR_SIGNING_SECRET", "dev-qr-secret-change-me-0123456789abcdef");
  },
  get authSecret() {
    return secret("AUTH_SECRET", "dev-auth-secret-change-me-0123456789abcdef");
  },
  get paymentSimSecret() {
    return secret("PAYMENT_SIM_SECRET", "dev-sim-secret-change-me-0123456789");
  },
  get cronSecret() {
    return process.env.CRON_SECRET ?? "";
  },
  get resendKey() {
    return process.env.RESEND_API_KEY ?? "";
  },
  get emailFrom() {
    return process.env.EMAIL_FROM || "Sunny Beach Inn <onboarding@resend.dev>";
  },
  get demoMode() {
    return (process.env.DEMO_MODE ?? "true") !== "false";
  },
  get appUrl() {
    const explicit = process.env.NEXT_PUBLIC_APP_URL;
    if (explicit) return explicit.replace(/\/$/, "");
    const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
    if (vercel) return `https://${vercel}`;
    return "http://localhost:3000";
  },
};
