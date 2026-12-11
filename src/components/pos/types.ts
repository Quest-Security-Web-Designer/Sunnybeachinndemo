import type { AccountStatus, PassType } from "@prisma/client";

/** Shapes shared by the POS API routes and the POS client. */
export type PosMenuItem = { id: string; name: string; category: string; priceJmd: number; is18Plus: boolean };

export type PosAccount = {
  name: string;
  bookingRef: string;
  passType: PassType;
  passName: string;
  headcount: number;
  status: AccountStatus;
  balance: number;
  creditsExpireAt: string;
  creditsExpired: boolean;
  via: "qr" | "wristband";
  bandLabel: string | null;
};

export type PosLookupResponse = { ok: boolean; result: string; message: string; account?: PosAccount };

export type PosSaleResponse =
  | {
      ok: true;
      orderId: string;
      totalJmd: number;
      method: "credits" | "card" | "lynk" | "cash";
      balanceAfter?: number;
      account?: PosAccount;
      lines: { name: string; qty: number; unitPriceJmd: number }[];
      ref: string | null;
      at: string;
      /** A retry of a sale that was already recorded: this is the original receipt. */
      replayed?: boolean;
    }
  | { ok: false; result: string; message: string; account?: PosAccount; totalJmd?: number };

export type PosTopUpResponse =
  | { ok: true; balanceAfter: number; amountJmd: number; method: "card" | "lynk" | "cash"; account: PosAccount; ref: string | null; at: string; replayed?: boolean }
  | { ok: false; result: string; message: string; account?: PosAccount };

type Bucket = { count: number; totalJmd: number; byMethod: Record<string, { count: number; totalJmd: number }> };
export type PosSummary = { date: string; sales: Bucket; topUps: Bucket; mine: { count: number; totalJmd: number; topUpCount: number; topUpJmd: number } };
