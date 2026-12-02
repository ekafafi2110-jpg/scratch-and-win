type ResponseBody = { status?: string; error?: string };

export async function scratchRequest<T extends ResponseBody>(path: string, body: object, signal?: AbortSignal) {
  const response = await fetch(`/api/scratch${path}`, {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  return await response.json() as T;
}
