"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { COACHING_ROLES } from "@/lib/workouts";

/** Lets admin, manager, trainer and nutrition coach in; sends everyone else away. */
export function useCoachingAccess() {
  const router = useRouter();
  const [state, setState] = useState<{ ready: boolean; userId: string | null; role: string | null }>({ ready: false, userId: null, role: null });

  useEffect(() => {
    let alive = true;
    void getCurrentUserRole().then(({ user, role }) => {
      if (!alive) return;
      if (!user) return router.push("/login");
      if (role === "client") return router.push("/client");
      if (!COACHING_ROLES.includes(String(role) as (typeof COACHING_ROLES)[number])) return router.push("/login");
      setState({ ready: true, userId: user.id, role: String(role) });
    });
    return () => {
      alive = false;
    };
  }, [router]);

  return state;
}
