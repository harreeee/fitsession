import { NextResponse, type NextRequest } from "next/server";
import { clientIp, hashCode } from "@/lib/passwordReset";
import { createServiceSupabaseClient } from "@/lib/supabaseServer";

/** The code from the email or from staff, and the new password. */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { email?: unknown; code?: unknown; password?: unknown } | null;
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const code = typeof body?.code === "string" ? body.code.replace(/\D/g, "") : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (password.length < 8 || password.length > 72) return NextResponse.json({ error: "password" }, { status: 400 });
  if (!email || code.length !== 6) return NextResponse.json({ error: "code" }, { status: 400 });

  const db = createServiceSupabaseClient();
  const { data, error } = await db.rpc("password_take_code", { p_email: email, p_hash: hashCode(code), p_ip: clientIp(request) });
  if (error) {
    console.error("[password] Code check failed.", error.message);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
  const taken = data as { state: "ok"; id: string; profile_id: string } | { state: "wrong" | "locked" };
  if (taken.state !== "ok") return NextResponse.json({ error: taken.state === "locked" ? "locked" : "code" }, { status: taken.state === "locked" ? 429 : 400 });

  const { error: updateError } = await db.auth.admin.updateUserById(taken.profile_id, { password, email_confirm: true });
  const { error: finishError } = await db.rpc("password_finish", { p_code_id: taken.id, p_changed: !updateError });
  if (finishError) console.error("[password] Finish failed.", finishError.message);
  if (updateError) {
    console.error("[password] Update failed.", updateError.code || updateError.status);
    const weak = updateError.code === "weak_password";
    return NextResponse.json({ error: weak ? "weak" : "failed" }, { status: weak ? 400 : 500 });
  }
  return NextResponse.json({ ok: true });
}
