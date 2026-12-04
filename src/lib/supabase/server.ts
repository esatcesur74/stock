import "server-only";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies } from "next/headers";

export function supabaseEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY tanımlı değil");
  return { url, key };
}

/** "Beni hatırla" kapalıysa oturum çerezleri tarayıcı kapanınca silinir. */
export const REMEMBER_COOKIE = "ekip_remember";

export function authCookieOptions(options: CookieOptions | undefined, sessionOnly: boolean): CookieOptions {
  if (!sessionOnly || !options) return options ?? {};
  // Silme işlemleri (maxAge 0) olduğu gibi kalmalı
  if (options.maxAge === 0) return options;
  const rest = { ...options };
  delete rest.maxAge;
  delete rest.expires;
  return rest;
}

export async function createSupabaseServer(opts?: { sessionOnly?: boolean }) {
  const cookieStore = await cookies();
  const { url, key } = supabaseEnv();
  const sessionOnly = opts?.sessionOnly ?? cookieStore.get(REMEMBER_COOKIE)?.value === "0";
  return createServerClient(url, key, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (list) => {
        try {
          list.forEach(({ name, value, options }) => cookieStore.set(name, value, authCookieOptions(options, sessionOnly)));
        } catch {
          // Server Component içinde cookie yazılamaz; oturum proxy.ts'de yenilenir.
        }
      },
    },
  });
}
