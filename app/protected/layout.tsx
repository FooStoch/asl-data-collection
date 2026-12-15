import { AuthButton } from "@/components/auth-button";
import Link from "next/link";
import { Suspense } from "react";

export default function ProtectedLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-slate-50">
      <nav className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-5">
          <Link href="/" className="font-semibold text-slate-900">ASL Data Collection</Link>
          <Suspense><AuthButton /></Suspense>
        </div>
      </nav>
      <div className="mx-auto max-w-5xl px-5 py-10">{children}</div>
    </main>
  );
}
