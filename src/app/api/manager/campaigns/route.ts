import { jsonBody, mutation } from "@/lib/auth/http";
import { campaignMutation } from "@/lib/manager/server";

export function POST(request: Request) {
  return mutation(request, async () => campaignMutation(await jsonBody(request)));
}
