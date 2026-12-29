import { NextResponse, type NextRequest } from "next/server";
import { hashCode, newActivationCode, newResetCode, sendCodeEmail, siteUrl } from "@/lib/passwordReset";
import { createServiceSupabaseClient, getUserFromRequest } from "@/lib/supabaseServer";

/** A code to set a new password: an admin for anyone, a manager for clients. A client without an account gets the activation code. */
export async function POST(request: NextRequest) {
  const { user } = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const db = createServiceSupabaseClient();
  const { data: staff } = await db.from("profiles").select("role, deactivated_at").eq("id", user.id).maybeSingle();
  if (!staff || staff.deactivated_at || !["admin", "manager"].includes(staff.role)) return NextResponse.json({ error: "Admin or manager access is required." }, { status: 403 });

  const body = (await request.json().catch(() => null)) as { client_id?: unknown; staff_id?: unknown } | null;
  const id = String(body?.client_id || body?.staff_id || "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Account not found." }, { status: 400 });
  const headers = { "Cache-Control": "no-store" };

  async function resetCode(profileId: string) {
    const code = newResetCode();
    const { data, error: codeError } = await db.rpc("password_issue_code", { p_by: user!.id, p_profile_id: profileId, p_hash: hashCode(code) });
    if (codeError) {
      console.error("[password] Code failed.", codeError.message);
      return NextResponse.json({ error: codeError.hint === "no_account" ? "paused" : "failed" }, { status: codeError.code === "42501" ? 403 : codeError.hint === "no_account" ? 409 : 500 });
    }
    const email = (data as { email: string }).email;
    return NextResponse.json({ kind: "reset", code, email, emailed: await sendCodeEmail({ to: email, code, kind: "reset", hours: 24 }), link: `${siteUrl()}/client/forgot?code=1` }, { headers });
  }
  if (!body?.client_id) return resetCode(id);

  const { data: client, error } = await db.from("clients").select("id, email, profile_id, activation_code, status").eq("id", id).maybeSingle();
  if (error || !client) return NextResponse.json({ error: "Client not found." }, { status: 404 });
  if (client.status !== "active") return NextResponse.json({ error: "paused" }, { status: 409 });
  if (client.profile_id) return resetCode(client.profile_id);

  const email = (client.email || "").trim();
  if (!email) return NextResponse.json({ error: "no_email" }, { status: 409 });
  const code = client.activation_code || newActivationCode();
  if (!client.activation_code) {
    const { error: saveError } = await db.from("clients").update({ activation_code: code }).eq("id", client.id).is("profile_id", null);
    if (saveError) return NextResponse.json({ error: "failed" }, { status: 500 });
  }
  return NextResponse.json({ kind: "activate", code, email, emailed: await sendCodeEmail({ to: email, code, kind: "activate" }), link: `${siteUrl()}/client/activate` }, { headers });
}
