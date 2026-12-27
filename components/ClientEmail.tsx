"use client";

import { useClientEmails } from "@/lib/clientCards";

/** The client's email under or beside their name, on staff screens only. */
export default function ClientEmail({ id, className = "text-zinc-400" }: { id: string | null | undefined; className?: string }) {
  const email = useClientEmails([id])(id);
  return email ? <span className={`block truncate text-sm font-normal ${className}`}>{email}</span> : null;
}
