export function authDestination(session: {
  role: "manager" | "employee";
  mustChangePassword: boolean;
}) {
  if (session.mustChangePassword) return "/change-password";
  return session.role === "manager" ? "/manager" : "/employee";
}
