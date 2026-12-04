import { issuePreviousCard, scratchMutation } from "@/lib/scratch-server";

export function POST(request: Request) {
  return scratchMutation(request, issuePreviousCard);
}
