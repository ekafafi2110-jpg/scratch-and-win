const noStore = { "Cache-Control": "no-store" };

export class HttpProblem extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

export function problem(status: number, code: string): never {
  throw new HttpProblem(status, code);
}

function configuredOrigin(value: string): URL {
  const url = new URL(value);
  const isLocalHttp = url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !isLocalHttp) || url.origin !== value) {
    throw new Error("Invalid SCRATCH_APP_ORIGIN");
  }
  return url;
}

function isPreview() {
  return process.env.VERCEL_ENV === "preview";
}

function appOrigin() {
  const value = process.env.SCRATCH_APP_ORIGIN;
  if (!value) throw new Error("Missing SCRATCH_APP_ORIGIN");
  return configuredOrigin(value);
}

export function usesSecureCookies() {
  return isPreview() || appOrigin().protocol === "https:";
}

function mutationOrigin(request: Request): URL {
  const origin = request.headers.get("origin");
  if (!isPreview()) {
    const configured = appOrigin();
    if (origin === configured.origin) return configured;
    return problem(403, "origin_denied");
  }

  const host = request.headers.get("host")?.toLowerCase();
  const fixed = process.env.SCRATCH_APP_ORIGIN;
  const origins = fixed ? [configuredOrigin(fixed)] : [];
  for (const hostname of [process.env.VERCEL_BRANCH_URL, process.env.VERCEL_URL]) {
    // Vercel supplies a bare hostname for each generated URL.
    if (hostname && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(hostname)) {
      origins.push(new URL(`https://${hostname}`));
    }
  }

  const matched = origins.find((url) =>
    url.protocol === "https:" && url.origin === origin && url.host === host);
  return matched ?? problem(403, "origin_denied");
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

export function mutation(request: Request, handler: (origin: URL) => Promise<unknown>): Promise<Response> {
  return query(async () => handler(mutationOrigin(request)));
}
