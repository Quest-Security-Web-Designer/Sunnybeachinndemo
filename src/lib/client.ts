"use client";

/** Stable per-tablet id, stored in localStorage and sent as x-device-id for scan/activity logs. */
export function getDeviceId(): string {
  if (typeof window === "undefined") return "server";
  let id = localStorage.getItem("sbi_device_id");
  if (!id) {
    id = "dev-" + crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    localStorage.setItem("sbi_device_id", id);
  }
  return id;
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public data?: unknown) {
    super(message);
  }
}

/** JSON fetch helper for staff/patron UIs. Throws ApiError with the server's message. */
export async function api<T = unknown>(path: string, body?: unknown, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    ...init,
    headers: { "content-type": "application/json", "x-device-id": getDeviceId(), ...(init.headers ?? {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? `Request failed (${res.status})`, data);
  return data as T;
}
