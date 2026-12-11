/** Words that make a "name" a role or place label (e.g. "Front Office Admin", "Marhaba Manager", "Gate Team"). */
const ROLE_WORDS = /^(front|office|admin|administrator|gate|team|marhaba|club|inn|bar|bartender|night|manager|server|staff|owner|security|reception|desk|cashier|kitchen)$/i;

/** "Mrs Dibbs" stays "Mrs Dibbs"; "Kemar Reid" becomes "Kemar"; role-style names ("Front Office Admin") stay whole. */
export function greetName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (/^(mrs?|ms|miss|dr)\.?$/i.test(parts[0] ?? "")) return parts.slice(0, 2).join(" ");
  if (parts.length > 1 && ROLE_WORDS.test(parts[0] ?? "")) return parts.join(" ");
  return parts[0] ?? name;
}
