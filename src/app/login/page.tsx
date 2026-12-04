import { redirect } from "next/navigation";
import { t } from "@/i18n";
import { createSupabaseServer } from "@/lib/supabase/server";

async function login(formData: FormData) {
  "use server";
  const supabase = await createSupabaseServer();
  const { error } = await supabase.auth.signInWithPassword({
    email: String(formData.get("email")),
    password: String(formData.get("password")),
  });
  if (error) redirect(`/login?error=${encodeURIComponent(error.message)}`);
  redirect("/dashboard");
}

async function signup(formData: FormData) {
  "use server";
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.auth.signUp({
    email: String(formData.get("email")),
    password: String(formData.get("password")),
    options: { emailRedirectTo: `${(process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "")}/auth/confirm` },
  });
  if (error) redirect(`/login?error=${encodeURIComponent(error.message)}`);
  if (!data.session) redirect("/login?info=check");
  redirect("/onboarding");
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; info?: string }> }) {
  const sp = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form className="card w-full max-w-sm space-y-3">
        <h1 className="text-xl font-semibold">{t.app.name}</h1>
        <p className="text-sm text-neutral-500">{t.auth.title}</p>
        {sp.error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{sp.error}</p>}
        {sp.info && <p className="rounded bg-green-50 p-2 text-sm text-green-700">{t.auth.checkEmail}</p>}
        <label className="block">
          <span className="label">{t.auth.email}</span>
          <input className="input" type="email" name="email" required autoComplete="email" />
        </label>
        <label className="block">
          <span className="label">{t.auth.password}</span>
          <input className="input" type="password" name="password" required minLength={8} autoComplete="current-password" />
        </label>
        <div className="flex gap-2">
          <button className="btn flex-1" formAction={login}>
            {t.auth.login}
          </button>
          <button className="btn-secondary flex-1" formAction={signup}>
            {t.auth.signup}
          </button>
        </div>
      </form>
    </main>
  );
}
