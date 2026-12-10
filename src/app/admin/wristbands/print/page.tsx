import Link from "next/link";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ADMIN_ROLES } from "@/lib/roles";
import { QrImage } from "@/components/admin/manage/Qr";
import { PrintButton } from "@/components/admin/manage/WristbandTools";
import { sp } from "@/components/admin/manage/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Print wristband codes · Admin" };

const MAX = 120;

/** Printable sheet of UNLINKED wristband codes: stand-ins for the pre-printed bands. */
export default async function PrintWristbands({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePageUser(ADMIN_ROLES);
  const p = await searchParams;
  const limit = Math.max(1, Math.min(MAX, Number(sp(p.n)) || 40));
  const [bands, freeTotal] = await Promise.all([
    prisma.wristband.findMany({ where: { active: true, accountId: null }, orderBy: { createdAt: "asc" }, take: limit }),
    prisma.wristband.count({ where: { active: true, accountId: null } }),
  ]);
  return (
    <div>
      <style>{`@media print {
        @page { size: A4; margin: 10mm; }
        body { background: #fff !important; }
        main { max-width: none !important; padding: 0 !important; }
        .band { break-inside: avoid; box-shadow: none !important; }
      }`}</style>
      <div className="no-print mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-bold">
            <Link href="/admin/wristbands" className="underline">
              ← Wristbands
            </Link>
          </p>
          <h1 className="font-display text-5xl">Print wristband codes</h1>
          <p className="text-sm font-semibold">
            Showing {bands.length} of {freeTotal} unlinked codes. Cut them out as stand-ins for the pre-printed bands, then link them to guests at the gate.
          </p>
        </div>
        <form method="get" className="flex items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-extrabold uppercase">How many (max {MAX})</span>
            <input name="n" type="number" min={1} max={MAX} defaultValue={limit} className="w-28 border-[3px] border-ink px-3 py-2 font-bold" />
          </label>
          <button className="poster-btn bg-white text-ink">Show</button>
          <PrintButton />
        </form>
      </div>
      {bands.length === 0 ? (
        <p className="poster-card bg-white p-6 font-display text-3xl">NO UNLINKED CODES. GENERATE SOME FIRST.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 print:grid-cols-4 print:gap-2">
          {bands.map((b, i) => (
              <li key={b.id} className="band flex flex-col items-center gap-1 border-[3px] border-dashed border-ink bg-white p-2 text-center">
                <p className="font-display text-lg leading-none">SUNNY BEACH INN</p>
                <QrImage value={b.code} size={130} alt={`Wristband code ${i + 1}`} className="border-0" />
                <p className="font-mono text-[10px] font-bold">{b.code.slice(5, 13)}</p>
                <p className="text-[9px] font-extrabold uppercase tracking-wider">Wristband · link at the gate</p>
              </li>
          ))}
        </ul>
      )}
    </div>
  );
}
