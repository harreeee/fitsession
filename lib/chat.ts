import type { MealType } from "@/lib/meals";
import { signedPhotoUrls } from "@/lib/meals";
import { supabase } from "@/lib/supabaseClient";

export const CHAT_BUCKET = "chat-photos";
export type ChatKind = "all" | "meal" | "transform";
export type ChatReply =
  | { type: "message"; id: string; name: string | null; body: string | null; photo_path: string | null; photo_kind: string | null; deleted: boolean }
  | { type: "meal"; id: string; meal_type: MealType; body: string | null; photo_path: string | null; at: string };
export type ChatItem = {
  id: string; type: "message" | "meal"; at: string; sender_id: string | null; sender_role: string; sender_name: string | null; mine: boolean;
  body: string | null; photo_path: string | null; photo_kind: "transform" | "other" | null; meal_type: MealType | null; deleted: boolean; reply: ChatReply | null;
};
export type ChatThreadData = { client: { id: string; name: string; paused: boolean }; coaches: { id: string; full_name: string | null; part: "coach" | "pt" }[]; items: ChatItem[] };
export type InboxRow = { client_id: string; full_name: string; joined: boolean; last_at: string | null; last_body: string | null; last_photo: string | null; last_mine: boolean | null; unread: number };

export const CHAT_PAGE = 50;

export async function loadThread(clientId: string, kind: ChatKind, before?: string) {
  const { data, error } = await supabase.rpc("chat_thread", { p_client_id: clientId, p_before: before ?? null, p_kind: kind === "all" ? null : kind });
  if (error) throw error;
  return data as ChatThreadData;
}

/** Older items already on screen stay; anything the server sent again replaces its old copy. */
export function mergeItems(current: ChatItem[], incoming: ChatItem[]) {
  const all = new Map(current.map((item) => [item.id, item]));
  incoming.forEach((item) => all.set(item.id, item));
  return [...all.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** Links to private photos for the items and what they reply to. Meal photos live in their own store. */
export async function chatPhotoUrls(items: ChatItem[], known: ReadonlyMap<string, string>) {
  const meals = new Set<string>();
  const sent = new Set<string>();
  for (const item of items) {
    if (item.photo_path && !known.has(item.photo_path)) (item.type === "meal" ? meals : sent).add(item.photo_path);
    const reply = item.reply;
    if (reply?.photo_path && !known.has(reply.photo_path)) (reply.type === "meal" ? meals : sent).add(reply.photo_path);
  }
  const urls = meals.size ? await signedPhotoUrls([...meals]) : new Map<string, string>();
  if (sent.size) {
    const { data } = await supabase.storage.from(CHAT_BUCKET).createSignedUrls([...sent], 3600);
    (data || []).forEach((row) => { if (row.path && row.signedUrl) urls.set(row.path, row.signedUrl); });
  }
  return urls;
}

export async function uploadChatPhoto(clientId: string, userId: string, photo: Blob) {
  const path = `${clientId}/${userId}/${crypto.randomUUID()}.jpg`;
  const { error } = await supabase.storage.from(CHAT_BUCKET).upload(path, photo, { contentType: "image/jpeg", upsert: false });
  if (error) throw error;
  return path;
}
