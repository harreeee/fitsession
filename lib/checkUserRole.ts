import type { User } from "@supabase/supabase-js";
import { supabase } from "./supabaseClient";

export type UserRole =
  | "admin"
  | "manager"
  | "marketing_manager"
  | "trainer"
  | "nutrition_coach"
  | "client";

export type CurrentUserRoleResult = {
  user: User | null;
  role: UserRole | null;
  hasManagerAccess: boolean;
  error: string | null;
};

function isUserRole(value: unknown): value is UserRole {
  return (
    value === "admin" ||
    value === "manager" ||
    value === "marketing_manager" ||
    value === "trainer" ||
    value === "nutrition_coach" ||
    value === "client"
  );
}

// The role rarely changes, and every page asks for it before loading anything.
// Keep one answer per signed-in user in memory so moving between pages does not
// wait for two network round trips each time. Data access is still enforced by RLS.
const ROLE_CACHE_MS = 5 * 60 * 1000;
let cached: { userId: string; at: number; result: CurrentUserRoleResult } | null = null;
let inflight: Promise<CurrentUserRoleResult> | null = null;
let listening = false;

function listenForAuthChanges() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  supabase.auth.onAuthStateChange((event) => {
    if (event !== "TOKEN_REFRESHED" && event !== "INITIAL_SESSION") cached = null;
  });
}

/** Forget the cached role, e.g. after an admin changes it. */
export function clearCachedUserRole() {
  cached = null;
}

async function loadCurrentUserRole(): Promise<CurrentUserRoleResult> {
  // getSession reads the stored session without a network call; the server still
  // checks the token on every query.
  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();
  const user = session?.user ?? null;

  if (sessionError || !user) {
    return {
      user: null,
      role: null,
      hasManagerAccess: false,
      error: sessionError?.message || "User is not signed in.",
    };
  }

  if (cached && cached.userId === user.id && Date.now() - cached.at < ROLE_CACHE_MS) {
    return { ...cached.result, user };
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role, has_manager_access")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) {
    return {
      user,
      role: null,
      hasManagerAccess: false,
      error: profileError.message,
    };
  }

  const role = isUserRole(profile?.role) ? profile.role : null;
  const result: CurrentUserRoleResult = {
    user,
    role,
    hasManagerAccess: profile?.has_manager_access === true,
    error: role ? null : "Invalid or missing user role.",
  };
  if (role) cached = { userId: user.id, at: Date.now(), result };
  return result;
}

export async function getCurrentUserRole(): Promise<CurrentUserRoleResult> {
  listenForAuthChanges();
  // Several components on one page may ask at once: share one request.
  if (!inflight) inflight = loadCurrentUserRole().finally(() => (inflight = null));
  return inflight;
}
