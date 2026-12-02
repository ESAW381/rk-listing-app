import { redirect } from "next/navigation";
import { teamMembers } from "@/lib/auth";
import { currentMember } from "@/lib/session";
import { LoginForm } from "./LoginForm";

export default async function LoginPage() {
  if (await currentMember()) redirect("/");
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="card w-full max-w-sm p-6">
        <h1 className="text-2xl font-semibold">Rug &amp; Kilim listings</h1>
        <p className="mt-1 text-sm text-zinc-600">Sign in with your name and the team password.</p>
        <LoginForm members={teamMembers()} />
      </div>
    </main>
  );
}
