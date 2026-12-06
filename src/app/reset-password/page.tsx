import { redirect } from "next/navigation";
import { t } from "@/i18n";
import { createSupabaseServer } from "@/lib/supabase/server";
import { Submit } from "@/components/submit";

async function save(fd: FormData) {
  "use server";
  const password = String(fd.get("password") ?? "");
  if (password.length < 8) redirect(`/reset-password?error=${encodeURIComponent("Password must be at least 8 characters.")}`);
  if (password !== String(fd.get("password2") ?? "")) redirect(`/reset-password?error=${encodeURIComponent("Passwords don't match.")}`);
  const supabase = await createSupabaseServer();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) redirect(`/reset-password?error=${encodeURIComponent(error.message)}`);
  redirect("/dashboard");
}

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form action={save} className="card w-full max-w-sm space-y-3">
        <h1 className="text-xl font-semibold">{t.auth.newPassword}</h1>
        {sp.error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{sp.error}</p>}
        <label className="block">
          <span className="label">{t.auth.password}</span>
          <input className="input" type="password" name="password" required minLength={8} autoComplete="new-password" />
        </label>
        <label className="block">
          <span className="label">{t.auth.passwordAgain}</span>
          <input className="input" type="password" name="password2" required minLength={8} autoComplete="new-password" />
        </label>
        <Submit className="btn w-full">{t.common.save}</Submit>
      </form>
    </main>
  );
}
