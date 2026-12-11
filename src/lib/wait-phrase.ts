/** Human wait phrase for a retry-after in seconds: "about a minute", "about 11 minutes" (never "664s"). */
export function waitPhrase(retryAfterSec: number): string {
  const mins = Math.max(1, Math.ceil(retryAfterSec / 60));
  return mins === 1 ? "about a minute" : `about ${mins} minutes`;
}
