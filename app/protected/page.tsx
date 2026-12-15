import { redirect } from "next/navigation";
import { RecordingApp } from "@/components/recording-app";
import { createClient } from "@/lib/supabase/server";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Suspense } from "react";

async function ProtectedContent() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims) redirect("/auth/login");

  const contents = await readFile(path.join(process.cwd(), "data", "Random English Sentences.txt"), "utf8");
  const sentences = contents.replace(/^\uFEFF/, "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return <RecordingApp sentences={sentences} />;
}

export default function ProtectedPage() {
  return (
    <Suspense fallback={<p className="text-slate-600">Loading your recording workspace...</p>}>
      <ProtectedContent />
    </Suspense>
  );
}
