import { jsonBody, mutation, problem } from "@/lib/auth/http";
import { parsePasswordChange } from "@/lib/auth/inputs";
import { changePassword } from "@/lib/auth/server";

export function POST(request: Request) {
  return mutation(request, async () => {
    const passwords = parsePasswordChange(await jsonBody(request));
    if (!passwords) problem(400, "invalid_password_input");
    await changePassword(passwords);
  });
}
