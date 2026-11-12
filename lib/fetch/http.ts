import { NextResponse } from "next/server";
import { FetchInputError } from "./ingest";

/** Runs an API handler: a caller's mistake is a 400 with the reason, anything else a 500. */
export async function respond(work: () => Promise<unknown>): Promise<NextResponse> {
  try {
    return NextResponse.json({ ok: true, ...((await work()) as object) });
  } catch (err) {
    if (err instanceof FetchInputError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: 400 });
    }
    console.error("fetch api:", err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Server error" },
      { status: 500 },
    );
  }
}

export async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new FetchInputError("The request body must be JSON.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new FetchInputError("The request body must be a JSON object.");
  }
  return body as Record<string, unknown>;
}
