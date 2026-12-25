import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

type StaffRole =
  | "trainer"
  | "nutrition_coach"
  | "manager"
  | "marketing_manager";

type CreateStaffBody = {
  full_name?: string;
  email?: string;
  phone?: string;
  role?: string;
  password?: string;
};

type DeleteStaffBody = {
  staff_id?: string;
};

function createSupabaseAdminClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.",
    );
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

function isValidStaffRole(role: string): role is StaffRole {
  return (
    role === "trainer" ||
    role === "nutrition_coach" ||
    role === "manager" ||
    role === "marketing_manager"
  );
}

function getBearerToken(request: NextRequest) {
  const authorization = request.headers.get("authorization") || "";

  if (!authorization.toLowerCase().startsWith("bearer ")) {
    return null;
  }

  return authorization.slice(7).trim() || null;
}

async function requireAdmin(request: NextRequest) {
  const accessToken = getBearerToken(request);

  if (!accessToken) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "Missing authorization token." },
        { status: 401 },
      ),
    };
  }

  const supabaseAdmin = createSupabaseAdminClient();

  const {
    data: { user },
    error: userError,
  } = await supabaseAdmin.auth.getUser(accessToken);

  if (userError || !user) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "Invalid or expired login session." },
        { status: 401 },
      ),
    };
  }

  const { data: profile, error: profileError } = await supabaseAdmin
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: `Could not verify admin access: ${profileError.message}` },
        { status: 500 },
      ),
    };
  }

  if (profile?.role !== "admin") {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "Admin access is required." },
        { status: 403 },
      ),
    };
  }

  return {
    ok: true as const,
    supabaseAdmin,
    adminUserId: user.id,
  };
}

export async function POST(request: NextRequest) {
  try {
    const adminCheck = await requireAdmin(request);

    if (!adminCheck.ok) {
      return adminCheck.response;
    }

    const body = (await request.json()) as CreateStaffBody;

    const fullName = body.full_name?.trim();
    const email = body.email?.trim().toLowerCase();
    const phone = body.phone?.trim() || null;
    const role = body.role?.trim();
    const password = body.password?.trim() || "FxaFitness123!";

    if (!fullName || !email || !role) {
      return NextResponse.json(
        { error: "Full name, email, and role are required." },
        { status: 400 },
      );
    }

    if (!isValidStaffRole(role)) {
      return NextResponse.json(
        { error: `Invalid staff role: ${role}` },
        { status: 400 },
      );
    }

    const { supabaseAdmin } = adminCheck;

    const { data: existingUsers, error: listError } =
      await supabaseAdmin.auth.admin.listUsers();

    if (listError) {
      return NextResponse.json(
        { error: `Auth check failed: ${listError.message}` },
        { status: 500 },
      );
    }

    const existingUser = existingUsers.users.find(
      (user) => user.email?.toLowerCase() === email,
    );

    let userId = existingUser?.id;

    if (userId) {
      const { data: current } = await supabaseAdmin.from("profiles").select("role").eq("id", userId).maybeSingle();
      if (current?.role === "deactivated") {
        return NextResponse.json(
          { error: "This person has a deactivated account. Use Reactivate instead." },
          { status: 409 },
        );
      }
    }

    if (!userId) {
      const { data: createdUser, error: createUserError } =
        await supabaseAdmin.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: {
            full_name: fullName,
            phone,
            role,
          },
        });

      if (createUserError) {
        return NextResponse.json(
          { error: `Create auth user failed: ${createUserError.message}` },
          { status: 500 },
        );
      }

      userId = createdUser.user.id;
    } else {
      const { error: updateAuthError } =
        await supabaseAdmin.auth.admin.updateUserById(userId, {
          user_metadata: {
            full_name: fullName,
            phone,
            role,
          },
        });

      if (updateAuthError) {
        return NextResponse.json(
          { error: `Update auth user failed: ${updateAuthError.message}` },
          { status: 500 },
        );
      }
    }

    const { error: profileError } = await supabaseAdmin
      .from("profiles")
      .upsert(
        {
          id: userId,
          email,
          full_name: fullName,
          phone,
          role,
        },
        {
          onConflict: "id",
        },
      );

    if (profileError) {
      return NextResponse.json(
        { error: `Create profile failed: ${profileError.message}` },
        { status: 500 },
      );
    }

    return NextResponse.json({
      success: true,
      user_id: userId,
      email,
      role,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown server error.";

    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const adminCheck = await requireAdmin(request);

    if (!adminCheck.ok) {
      return adminCheck.response;
    }

    const body = (await request.json()) as DeleteStaffBody;
    const staffId = body.staff_id?.trim();

    if (!staffId) {
      return NextResponse.json(
        { error: "staff_id is required." },
        { status: 400 },
      );
    }

    const { supabaseAdmin, adminUserId } = adminCheck;

    if (staffId === adminUserId) {
      return NextResponse.json(
        { error: "You cannot delete your own Admin account from this page." },
        { status: 400 },
      );
    }

    const { data: targetProfile, error: targetProfileError } =
      await supabaseAdmin
        .from("profiles")
        .select("id, full_name, email, role")
        .eq("id", staffId)
        .maybeSingle();

    if (targetProfileError) {
      return NextResponse.json(
        { error: `Could not read staff profile: ${targetProfileError.message}` },
        { status: 500 },
      );
    }

    if (!targetProfile) {
      return NextResponse.json(
        { error: "Staff profile was not found." },
        { status: 404 },
      );
    }

    if (targetProfile.role === "deactivated") {
      return NextResponse.json(
        { error: "This account is already deactivated. It is kept so that the history stays complete." },
        { status: 409 },
      );
    }

    if (!isValidStaffRole(String(targetProfile.role || ""))) {
      return NextResponse.json(
        { error: "This account is not a removable staff role." },
        { status: 400 },
      );
    }

    const { error: authDeleteError } =
      await supabaseAdmin.auth.admin.deleteUser(staffId);

    if (authDeleteError) {
      // Sessions, notes or finance edits still point at this person, so the database
      // refused and nothing was removed.
      return NextResponse.json(
        {
          error:
            "This account has work history (sessions, tasks or edits) and cannot be deleted. Deactivate it instead: the login stops working and the history stays.",
        },
        { status: 409 },
      );
    }

    // If profiles.id has ON DELETE CASCADE from auth.users, this row may
    // already be gone. Running this cleanup is safe either way.
    const { error: profileDeleteError } = await supabaseAdmin
      .from("profiles")
      .delete()
      .eq("id", staffId);

    if (profileDeleteError) {
      return NextResponse.json(
        {
          success: true,
          warning: `Auth account was deleted, but profile cleanup failed: ${profileDeleteError.message}`,
        },
        { status: 200 },
      );
    }

    return NextResponse.json({
      success: true,
      deleted_user_id: staffId,
      deleted_email: targetProfile.email,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown server error.";

    return NextResponse.json({ error: message }, { status: 500 });
  }
}
/** Deactivate (login blocked, history kept) or reactivate a staff account. */
export async function PUT(request: NextRequest) {
  try {
    const adminCheck = await requireAdmin(request);
    if (!adminCheck.ok) return adminCheck.response;
    const { supabaseAdmin, adminUserId } = adminCheck;

    const body = (await request.json()) as { staff_id?: string; active?: boolean };
    const staffId = body.staff_id?.trim();
    if (!staffId || typeof body.active !== "boolean") {
      return NextResponse.json({ error: "staff_id and active are required." }, { status: 400 });
    }
    if (staffId === adminUserId) {
      return NextResponse.json({ error: "You cannot deactivate your own account." }, { status: 400 });
    }

    if (!body.active) {
      // The role closes first: it takes effect at once, also for a session that is still open.
      const { error } = await supabaseAdmin.rpc("fxa_set_staff_active", { p_actor: adminUserId, p_staff: staffId, p_active: false });
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });
      const { error: banError } = await supabaseAdmin.auth.admin.updateUserById(staffId, { ban_duration: "876000h" });
      if (banError) {
        return NextResponse.json({ error: `Access is closed, but the login service did not confirm the block: ${banError.message}. Press Deactivate again.` }, { status: 502 });
      }
    } else {
      const { error: banError } = await supabaseAdmin.auth.admin.updateUserById(staffId, { ban_duration: "none" });
      if (banError) return NextResponse.json({ error: `Could not reopen the login: ${banError.message}` }, { status: 502 });
      const { error } = await supabaseAdmin.rpc("fxa_set_staff_active", { p_actor: adminUserId, p_staff: staffId, p_active: true });
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unknown server error." }, { status: 500 });
  }
}
