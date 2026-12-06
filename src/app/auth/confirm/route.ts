import { type EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServer } from "@/lib/supabase/server";

/** Supabase e-posta linkleri (doğrulama, şifre sıfırlama) buraya döner. */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const token_hash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const code = searchParams.get("code");
  // Sadece uygulama içi yollara yönlendir
  const nextParam = searchParams.get("next");
  const next = nextParam && nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : type === "recovery" ? "/reset-password" : "/dashboard";
  const supabase = await createSupabaseServer();

  const { error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : token_hash && type
      ? await supabase.auth.verifyOtp({ type, token_hash })
      : { error: new Error("Invalid link") };
  if (error) return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent("The link is invalid or has expired.")}`, origin));
  return NextResponse.redirect(new URL(next, origin));
}
