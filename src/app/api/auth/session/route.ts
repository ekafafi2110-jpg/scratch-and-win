import { query } from "@/lib/auth/http";
import { session } from "@/lib/auth/server";

export function GET() {
  return query(() => session());
}
