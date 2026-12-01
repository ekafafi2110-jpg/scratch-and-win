import { jsonBody, mutation, problem, query } from "@/lib/auth/http";
import { parseStaffDisplayName, parseUsername } from "@/lib/auth/inputs";
import { createStaff, listStaff } from "@/lib/auth/server";

export function GET() {
  return query(listStaff);
}

export function POST(request: Request) {
  return mutation(request, async () => {
    const input = await jsonBody(request);
    const username = parseUsername(input);
    if (!username) problem(400, "invalid_username");
    const displayName = parseStaffDisplayName(input);
    if (!displayName) problem(400, "invalid_display_name");
    return createStaff(username, displayName);
  });
}
