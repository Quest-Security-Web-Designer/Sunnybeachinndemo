/**
 * HTTP error type + JSON conversion. Kept free of next/* imports so lib modules (sales.ts, ...) and the
 * node:test suite can use it outside the Next.js runtime.
 */
export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

/** Wrap a route handler: converts HttpError into JSON responses. */
export function jsonError(e: unknown): Response {
  if (e instanceof HttpError) return Response.json({ error: e.message, code: e.code }, { status: e.status });
  console.error(e);
  return Response.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}
