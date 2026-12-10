import type { Settings } from "@prisma/client";
import { prisma, type Tx } from "./db";

export type { Settings };

/** Load the singleton settings row, creating it with defaults if missing. */
export async function getSettings(tx: Tx | typeof prisma = prisma): Promise<Settings> {
  const s = await tx.settings.findUnique({ where: { id: 1 } });
  if (s) return s;
  return tx.settings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
}

export const PROVIDER_IDS = ["wipay", "lynk"] as const;
export type OnlineProviderId = (typeof PROVIDER_IDS)[number];
