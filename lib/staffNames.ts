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
