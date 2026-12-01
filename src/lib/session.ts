import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, verifySession } from "./auth";

export async function currentMember(): Promise<string | null> {
  const jar = await cookies();
  return verifySession(jar.get(SESSION_COOKIE)?.value);
}

/** Use in every protected page, action and route handler. */
export async function requireMember(): Promise<string> {
  const m = await currentMember();
  if (!m) redirect("/login");
  return m;
}
