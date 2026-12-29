"use client";

import { useEffect, useState } from "react";
import { getCurrentUserRole } from "@/lib/checkUserRole";

// Kept between pages so the navigation does not change under the thumb on every move.
let known = false;

/** Only trainers have "My Fitness". Asks the shared role answer, so it costs no extra request. */
export function useIsTrainer() {
  const [trainer, setTrainer] = useState(known);
  useEffect(() => {
    let alive = true;
    void getCurrentUserRole().then(({ role }) => {
      known = role === "trainer";
      if (alive) setTrainer(known);
    });
    return () => { alive = false; };
  }, []);
  return trainer;
}
