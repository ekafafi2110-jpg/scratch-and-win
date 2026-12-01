import { jsonBody, mutation, problem } from "@/lib/auth/http";
import { parseCredentials } from "@/lib/auth/inputs";
import { login } from "@/lib/auth/server";

export function POST(request: Request) {
  return mutation(request, async () => {
    const credentials = parseCredentials(await jsonBody(request));
    if (!credentials) problem(400, "invalid_login_input");
    return login(credentials);
  });
}
