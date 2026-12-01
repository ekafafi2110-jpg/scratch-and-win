import { mutation } from "@/lib/auth/http";
import { logout } from "@/lib/auth/server";

export function POST(request: Request) {
  return mutation(request, logout);
}
