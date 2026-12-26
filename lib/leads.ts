import type { AdminRefreshKey } from "@/lib/i18n/adminRefresh";

export const LEAD_STATUSES = ["new", "contacted", "demo_booked", "demo_completed", "no_show", "interested", "follow_up", "converted", "lost"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const LEAD_SOURCES = ["walk_in", "referral", "facebook", "instagram", "google", "other_marketing", "other"] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

export type Lead = {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  source_type: LeadSource;
  source_detail: string | null;
  status: LeadStatus;
  demo_at: string | null;
  assigned_trainer_id: string | null;
  notes: string | null;
  demo_result_note: string | null;
  converted_client_id: string | null;
  converted_at: string | null;
  created_at: string;
};

/** What has to happen next with a lead. */
export const LEAD_STAGES = ["contact", "demo", "result", "follow", "won", "lost"] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

export const statusKey = (status: LeadStatus) => `leads.st.${status}` as AdminRefreshKey;
export const sourceKey = (source: LeadSource) => `leads.src.${source}` as AdminRefreshKey;

export function leadStage(lead: Pick<Lead, "status" | "demo_at">, now = Date.now()): LeadStage {
  if (lead.status === "converted") return "won";
  if (lead.status === "lost") return "lost";
  const demo = lead.demo_at ? Date.parse(lead.demo_at) : null;
  // A demo still ahead comes first, even for someone who missed an earlier one.
  if (demo !== null && demo > now) return "demo";
  if (["demo_completed", "no_show", "interested", "follow_up"].includes(lead.status)) return "follow";
  return demo === null ? "contact" : "result";
}

const between = (value: string | null, start: string, end: string) => Boolean(value && Date.parse(value) >= Date.parse(start) && Date.parse(value) < Date.parse(end));

/** Figures for one month. The show rate only counts demos whose result is known. */
export function leadMonth(leads: Lead[], startIso: string, endIso: string, now = Date.now()) {
  const demos = leads.filter((l) => between(l.demo_at, startIso, endIso) && l.status !== "lost");
  const past = demos.filter((l) => Date.parse(l.demo_at!) <= now);
  const came = past.filter((l) => ["demo_completed", "interested", "converted"].includes(l.status)).length;
  const missed = past.filter((l) => l.status === "no_show").length;
  return {
    added: leads.filter((l) => between(l.created_at, startIso, endIso)).length,
    demos: demos.length,
    showRate: came + missed ? Math.round((came / (came + missed)) * 100) : null,
    won: leads.filter((l) => between(l.converted_at, startIso, endIso)).length,
  };
}
