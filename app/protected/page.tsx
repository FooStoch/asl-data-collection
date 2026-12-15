import { redirect } from "next/navigation";
import { RecordingApp } from "@/components/recording-app";
import { createClient } from "@/lib/supabase/server";
import { readFile } from "node:fs/promises";
import path from "node:path";

export default async function ProtectedPage() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims) redirect("/auth/login");

  const contents = await readFile(path.join(process.cwd(), "data", "Random English Sentences.txt"), "utf8");
  const sentences = contents.replace(/^\uFEFF/, "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return <RecordingApp sentences={sentences} />;
}
