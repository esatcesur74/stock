import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { t } from "@/i18n";
import { createSupabaseServer, REMEMBER_COOKIE } from "@/lib/supabase/server";
import { Submit } from "@/components/submit";

const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");

/** Stores the choice; with "remember me" off, session cookies are cleared when the browser closes. */
async function setRemember(fd: FormData) {
  const remember = fd.get("remember") === "on";
  const store = await cookies();
  store.set(REMEMBER_COOKIE, remember ? "1" : "0", { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", httpOnly: true, secure: true });
  return !remember;
}

async function login(formData: FormData) {
  "use server";
  const sessionOnly = await setRemember(formData);
  const supabase = await createSupabaseServer({ sessionOnly });
  const { error } = await supabase.auth.signInWithPassword({
    email: String(formData.get("email")),
    password: String(formData.get("password")),
  });
  if (error) redirect(`/login?error=${encodeURIComponent(error.message)}`);
  redirect("/dashboard");
}

async function signup(formData: FormData) {
  "use server";
  const sessionOnly = await setRemember(formData);
  const supabase = await createSupabaseServer({ sessionOnly });
  const { data, error } = await supabase.auth.signUp({
    email: String(formData.get("email")),
    password: String(formData.get("password")),
    options: { emailRedirectTo: `${appUrl()}/auth/confirm` },
  });
  if (error) redirect(`/login?error=${encodeURIComponent(error.message)}`);
  if (!data.session) redirect("/login?info=check");
  redirect("/onboarding");
}

async function forgot(formData: FormData) {
  "use server";
  const email = String(formData.get("email") ?? "").trim();
  if (!email) redirect(`/login?error=${encodeURIComponent("Enter your email first.")}`);
  const supabase = await createSupabaseServer();
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${appUrl()}/auth/confirm?next=/reset-password` });
  if (error) redirect(`/login?error=${encodeURIComponent(error.message)}`);
  redirect("/login?info=reset");
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; info?: string }> }) {
  const sp = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form className="card w-full max-w-sm space-y-3">
        <h1 className="text-xl font-semibold">{t.app.name}</h1>
        <p className="text-sm text-neutral-500">{t.auth.title}</p>
        {sp.error && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{sp.error}</p>}
        {sp.info && (
          <p className="rounded bg-green-50 p-2 text-sm text-green-700">{sp.info === "reset" ? t.auth.resetSent : t.auth.checkEmail}</p>
        )}
        <label className="block">
          <span className="label">{t.auth.email}</span>
          <input className="input" type="email" name="email" required autoComplete="email" />
        </label>
        <label className="block">
          <span className="label">{t.auth.password}</span>
          <input className="input" type="password" name="password" required minLength={8} autoComplete="current-password" />
        </label>
        <div className="flex items-center justify-between text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" name="remember" defaultChecked /> {t.auth.remember}
          </label>
          <Submit className="text-neutral-600 underline" formAction={forgot} formNoValidate>
            {t.auth.forgot}
          </Submit>
        </div>
        <div className="flex gap-2">
          <Submit className="btn flex-1" formAction={login}>
            {t.auth.login}
          </Submit>
          <Submit className="btn-secondary flex-1" formAction={signup}>
            {t.auth.signup}
          </Submit>
        </div>
      </form>
    </main>
  );
}
