"use client";

import { useState } from "react";
import { useClientPhoto } from "@/lib/clientCards";

/** Profile photo of a client, or their initials. Decorative: the name always stands beside it. */
export default function ClientAvatar({ id, name, className = "h-10 w-10 text-sm" }: { id: string | null | undefined; name: string; className?: string }) {
  const photo = useClientPhoto(id);
  const [broken, setBroken] = useState("");
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, "").trim().split(/\s+/).filter(Boolean);
  const initials = ((words[0]?.[0] || "") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase() || "?";
  return (
    <span aria-hidden="true" className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-700 font-bold text-white ${className}`}>
      {photo && photo !== broken
        // eslint-disable-next-line @next/next/no-img-element -- short-lived private link
        ? <img src={photo} alt="" loading="lazy" onError={() => setBroken(photo)} className="h-full w-full object-cover" />
        : initials}
    </span>
  );
}
