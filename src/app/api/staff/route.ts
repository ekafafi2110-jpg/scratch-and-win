import { jsonBody, mutation, problem, query } from "@/lib/auth/http";
import { parseUsername } from "@/lib/auth/inputs";
import { createStaff, listStaff } from "@/lib/auth/server";

export function GET() {
  return query(listStaff);
}

export function POST(request: Request) {
  return mutation(request, async () => {
    const username = parseUsername(await jsonBody(request));
    if (!username) problem(400, "invalid_username");
    return createStaff(username);
  });
}
