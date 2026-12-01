import { NextResponse, type NextRequest } from "next/server";
import { appOrigin, createAuthContext } from "../../../lib/auth/server";
import { safeNext, withAuthNext } from "../../../lib/auth/policy";

export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const destination = safeNext(params.get("next"));
  const type = params.get("type");
  const passwordPage = destination === "/settings/password";
  const after = passwordPage ? safeNext(params.get("after")) : destination;
  const failure = () => NextResponse.redirect(new URL(withAuthNext("/login?error=confirmation", after), request.nextUrl.origin));
  try {
    const auth = createAuthContext(request);
    // OAuth provider errors are untrusted query parameters; map them to one
    // fixed, non-reflective app state so the login screen can show recovery.
    const oauthError = request.nextUrl.searchParams.get("from") === "google"
      && (request.nextUrl.searchParams.has("error") || request.nextUrl.searchParams.has("error_code"));
    if (oauthError) {
      const recovery = new URL("/login", appOrigin(request));
      recovery.searchParams.set("error", "oauth");
      recovery.searchParams.set("next", destination);
      return auth.finish(NextResponse.redirect(recovery));
    }
    const code = request.nextUrl.searchParams.get("code");
    const tokenHash = request.nextUrl.searchParams.get("token_hash");
    let error: unknown = true;
    if (code) ({ error } = await auth.supabase.auth.exchangeCodeForSession(code));
    else if (tokenHash && (type === "signup" || type === "recovery" || type === "email")) {
      ({ error } = await auth.supabase.auth.verifyOtp({ token_hash: tokenHash, type }));
    }
    if (error) return auth.finish(failure());
    const next = type === "recovery" || passwordPage ? withAuthNext("/settings/password", after) : destination;
    return auth.finish(NextResponse.redirect(new URL(next, appOrigin(request))));
  } catch { return failure(); }
}
