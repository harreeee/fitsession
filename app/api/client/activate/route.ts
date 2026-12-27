import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

type ClientRow = {
  id: string;
  full_name: string;
  email: string | null;
  profile_id: string | null;
  activation_code: string | null;
};

type ProfileRow = {
  id: string;
  email: string | null;
  role: string | null;
};

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

// Failed attempts allowed before the endpoint refuses further tries.
const MAX_FAILED_PER_EMAIL = 5;
const EMAIL_WINDOW_MINUTES = 15;
const MAX_FAILED_PER_IP = 20;
const IP_WINDOW_MINUTES = 60;

// One message for every "wrong email or code" case so the endpoint does not
// reveal which emails exist or whether a code was generated.
const INVALID_MESSAGE =
  "Email or authorization code is incorrect. Please check with the studio.";
const LOCKED_MESSAGE =
  "Too many attempts. Please wait a few minutes and try again, or ask the studio for help.";

function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

function normalizeCode(value: string | null | undefined) {
  return String(value || "").trim().toUpperCase();
}

// Escape LIKE wildcards so ilike() performs an exact, case-insensitive match.
// Without this, an email such as "%" would match every client.
function exactIlikePattern(value: string) {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function isPlausibleEmail(value: string) {
  return value.length <= 254 && /^[^\s@%_*,()]+@[^\s@%_*,()]+\.[^\s@%_*,()]+$/.test(value);
}

function getClientIp(request: NextRequest) {
  const forwarded = request.headers.get("x-forwarded-for") || "";
  const first = forwarded.split(",")[0]?.trim();
  return first || request.headers.get("x-real-ip") || "unknown";
}

function getCreateUserErrorMessage(message: string) {
  const lowerMessage = message.toLowerCase();

  if (
    lowerMessage.includes("already") ||
    lowerMessage.includes("registered") ||
    lowerMessage.includes("exists")
  ) {
    return "This email already has an account. Please use client login or ask the studio to check this client profile.";
  }

  return "Could not create the client account.";
}

/**
 * Attempt log used for rate limiting (table client_activation_attempts).
 * If the table does not exist yet (migration not applied), limiting is skipped
 * and a warning is logged, so activation keeps working.
 */
async function countRecentFailures(
  db: SupabaseClient,
  column: "email" | "ip",
  value: string,
  minutes: number,
): Promise<number> {
  const since = new Date(Date.now() - minutes * 60 * 1000).toISOString();
  const { count, error } = await db
    .from("client_activation_attempts")
    .select("id", { count: "exact", head: true })
    .eq(column, value)
    .eq("success", false)
    .gte("created_at", since);

  if (error) {
    console.warn("[client-activate] Rate limit check skipped:", error.message);
    return 0;
  }

  return count || 0;
}

async function recordAttempt(
  db: SupabaseClient,
  email: string,
  ip: string,
  success: boolean,
) {
  const { error } = await db
    .from("client_activation_attempts")
    .insert({ email, ip, success });

  if (error) {
    console.warn("[client-activate] Could not record attempt:", error.message);
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        { error: "Missing Supabase server environment variables." },
        { status: 500 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      email?: string;
      code?: string;
      password?: string;
    };

    const email = normalizeEmail(body.email || "");
    const code = normalizeCode(body.code);
    const password = String(body.password || "");

    if (!email || !isPlausibleEmail(email)) {
      return NextResponse.json(
        { error: "A valid email is required." },
        { status: 400 }
      );
    }

    if (!code || code.length > 32) {
      return NextResponse.json(
        { error: "Authorization code is required." },
        { status: 400 }
      );
    }

    if (password.length < 8) {
      return NextResponse.json(
        { error: "Password must be at least 8 characters." },
        { status: 400 }
      );
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const ip = getClientIp(request);

    const [emailFailures, ipFailures] = await Promise.all([
      countRecentFailures(supabaseAdmin, "email", email, EMAIL_WINDOW_MINUTES),
      countRecentFailures(supabaseAdmin, "ip", ip, IP_WINDOW_MINUTES),
    ]);

    if (emailFailures >= MAX_FAILED_PER_EMAIL || ipFailures >= MAX_FAILED_PER_IP) {
      return NextResponse.json({ error: LOCKED_MESSAGE }, { status: 429 });
    }

    const { data: matchingClients, error: clientsError } = await supabaseAdmin
      .from("clients")
      .select("id, full_name, email, profile_id, activation_code")
      .ilike("email", exactIlikePattern(email))
      .not("activation_code", "is", null)
      .or("status.is.null,status.neq.inactive")
      .order("created_at", { ascending: false })
      .limit(5);

    if (clientsError) {
      console.error("[client-activate] Client lookup failed:", clientsError.message);
      return NextResponse.json(
        { error: "Could not check this account. Please try again." },
        { status: 500 }
      );
    }

    const cleanClient =
      ((matchingClients || []) as ClientRow[]).find(
        (row) =>
          normalizeEmail(row.email || "") === email &&
          normalizeCode(row.activation_code) === code
      ) || null;

    if (!cleanClient) {
      await recordAttempt(supabaseAdmin, email, ip, false);
      return NextResponse.json({ error: INVALID_MESSAGE }, { status: 400 });
    }

    let authUserId = cleanClient.profile_id;

    if (authUserId) {
      // Already linked: only reset the password of that same client account.
      const { data: linkedProfile } = await supabaseAdmin
        .from("profiles")
        .select("id, email, role")
        .eq("id", authUserId)
        .maybeSingle();

      const linked = linkedProfile as ProfileRow | null;

      if (linked && linked.role && linked.role !== "client") {
        console.error(
          "[client-activate] Refused: client is linked to a non-client profile.",
          cleanClient.id
        );
        return NextResponse.json(
          { error: "This account cannot be activated here. Please ask the studio." },
          { status: 403 }
        );
      }

      const { error: updateUserError } =
        await supabaseAdmin.auth.admin.updateUserById(authUserId, {
          password,
          email_confirm: true,
          user_metadata: {
            full_name: cleanClient.full_name,
            role: "client",
          },
        });

      if (updateUserError) {
        console.error("[client-activate] Password update failed:", updateUserError.message);
        return NextResponse.json(
          { error: "Could not activate the account. Please try again." },
          { status: 500 }
        );
      }
    } else {
      // Not linked yet: never take over an existing profile found by email.
      const { data: existingProfiles, error: existingProfilesError } =
        await supabaseAdmin
          .from("profiles")
          .select("id, email, role")
          .ilike("email", exactIlikePattern(email))
          .limit(1);

      if (existingProfilesError) {
        console.error("[client-activate] Profile lookup failed:", existingProfilesError.message);
        return NextResponse.json(
          { error: "Could not check this account. Please try again." },
          { status: 500 }
        );
      }

      const existingProfile =
        ((existingProfiles || [])[0] || null) as ProfileRow | null;

      if (existingProfile) {
        // Link only a client profile with exactly this email that no other
        // client record already owns. Staff/admin profiles are never touched.
        const { count: ownedCount } = await supabaseAdmin
          .from("clients")
          .select("id", { count: "exact", head: true })
          .eq("profile_id", existingProfile.id);

        const sameEmail = normalizeEmail(existingProfile.email || "") === email;

        if (existingProfile.role !== "client" || !sameEmail || (ownedCount || 0) > 0) {
          return NextResponse.json(
            {
              error:
                "This email already has an account. Please use client login or ask the studio to link this client profile.",
            },
            { status: 409 }
          );
        }

        const { error: updateExistingUserError } =
          await supabaseAdmin.auth.admin.updateUserById(existingProfile.id, {
            password,
            email_confirm: true,
          });

        if (updateExistingUserError) {
          console.error(
            "[client-activate] Existing user update failed:",
            updateExistingUserError.message
          );
          return NextResponse.json(
            { error: "Could not activate the account. Please try again." },
            { status: 500 }
          );
        }

        authUserId = existingProfile.id;
      }
    }

    if (!authUserId) {
      const { data: createdUser, error: createUserError } =
        await supabaseAdmin.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: {
            full_name: cleanClient.full_name,
            role: "client",
          },
        });

      if (createUserError || !createdUser.user) {
        return NextResponse.json(
          {
            error: getCreateUserErrorMessage(
              createUserError?.message || "Could not create client account."
            ),
          },
          { status: 500 }
        );
      }

      authUserId = createdUser.user.id;

      const { error: profileError } = await supabaseAdmin.from("profiles").insert({
        id: authUserId,
        email,
        full_name: cleanClient.full_name,
        role: "client",
      });

      if (profileError) {
        console.error("[client-activate] Profile insert failed:", profileError.message);
        return NextResponse.json(
          { error: "Could not finish activating the account. Please ask the studio." },
          { status: 500 }
        );
      }
    }

    const { error: updateClientError } = await supabaseAdmin
      .from("clients")
      .update({
        profile_id: authUserId,
        activation_code: null,
      })
      .eq("id", cleanClient.id);

    if (updateClientError) {
      console.error("[client-activate] Client link failed:", updateClientError.message);
      return NextResponse.json(
        { error: "Could not finish activating the account. Please ask the studio." },
        { status: 500 }
      );
    }

    await recordAttempt(supabaseAdmin, email, ip, true);

    return NextResponse.json({
      success: true,
      message: "Client account activated.",
    });
  } catch (error) {
    console.error(
      "[client-activate] Unexpected error:",
      error instanceof Error ? error.message : error
    );
    return NextResponse.json(
      { error: "Unexpected activation error." },
      { status: 500 }
    );
  }
}
