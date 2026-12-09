import type { CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { authDestination } from "@/lib/auth/destination";
import { HttpProblem } from "@/lib/auth/http";
import { authCookieName, managerNavigationSession, session } from "@/lib/auth/server";

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  if (pathname === "/scratch") {
    const response = NextResponse.next();
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Cross-Origin-Resource-Policy", "same-origin");
    return response;
  }
  const updates: { name: string; value: string; options: CookieOptions }[] = [];
  let destination = "/login";

  if (request.cookies.getAll().some(({ name }) =>
    name === authCookieName || name.startsWith(`${authCookieName}.`)
  )) {
    try {
      const readSession = pathname === "/manager" || pathname.startsWith("/manager/") ? managerNavigationSession : session;
      destination = authDestination(await readSession({
        getAll: () => request.cookies.getAll(),
        setAll: (cookies) => {
          for (const cookie of cookies) {
            request.cookies.set(cookie.name, cookie.value);
            updates.push(cookie);
          }
        },
      }));
    } catch (error) {
      if (!(error instanceof HttpProblem) || (error.status !== 401 && error.status !== 403)) {
        throw error;
      }
    }
  }

  const allowed = pathname === destination || (destination === "/manager" && pathname.startsWith("/manager/"));
  const response = allowed
    ? NextResponse.next({ request: { headers: request.headers } })
    : NextResponse.redirect(new URL(destination, request.url));
  for (const { name, value, options } of updates) response.cookies.set(name, value, options);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  matcher: ["/", "/login", "/change-password", "/manager/:path*", "/employee", "/scratch"],
};
