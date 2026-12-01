const noStore = { "Cache-Control": "no-store" };

export class HttpProblem extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

export function problem(status: number, code: string): never {
  throw new HttpProblem(status, code);
}

export function appOrigin(): URL {
  const value = process.env.SCRATCH_APP_ORIGIN;
  if (!value) throw new Error("Missing SCRATCH_APP_ORIGIN");
  const url = new URL(value);
  const isLocalHttp = url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !isLocalHttp) || url.origin !== value) {
    throw new Error("Invalid SCRATCH_APP_ORIGIN");
  }
  return url;
}

export async function jsonBody(request: Request): Promise<unknown> {
  const mediaType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "application/json") problem(415, "json_required");

  try {
    return await request.json();
  } catch {
    return problem(400, "invalid_json");
  }
}

type Handler = () => Promise<unknown>;

export async function query(handler: Handler): Promise<Response> {
  try {
    const result = await handler();
    if (result === undefined) return new Response(null, { status: 204, headers: noStore });
    return Response.json(result, { headers: noStore });
  } catch (error) {
    const { status, code } = error instanceof HttpProblem
      ? error
      : { status: 500, code: "internal_error" };
    return Response.json({ error: code }, { status, headers: noStore });
  }
}

export function mutation(request: Request, handler: Handler): Promise<Response> {
  return query(async () => {
    if (request.headers.get("origin") !== appOrigin().origin) problem(403, "origin_denied");
    return handler();
  });
}
