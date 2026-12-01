import { jsonBody, mutation, problem } from "@/lib/auth/http";
import { isAccountId, parseStaffPatch } from "@/lib/auth/inputs";
import { updateStaff } from "@/lib/auth/server";

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return mutation(request, async () => {
    const { id } = await params;
    const patch = parseStaffPatch(await jsonBody(request));
    if (!isAccountId(id) || !patch) problem(400, "invalid_employee_update");
    await updateStaff(id, patch);
  });
}
