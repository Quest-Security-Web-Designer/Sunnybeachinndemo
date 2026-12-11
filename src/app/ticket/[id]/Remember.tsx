"use client";
import { useEffect } from "react";

/** Remembers this pass on the guest's phone so the exit-sign QR opens a one-tap "I'm leaving" page. */
export default function Remember({ id }: { id: string }) {
  useEffect(() => {
    document.cookie = `sbi_t=${id}; max-age=${60 * 60 * 36}; path=/; samesite=lax`;
  }, [id]);
  return null;
}
