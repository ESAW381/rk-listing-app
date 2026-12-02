import Link from "next/link";
import { requireMember } from "@/lib/session";
import { pendingPriceApprovals } from "@/lib/repo";
import { logout } from "@/app/actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await requireMember();
  const pending = (await pendingPriceApprovals()).length;
  return (
    <div className="min-h-screen">
      <header className="border-b border-linen-line bg-white/90 backdrop-blur supports-[backdrop-filter]:bg-white/75 sticky top-0 z-30">
        <nav className="mx-auto flex max-w-6xl items-center gap-6 px-6 py-3 text-sm" aria-label="Main">
          <Link href="/" className="font-display text-[1.05rem] font-semibold tracking-tight text-zinc-900">Rug &amp; Kilim <span className="font-normal text-zinc-500">listings</span></Link>
          <Link href="/" className="text-zinc-600 hover:text-zinc-900">Batches</Link>
          <Link href="/approvals" className="text-zinc-600 hover:text-zinc-900">
            Price approvals
            {pending > 0 && <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900">{pending}</span>}
          </Link>
          <Link href="/settings" className="text-zinc-600 hover:text-zinc-900">Settings</Link>
          <div className="ml-auto flex items-center gap-3 text-zinc-600">
            <span>Signed in as <strong className="font-medium text-zinc-900">{me}</strong></span>
            <form action={logout}><button className="btn-ghost-sm">Sign out</button></form>
          </div>
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
    </div>
  );
}
