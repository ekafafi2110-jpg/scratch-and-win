import { mutation, problem } from "@/lib/auth/http";
import { isAccountId } from "@/lib/auth/inputs";
import { resetStaffPassword } from "@/lib/auth/server";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return mutation(request, async () => {
    const { id } = await params;
    if (!isAccountId(id)) problem(400, "invalid_employee_id");
    return resetStaffPassword(id);
  });
}
