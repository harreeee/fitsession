import { createServiceSupabaseClient, getUserFromRequest } from "@/lib/supabaseServer";
import { RED_FLAG_LABELS } from "@/lib/clientSurvey";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type FlagRow = {
  id: string;
  survey_id: string | null;
  client_id: string | null;
  trainer_id: string | null;
  is_anonymous: boolean;
  reasons: string[];
  created_at: string;
};

function escapeHtml(value: string | null | undefined) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

async function alertRecipients(db: ReturnType<typeof createServiceSupabaseClient>) {
  const configured = (process.env.SURVEY_ALERT_EMAILS || "")
    .split(",")
    .map((email) => email.trim())
    .filter(Boolean);
  if (configured.length > 0) return configured;

  const { data } = await db.from("profiles").select("email").in("role", ["admin", "manager"]);
  return (data || [])
    .map((row) => (row as { email: string | null }).email?.trim() || "")
    .filter(Boolean);
}

/**
 * Emails survey red flags that have not been sent yet. Safe to call repeatedly:
 * each flag is marked notified_at once its email is sent. Any signed-in user may
 * trigger it (the client app calls it right after submitting); it only reads
 * pending flags and never takes input.
 */
export async function POST(request: Request) {
  const { user } = await getUserFromRequest(request);
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    console.warn("[survey-alerts] RESEND_API_KEY is missing; red-flag email skipped.");
    return Response.json({ sent: 0, reason: "missing_RESEND_API_KEY" });
  }

  const db = createServiceSupabaseClient();
  const since = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
  const { data: flagData, error: flagError } = await db
    .from("survey_red_flags")
    .select("id, survey_id, client_id, trainer_id, is_anonymous, reasons, created_at")
    .is("notified_at", null)
    .eq("status", "open")
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(20);

  if (flagError) {
    console.error("[survey-alerts] Could not load flags.", flagError.message);
    return Response.json({ error: "Could not load flags." }, { status: 500 });
  }

  const flags = (flagData || []) as FlagRow[];
  if (flags.length === 0) return Response.json({ sent: 0 });

  const recipients = await alertRecipients(db);
  if (recipients.length === 0) {
    console.warn("[survey-alerts] No recipients configured.");
    return Response.json({ sent: 0, reason: "no_recipients" });
  }

  const from =
    process.env.SURVEY_ALERT_FROM?.trim() ||
    process.env.RESEND_FROM_EMAIL?.trim() ||
    "FXA FITNESS <bookings@fxafitness.app>";
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "https://www.fxafitness.app").replace(/\/$/, "");

  let sent = 0;
  for (const flag of flags) {
    const [{ data: trainer }, { data: client }, { data: survey }] = await Promise.all([
      flag.trainer_id
        ? db.from("profiles").select("full_name").eq("id", flag.trainer_id).maybeSingle()
        : Promise.resolve({ data: null }),
      flag.client_id
        ? db.from("clients").select("full_name, client_code, phone").eq("id", flag.client_id).maybeSingle()
        : Promise.resolve({ data: null }),
      flag.survey_id
        ? db.from("client_surveys").select("q5_text").eq("id", flag.survey_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    const trainerName = (trainer as { full_name: string | null } | null)?.full_name || "Không rõ";
    const clientRow = client as { full_name: string | null; client_code: string | null; phone: string | null } | null;
    const q5 = (survey as { q5_text: string | null } | null)?.q5_text || "";
    const reasons = flag.reasons.map((reason) => RED_FLAG_LABELS[reason] || reason);
    const who = flag.is_anonymous
      ? "Khách gửi ẩn danh (không có tên khách)"
      : `${clientRow?.full_name || "Khách hàng"}${clientRow?.client_code ? ` (${clientRow.client_code})` : ""}${clientRow?.phone ? ` · ${clientRow.phone}` : ""}`;

    const subject = `[FxA] Cờ đỏ khảo sát · HLV ${trainerName}`;
    const text = [
      "Có phản hồi cần liên hệ trong 24 giờ.",
      `Khách: ${who}`,
      `HLV: ${trainerName}`,
      `Lý do: ${reasons.join("; ")}`,
      q5 ? `Câu 5: ${q5}` : "",
      `Xử lý tại: ${appUrl}/admin/surveys`,
    ]
      .filter(Boolean)
      .join("\n");
    const html = `
      <p><strong>Có phản hồi cần liên hệ trong 24 giờ.</strong></p>
      <p>Khách: ${escapeHtml(who)}<br/>HLV: ${escapeHtml(trainerName)}</p>
      <ul>${reasons.map((reason) => `<li>${escapeHtml(reason)}</li>`).join("")}</ul>
      ${q5 ? `<p>Câu 5: “${escapeHtml(q5)}”</p>` : ""}
      <p><a href="${escapeHtml(`${appUrl}/admin/surveys`)}">Mở danh sách cờ đỏ</a></p>`;

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: recipients, subject, html, text }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error("[survey-alerts] Email failed.", response.status, detail.slice(0, 200));
      continue;
    }

    await db.from("survey_red_flags").update({ notified_at: new Date().toISOString() }).eq("id", flag.id);
    sent += 1;
  }

  return Response.json({ sent });
}
