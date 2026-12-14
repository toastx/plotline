import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";

/**
 * OAuth return (X, Google): exchange the PKCE code for a session and store it in cookies, then go back to the app.
 * Sign in with Solana never comes through here. There is no proxy/middleware: nothing on the Next server reads the
 * session (Rust verifies the JWT), so the browser SDK's own refresh keeps the cookies current.
 */
export async function GET(req: NextRequest) {
  const { searchParams, origin } = req.nextUrl;
  const fail = (message: string) => NextResponse.redirect(new URL(`/?auth_error=${encodeURIComponent(message)}`, origin));
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return fail("Login is not configured");

  const code = searchParams.get("code");
  const denied = searchParams.get("error_description");
  if (denied || !code) return fail(denied ?? "Missing authorization code");

  const next = searchParams.get("next") ?? "/";
  const target = next.startsWith("/") && !next.startsWith("//") ? next : "/"; // same-origin paths only

  const store = await cookies();
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => list.forEach(({ name, value, options }) => store.set(name, value, options)),
    },
  });
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return fail(error.message);
  const done = new URL(target, origin);
  done.searchParams.set("signin", "1"); // the page renders "Signing you in…" on first paint
  return NextResponse.redirect(done);
}
