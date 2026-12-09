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
      <header className="sticky top-0 z-30 border-b border-indigo-800 bg-indigo-700 text-white [&_:focus-visible]:outline-white shadow-[0_1px_3px_rgb(30_27_75/0.25)]">
        <nav className="mx-auto flex max-w-6xl items-center gap-6 px-6 py-3 text-sm" aria-label="Main">
          <Link href="/" className="font-display text-[1.05rem] font-semibold tracking-tight text-white">Rug &amp; Kilim <span className="font-normal text-indigo-200">listings</span></Link>
          <Link href="/" className="text-indigo-100 transition-colors duration-150 hover:text-white">Batches</Link>
          <Link href="/approvals" className="text-indigo-100 transition-colors duration-150 hover:text-white">
            Price approvals
            {pending > 0 && <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900">{pending}</span>}
          </Link>
          <Link href="/uploads" className="text-indigo-100 transition-colors duration-150 hover:text-white">Uploads</Link>
          <Link href="/settings" className="text-indigo-100 transition-colors duration-150 hover:text-white">Settings</Link>
          <div className="ml-auto flex items-center gap-3 text-indigo-100">
            <span>Signed in as <strong className="font-medium text-white">{me}</strong></span>
            <form action={logout}><button className="inline-flex items-center rounded-md px-2 py-1 text-xs font-medium text-indigo-100 ring-1 ring-inset ring-indigo-400/60 transition-colors duration-150 hover:bg-indigo-600 hover:text-white">Sign out</button></form>
          </div>
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
    </div>
  );
}
