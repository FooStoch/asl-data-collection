import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { Suspense } from "react";

function SignedOutHome() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-8 bg-slate-50 px-6 text-center">
      <h1 className="max-w-4xl text-4xl font-bold leading-tight tracking-tight text-slate-900 sm:text-6xl">
        Please sign in or create an account to start recording!
      </h1>
      <div className="flex gap-3">
        <Link className="rounded-md bg-slate-900 px-5 py-3 font-medium text-white hover:bg-slate-700" href="/auth/login">Sign in</Link>
        <Link className="rounded-md border border-slate-300 bg-white px-5 py-3 font-medium text-slate-900 hover:bg-slate-100" href="/auth/sign-up">Create an account</Link>
      </div>
    </main>
  );
}

async function HomeContent() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (data?.claims) redirect("/protected");

  return <SignedOutHome />;
}

export default function Home() {
  return (
    <Suspense fallback={<SignedOutHome />}>
      <HomeContent />
    </Suspense>
  );
}
