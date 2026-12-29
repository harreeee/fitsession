import { createHmac, randomInt } from "node:crypto";

// Server only: codes for clients who forgot their password, and the emails that carry them.

const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://www.fxafitness.app").replace(/\/+$/, "");

export const newResetCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");
export const newActivationCode = () => Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join("");

/** The database only holds this keyed hash; without the server's key a six-digit code cannot be found from it. */
export function hashCode(code: string) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY");
  return createHmac("sha256", key).update(`fxa-password:${code}`).digest("hex");
}

export function clientIp(request: Request) {
  return (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || request.headers.get("x-real-ip") || "unknown";
}

export const emailReady = () => Boolean(process.env.RESEND_API_KEY?.trim());

/** Sends the code. False when email is not set up or the service refused; nothing secret is logged. */
export async function sendCodeEmail(input: { to: string; code: string; kind: "reset" | "activate"; hours?: number }) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return false;
  const from = process.env.ACCOUNT_EMAIL_FROM?.trim() || process.env.RESEND_FROM_EMAIL?.trim() || "FxA Fitness <no-reply@fxafitness.app>";
  const reset = input.kind === "reset";
  const link = `${siteUrl()}${reset ? "/client/forgot?code=1" : "/client/activate"}`;
  const valid = reset ? (input.hours ? [`Mã có hiệu lực ${input.hours} giờ.`, `The code works for ${input.hours} hours.`] : ["Mã có hiệu lực 15 phút.", "The code works for 15 minutes."]) : ["", ""];
  const vi = [reset ? "Đây là mã để bạn đặt lại mật khẩu FxA Fitness:" : "Đây là mã để bạn kích hoạt tài khoản FxA Fitness:", valid[0], reset ? "Nếu bạn không yêu cầu, hãy bỏ qua email này. Mật khẩu của bạn không đổi." : ""];
  const en = [reset ? "This is your code to reset your FxA Fitness password:" : "This is your code to activate your FxA Fitness account:", valid[1], reset ? "If you did not ask for it, ignore this email. Your password stays the same." : ""];
  const text = [vi[0], input.code, vi[1], link, vi[2], "", en[0], input.code, en[1], link, en[2]].filter((line, i) => line || i === 5).join("\n");
  const code = `<p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:16px 0">${input.code}</p>`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.6;color:#111;max-width:480px"><p>${vi[0]}</p>${code}<p>${vi[1]}</p><p><a href="${link}" style="display:inline-block;background:#fbb427;color:#111;font-weight:700;padding:12px 20px;border-radius:10px;text-decoration:none">${reset ? "Nhập mã" : "Kích hoạt"}</a></p><p>${vi[2]}</p><hr style="border:0;border-top:1px solid #ddd;margin:24px 0"><p>${en[0]} <b>${input.code}</b>. ${en[1]} ${en[2]}</p></div>`;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: input.to, subject: reset ? "Mã đặt lại mật khẩu FxA Fitness / Password reset code" : "Mã kích hoạt FxA Fitness / Activation code", html, text }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) console.error("[account-email] Refused.", response.status);
    return response.ok;
  } catch (cause) {
    console.error("[account-email] Failed.", cause instanceof Error ? cause.name : "unknown");
    return false;
  }
}
