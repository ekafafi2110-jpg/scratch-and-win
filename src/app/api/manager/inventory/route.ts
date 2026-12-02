import { jsonBody, mutation } from "@/lib/auth/http";
import { inventoryMutation } from "@/lib/manager/inventory";

export function POST(request: Request) {
  return mutation(request, async () => inventoryMutation(await jsonBody(request)));
}
