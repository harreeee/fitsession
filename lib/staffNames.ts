import { supabase } from "@/lib/supabaseClient";

export type StaffEntry = { id: string; full_name: string | null; role: string };

/**
 * Names for a list of staff ids. Clients only get the people who coach them;
 * contact details never come back. Unknown ids are simply missing from the map.
 */
export async function fetchStaffNames(ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!unique.length) return new Map<string, string>();
  const { data } = await supabase.rpc("fxa_staff_names", { p_ids: unique });
  return new Map(((data || []) as { id: string; full_name: string | null }[]).map((row) => [row.id, row.full_name || ""]));
}

/** Staff directory for pickers and history: id, name and role. Staff accounts only. */
export async function fetchStaffDirectory(roles?: string[]) {
  const { data, error } = await supabase.rpc("fxa_staff_directory");
  const rows = ((data || []) as StaffEntry[]).filter((row) => !roles || roles.includes(row.role));
  return { data: error ? null : rows, error };
}

export type MyClient = { id: string; full_name: string; relation: "assigned" | "substitute" | "other" };

/** Active clients this coach may work with now: assigned, covered, or any other one unless an admin limited them. */
export async function fetchMyClients() {
  const { data, error } = await supabase.rpc("fxa_my_clients");
  return { data: (data || []) as MyClient[], error };
}

/** Names of the clients behind these ids, as far as this person may view them. */
export async function fetchClientNames(ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const names = new Map<string, string>();
  for (let i = 0; i < unique.length; i += 500) {
    const { data } = await supabase.rpc("fxa_client_names", { p_ids: unique.slice(i, i + 500) });
    for (const row of (data || []) as { id: string; full_name: string }[]) names.set(row.id, row.full_name);
  }
  return names;
}
