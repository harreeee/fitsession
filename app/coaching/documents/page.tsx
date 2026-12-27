"use client";

import ClientAvatar from "@/components/ClientAvatar";
import ClientEmail from "@/components/ClientEmail";
import { useClientEmails } from "@/lib/clientCards";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import DocumentReader from "@/components/library/DocumentReader";
import StaffLibraryTabs from "@/components/library/StaffLibraryTabs";
import TrainerNav from "@/components/TrainerNav";
import { PageSkeleton } from "@/components/ui/PageTitle";
import { playBadge, prepareCelebrations } from "@/lib/celebrate";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { checkPdf, fileSize, loadDocuments, loadShares, removePdf, TOPICS, uploadPdf, type Audience, type DocumentShare, type LibraryDocument, type Topic } from "@/lib/documents";
import { plain } from "@/lib/foods";
import { fetchClientNames, fetchMyClients, fetchStaffNames, type MyClient } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";
import { useCoachingAccess } from "@/lib/useCoachingAccess";

type Draft = { id: string | null; title: string; topic: Topic; language: "vi" | "en"; summary: string; body: string; experience: string; source: string; audience: Audience; fileName: string | null };
type Filter = "all" | Audience | "archived";

const input = "min-h-12 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";
const label = "block text-xs text-zinc-400";
const FILTERS: Filter[] = ["all", "library", "shared", "archived"];

/** Document centre for staff: add articles and PDFs, publish them, send them to clients. */
export default function DocumentsPage() {
  const { t, lang, date } = useI18n();
  const access = useCoachingAccess();
  const [documents, setDocuments] = useState<LibraryDocument[] | null>(null);
  const [shares, setShares] = useState<DocumentShare[]>([]);
  const [clients, setClients] = useState<MyClient[]>([]);
  const emailOf = useClientEmails(clients.map((client) => client.id));
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [clientQuery, setClientQuery] = useState("");
  const [note, setNote] = useState("");
  const [forClient, setForClient] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const [docs, sent, mine] = await Promise.all([loadDocuments(), loadShares(), fetchMyClients()]);
    setDocuments(docs.data);
    if (docs.error || sent.error) return setError((docs.error || sent.error)!.message);
    setError("");
    setShares(sent.data);
    setClients(mine.data.filter((client) => client.relation === "assigned"));
    const [clientNames, staffNames] = await Promise.all([fetchClientNames(sent.data.map((s) => s.client_id)), fetchStaffNames(docs.data.map((d) => d.created_by))]);
    setNames(new Map([...clientNames, ...staffNames]));
  }, []);

  useEffect(() => {
    if (!access.ready) return;
    void Promise.resolve().then(() => {
      // Opened from a client's page: that client is already ticked when sending.
      setForClient(new URLSearchParams(window.location.search).get("client"));
      return load();
    });
  }, [access.ready, load]);

  if (!access.ready || !documents) return <PageSkeleton />;
  const adminSide = access.role === "admin" || access.role === "manager";
  const runsLibrary = access.role === "admin" || access.role === "nutrition_coach";
  const canAdd = runsLibrary || access.role === "trainer";
  const canEdit = (doc: LibraryDocument) => runsLibrary || (access.role === "trainer" && doc.created_by === access.userId && doc.audience === "shared");
  const words = plain(query).split(/\s+/).filter(Boolean);
  const list = documents.filter((doc) =>
    (filter === "archived" ? doc.status === "archived" : doc.status === "active" && (filter === "all" || doc.audience === filter)) &&
    words.every((word) => plain(`${doc.title} ${doc.summary || ""} ${doc.body || ""}`).includes(word)));

  function startEdit(doc: LibraryDocument | null) {
    setMessage("");
    setFile(null);
    setDraft(doc
      ? { id: doc.id, title: doc.title, topic: doc.topic, language: doc.language, summary: doc.summary || "", body: doc.body || "", experience: doc.experience || "", source: doc.source || "", audience: doc.audience, fileName: doc.file_name }
      : { id: null, title: "", topic: access.role === "trainer" ? "training" : "nutrition", language: lang === "vi" ? "vi" : "en", summary: "", body: "", experience: "", source: "", audience: "shared", fileName: null });
    window.scrollTo({ top: 0 });
  }

  async function pickFile(next: File | undefined) {
    if (!next || !draft) return;
    const problem = await checkPdf(next);
    if (problem) return setMessage(t(problem === "tooLarge" ? "library.tooLarge" : "library.notPdf"));
    setMessage("");
    setFile(next);
    if (!draft.title.trim()) setDraft({ ...draft, title: next.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").slice(0, 160) });
  }

  async function save() {
    if (!draft || !access.userId) return;
    const original = documents?.find((doc) => doc.id === draft.id);
    if (!draft.title.trim()) return setMessage(t("library.titleRequired"));
    if (!draft.body.trim() && !file && !draft.fileName) return setMessage(t("library.contentRequired"));
    setBusy(true);
    const row: Record<string, unknown> = {
      title: draft.title.trim(),
      topic: draft.topic,
      language: draft.language,
      summary: draft.summary.trim() || null,
      body: draft.body.trim() || null,
      experience: draft.experience.trim() || null,
      source: draft.source.trim() || null,
      audience: draft.audience,
    };
    let uploaded: string | null = null;
    if (file) {
      const { path, error: uploadError } = await uploadPdf(access.userId, file);
      if (uploadError) {
        setBusy(false);
        return setMessage(`${t("library.uploadFailed")} ${uploadError.message}`);
      }
      uploaded = path;
      Object.assign(row, { file_path: path, file_name: file.name.slice(-200), file_size: file.size });
    } else if (original?.file_path && !draft.fileName) {
      Object.assign(row, { file_path: null, file_name: null, file_size: null });
    }
    const result = original
      ? await supabase.from("documents").update(row).eq("id", original.id).eq("updated_at", original.updated_at).select("id")
      : await supabase.from("documents").insert(row).select("id");
    setBusy(false);
    if (result.error || !result.data?.length) {
      if (uploaded) void removePdf(uploaded);
      if (!result.error) void load();
      return setMessage(result.error ? result.error.message : t("library.changedElsewhere"));
    }
    if (original?.file_path && "file_path" in row) void removePdf(original.file_path);
    setDraft(null);
    setFile(null);
    setMessage(t("library.saved"));
    void load();
  }

  async function setStatus(doc: LibraryDocument, status: LibraryDocument["status"]) {
    if (status === "archived" && !window.confirm(t("library.archiveAsk"))) return;
    setBusy(true);
    const { data, error: saveError } = await supabase.from("documents").update({ status }).eq("id", doc.id).eq("updated_at", doc.updated_at).select("id");
    setBusy(false);
    setMessage(saveError ? saveError.message : data?.length ? t(status === "archived" ? "library.archived" : "library.restored") : t("library.changedElsewhere"));
    void load();
  }

  function startSend(doc: LibraryDocument) {
    setMessage("");
    setNote("");
    setClientQuery("");
    setChosen(forClient && clients.some((client) => client.id === forClient) ? [forClient] : []);
    setSending(sending === doc.id ? null : doc.id);
  }

  async function send(doc: LibraryDocument) {
    setBusy(true);
    const { data, error: sendError } = await supabase.rpc("send_document", { p_document_id: doc.id, p_client_ids: chosen, p_message: note });
    setBusy(false);
    if (sendError) return setMessage(sendError.message);
    setSending(null);
    setMessage(t(Number(data) === 1 ? "library.sentOne" : "library.sentMany", { count: Number(data) }));
    if (Number(data) > 0) void prepareCelebrations().then(() => playBadge({ value: t("celebrate.sent"), label: doc.title, icon: "sent" }));
    void load();
  }

  async function takeBack(share: DocumentShare) {
    if (!window.confirm(t("library.takeBackAsk", { name: names.get(share.client_id) || "" }))) return;
    const { data, error: undoError } = await supabase.from("document_shares").delete().eq("id", share.id).select("id");
    setMessage(undoError ? undoError.message : t(data?.length ? "library.takenBack" : "library.changedElsewhere"));
    void load();
  }

  const open = documents.find((doc) => doc.id === reading);
  const shownClients = clients.filter((client) => plain(`${client.full_name} ${emailOf(client.id)}`).includes(plain(clientQuery)));

  return (
    <main className="min-h-screen bg-black p-3 pb-28 text-white md:p-5">
      <div className="mx-auto max-w-3xl">
        {adminSide ? <Link href="/admin" className="mb-4 inline-block text-sm font-semibold text-yellow-300">← Admin</Link> : <TrainerNav active="Library" />}
        {open ? <DocumentReader document={open} onClose={() => setReading(null)} /> : (
          <>
            <StaffLibraryTabs active="documents" />
            <h1 className="text-3xl font-black">{t("library.documentsTitle")}</h1>
            <p className="mt-1 text-sm text-zinc-400">{t(runsLibrary ? "library.hintTeam" : canAdd ? "library.hintPt" : "library.hintRead")}</p>
            {message && !draft ? <p role="status" className="mt-4 rounded-2xl border border-yellow-400/30 bg-yellow-400/10 p-3 text-sm text-yellow-100">{message}</p> : null}
            {error ? <p className="mt-4 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p> : null}

            {draft ? (
              <section aria-label={t(draft.id ? "library.edit" : "library.add")} className="mt-4 space-y-3 rounded-3xl border border-yellow-400/40 bg-white/[0.05] p-4">
                <h2 className="text-xl font-black">{t(draft.id ? "library.edit" : "library.add")}</h2>
                <div>
                  <input ref={picker} type="file" accept="application/pdf,.pdf" className="sr-only" tabIndex={-1} aria-label={t("library.pdfFile")} onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ""; }} />
                  <button type="button" onClick={() => picker.current?.click()} className="min-h-14 w-full rounded-2xl border border-dashed border-yellow-400/60 px-3 text-sm font-bold text-yellow-200">
                    {file ? `${file.name} · ${fileSize(file.size)}` : draft.fileName || t("library.choosePdf")}
                  </button>
                  {file || draft.fileName ? <button type="button" onClick={() => { setFile(null); setDraft({ ...draft, fileName: null }); }} className="min-h-11 text-sm font-bold text-zinc-400">{t("library.removePdf")}</button> : null}
                </div>
                <label className={label}>{t("library.titleField")}<input maxLength={160} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className={`mt-1 ${input}`} /></label>
                <div className="grid grid-cols-2 gap-3">
                  <label className={label}>{t("library.topic")}
                    <select value={draft.topic} onChange={(e) => setDraft({ ...draft, topic: e.target.value as Topic })} className={`mt-1 ${input}`}>
                      {TOPICS.map((key) => <option key={key} value={key}>{t(`library.topic.${key}` as MessageKey)}</option>)}
                    </select>
                  </label>
                  <label className={label}>{t("library.language")}
                    <select value={draft.language} onChange={(e) => setDraft({ ...draft, language: e.target.value as "vi" | "en" })} className={`mt-1 ${input}`}>
                      <option value="en">English</option>
                      <option value="vi">Tiếng Việt</option>
                    </select>
                  </label>
                </div>
                <label className={label}>{t("library.summary")}<textarea rows={2} maxLength={500} value={draft.summary} onChange={(e) => setDraft({ ...draft, summary: e.target.value })} className={`mt-1 py-2 ${input}`} /></label>
                <label className={label}>{t("library.body")}<textarea rows={6} maxLength={20000} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} className={`mt-1 py-2 ${input}`} /></label>
                <label className={label}>{t("library.experienceField")}<textarea rows={3} maxLength={2000} value={draft.experience} onChange={(e) => setDraft({ ...draft, experience: e.target.value })} className={`mt-1 py-2 ${input}`} /></label>
                <label className={label}>{t("library.sourceField")}<input maxLength={300} value={draft.source} onChange={(e) => setDraft({ ...draft, source: e.target.value })} className={`mt-1 ${input}`} /></label>
                <p className="text-xs text-zinc-400">{t("library.rights")}</p>
                {runsLibrary ? (
                  <fieldset className="grid gap-2">
                    <legend className="mb-1 text-xs text-zinc-400">{t("library.whoReads")}</legend>
                    {(["shared", "library"] as const).map((audience) => (
                      <label key={audience} className={`flex min-h-12 items-center gap-3 rounded-xl border px-3 text-sm font-bold ${draft.audience === audience ? "border-yellow-400 text-white" : "border-white/10 text-zinc-300"}`}>
                        <input type="radio" name="audience" checked={draft.audience === audience} onChange={() => setDraft({ ...draft, audience })} className="h-5 w-5 accent-yellow-400" />
                        {t(audience === "library" ? "library.forEveryone" : "library.forSent")}
                      </label>
                    ))}
                  </fieldset>
                ) : null}
                {message ? <p role="alert" className="rounded-2xl border border-yellow-400/30 bg-yellow-400/10 p-3 text-sm text-yellow-100">{message}</p> : null}
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" disabled={busy} onClick={() => { setDraft(null); setMessage(""); }} className="min-h-12 rounded-2xl border border-white/15 text-sm font-bold text-zinc-200">{t("common.cancel")}</button>
                  <button type="button" disabled={busy} onClick={save} className="min-h-12 rounded-2xl bg-yellow-400 text-sm font-black text-black disabled:opacity-50">{busy ? t("library.saving") : t("common.save")}</button>
                </div>
              </section>
            ) : (
              <>
                {canAdd ? <button type="button" onClick={() => startEdit(null)} className="mt-4 min-h-12 w-full rounded-2xl bg-yellow-400 font-black text-black">{t("library.add")}</button> : null}
                <input type="search" aria-label={t("library.search")} placeholder={t("library.search")} value={query} onChange={(e) => setQuery(e.target.value)} className={`mt-4 ${input}`} />
                <div className="mt-3 flex flex-wrap gap-2">
                  {FILTERS.map((key) => (
                    <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)} className={`min-h-11 rounded-full px-4 text-sm font-bold ${filter === key ? "bg-white text-black" : "border border-white/15 text-zinc-200"}`}>{t(`library.filter.${key}` as MessageKey)}</button>
                  ))}
                </div>
                {!list.length ? <p className="mt-6 text-sm text-zinc-400">{t("library.none")}</p> : null}
                <ul className="mt-4 space-y-3">
                  {list.map((doc) => {
                    const sent = shares.filter((share) => share.document_id === doc.id);
                    const opened = sent.filter((share) => share.opened_at).length;
                    return (
                      <li key={doc.id} className="rounded-3xl border border-white/10 bg-white/[0.04] p-4">
                        <button type="button" onClick={() => { setReading(doc.id); window.scrollTo({ top: 0 }); }} className="block w-full text-left">
                          <span className="block text-lg font-black leading-snug">{doc.title}</span>
                          <span className="mt-1 block text-xs text-zinc-400">{[t(`library.topic.${doc.topic}` as MessageKey), doc.language.toUpperCase(), doc.file_path ? `PDF ${fileSize(doc.file_size)}` : "", doc.created_by ? names.get(doc.created_by) || "" : "", date(doc.updated_at)].filter(Boolean).join(" · ")}</span>
                          {doc.summary ? <span className="mt-1 block text-sm text-zinc-300">{doc.summary}</span> : null}
                        </button>
                        <p className="mt-2 text-sm font-bold text-yellow-200">{t(doc.audience === "library" ? "library.forEveryone" : "library.forSent")}</p>
                        {sent.length ? (
                          <details className="mt-1 text-sm text-zinc-300">
                            <summary className="flex min-h-11 cursor-pointer items-center">{t("library.sentSummary", { sent: sent.length, opened })}</summary>
                            <ul className="divide-y divide-white/[0.07]">
                              {sent.map((share) => (
                                <li key={share.id} className="flex min-h-11 items-center justify-between gap-3">
                                  <span className="min-w-0">{names.get(share.client_id) || "—"} · {share.opened_at ? t("library.openedOn", { date: date(share.opened_at) }) : t("library.notOpened")}<ClientEmail id={share.client_id} /></span>
                                  {access.role === "admin" || share.sent_by === access.userId ? <button type="button" onClick={() => takeBack(share)} className="min-h-11 shrink-0 font-bold text-rose-300">{t("library.takeBack")}</button> : null}
                                </li>
                              ))}
                            </ul>
                          </details>
                        ) : null}
                        <div className="mt-3 flex flex-wrap gap-2">
                          {canAdd && doc.status === "active" ? <button type="button" aria-expanded={sending === doc.id} onClick={() => startSend(doc)} className="min-h-11 rounded-xl bg-yellow-400 px-4 text-sm font-black text-black">{t("library.send")}</button> : null}
                          {canEdit(doc) ? <button type="button" onClick={() => startEdit(doc)} className="min-h-11 rounded-xl border border-white/15 px-4 text-sm font-bold text-zinc-200">{t("food.editShort")}</button> : null}
                          {canEdit(doc) ? <button type="button" disabled={busy} onClick={() => setStatus(doc, doc.status === "active" ? "archived" : "active")} className="min-h-11 rounded-xl px-3 text-sm font-bold text-zinc-400">{t(doc.status === "active" ? "food.hide" : "food.restore")}</button> : null}
                        </div>
                        {sending === doc.id ? (
                          <div className="mt-3 rounded-2xl border border-yellow-400/40 p-3">
                            {clients.length ? (
                              <>
                                {clients.length > 8 ? <input type="search" aria-label={t("library.findClient")} placeholder={t("library.findClient")} value={clientQuery} onChange={(e) => setClientQuery(e.target.value)} className={input} /> : null}
                                <ul className="max-h-64 overflow-y-auto">
                                  {shownClients.map((client) => (
                                    <li key={client.id}>
                                      <label className="flex min-h-11 items-center gap-3 text-base">
                                        <input type="checkbox" checked={chosen.includes(client.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, client.id] : chosen.filter((id) => id !== client.id))} className="h-5 w-5 accent-yellow-400" />
                                        <ClientAvatar id={client.id} name={client.full_name} className="h-9 w-9 text-xs" />
                                        <span className="min-w-0">{client.full_name}<ClientEmail id={client.id} /></span>
                                        {sent.some((share) => share.client_id === client.id) ? <span className="text-xs text-zinc-500">{t("library.alreadySent")}</span> : null}
                                      </label>
                                    </li>
                                  ))}
                                </ul>
                                <label className={`mt-2 ${label}`}>{t("library.message")}<textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={`mt-1 py-2 ${input}`} /></label>
                                <button type="button" disabled={busy || !chosen.length} onClick={() => send(doc)} className="mt-3 min-h-12 w-full rounded-2xl bg-yellow-400 text-sm font-black text-black disabled:opacity-40">{t(chosen.length === 1 ? "library.sendToOne" : "library.sendToMany", { count: chosen.length })}</button>
                              </>
                            ) : <p className="text-sm text-zinc-300">{t("library.noClients")}</p>}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </>
        )}
      </div>
    </main>
  );
}
