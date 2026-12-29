import { after, NextResponse, type NextRequest } from "next/server";
import { clientIp, emailReady, hashCode, newResetCode, sendCodeEmail } from "@/lib/passwordReset";
import { createServiceSupabaseClient } from "@/lib/supabaseServer";

/** "Forgot password". The answer never says whether the email has an account. */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { email?: unknown } | null;
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!email || email.length > 254 || !email.includes("@")) return NextResponse.json({ error: "email" }, { status: 400 });
  const ip = clientIp(request);
  const canEmail = emailReady();
  // After the answer, so its timing does not tell an account apart. Until the email is out, the request stays on the staff list.
  after(async () => {
    const db = createServiceSupabaseClient();
    const code = newResetCode();
    const { data, error } = await db.rpc("password_ask", { p_email: email, p_hash: hashCode(code), p_ip: ip, p_can_email: canEmail });
    if (error) return console.error("[password] Ask failed.", error.message);
    const target = data as { profile_id: string; email: string } | null;
    if (target && (await sendCodeEmail({ to: target.email, code, kind: "reset" }))) await db.rpc("password_emailed", { p_profile_id: target.profile_id });
  });
  return NextResponse.json({ ok: true, byEmail: canEmail });
}
