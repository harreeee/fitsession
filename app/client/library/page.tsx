"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import DocumentReader from "@/components/library/DocumentReader";
import FoodGuide from "@/components/library/FoodGuide";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { loadDocuments, loadShares, TOPICS, type DocumentShare, type LibraryDocument, type Topic } from "@/lib/documents";
import { plain } from "@/lib/foods";
import { fetchStaffNames } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";

// The client's library: documents their coaches sent, FxA knowledge, and the food guide.
export default function ClientLibraryPage() {
  const router = useRouter();
  const { t, lang, date } = useI18n();
  const [clientId, setClientId] = useState<string | null>(null);
  const [tab, setTab] = useState<"documents" | "foods">("documents");
  const [documents, setDocuments] = useState<LibraryDocument[] | null>(null);
  const [shares, setShares] = useState<DocumentShare[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [topic, setTopic] = useState<Topic | "">("");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async (id: string) => {
    const [docs, sent] = await Promise.all([loadDocuments(), loadShares({ clientId: id })]);
    setDocuments(docs.data);
    setShares(sent.data);
    if (docs.error || sent.error) return setError(t("library.loadFailed"));
    setError("");
    setNames(await fetchStaffNames(sent.data.map((share) => share.sent_by)));
  }, [t]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const { user, role } = await getCurrentUserRole();
      if (!alive) return;
      if (!user) return router.push("/client/login");
      if (role !== "client") return router.push("/client");
      const { data } = await supabase.from("clients").select("id").eq("profile_id", user.id).maybeSingle();
      if (!alive) return;
      const id = (data as { id: string } | null)?.id;
      if (!id) {
        setDocuments([]);
        return setError(t("client.noAccount"));
      }
      if (window.location.hash === "#foods") setTab("foods");
      setClientId(id);
      await load(id);
    })();
    return () => {
      alive = false;
    };
  }, [router, load, t]);

  if (!documents) return <PageSkeleton />;
  const byId = new Map(documents.map((doc) => [doc.id, doc]));
  const received = shares.filter((share) => byId.has(share.document_id));

  function open(id: string) {
    setOpenId(id);
    window.scrollTo({ top: 0 });
    if (shares.some((share) => share.document_id === id && !share.opened_at)) {
      setShares((list) => list.map((share) => (share.document_id === id ? { ...share, opened_at: new Date().toISOString() } : share)));
      // The request is only sent once something waits for it.
      void supabase.rpc("mark_document_opened", { p_document_id: id }).then(() => undefined);
    }
  }

  const current = openId ? byId.get(openId) : undefined;
  if (current) {
    const share = shares.find((row) => row.document_id === current.id);
    return <DocumentReader document={current} message={share?.message} from={share?.sent_by ? names.get(share.sent_by) : undefined} onClose={() => setOpenId(null)} />;
  }

  const words = plain(query).split(/\s+/).filter(Boolean);
  // Articles in the reader's language come first.
  const knowledge = documents.filter((doc) => doc.audience === "library").sort((a, b) => Number(b.language === lang) - Number(a.language === lang));
  const shownTopics = TOPICS.filter((key) => knowledge.some((doc) => doc.topic === key));
  const list = knowledge.filter((doc) => (!topic || doc.topic === topic) && words.every((word) => plain(`${doc.title} ${doc.summary || ""} ${doc.body || ""}`).includes(word)));

  return (
    <div className="space-y-4">
      <PageTitle eyebrow="FxA" title={t("nav.library")} subtitle={t("library.clientSubtitle")} />
      <div role="tablist" className="grid grid-cols-2 gap-1 rounded-2xl bg-white/[0.05] p-1">
        {(["documents", "foods"] as const).map((id) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`min-h-11 rounded-xl text-sm font-bold ${tab === id ? "bg-yellow-400 text-black" : "text-zinc-300"}`}>
            {t(id === "documents" ? "library.tabKnowledge" : "library.tabFoods")}
          </button>
        ))}
      </div>
      {error ? <p className="rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p> : null}

      {tab === "foods" ? (clientId ? <FoodGuide clientId={clientId} /> : null) : (
        <>
          {received.length ? (
            <section aria-labelledby="sent-title">
              <h2 id="sent-title" className="text-lg font-black">{t("library.sentToYou")}</h2>
              <ul className="mt-2 space-y-2">
                {received.map((share) => {
                  const doc = byId.get(share.document_id)!;
                  return (
                    <li key={share.id}>
                      <button type="button" onClick={() => open(doc.id)} className={`w-full rounded-2xl p-4 text-left ${share.opened_at ? "border border-white/10 bg-white/[0.04]" : "bg-yellow-400 text-black"}`}>
                        <span className="block font-black">{doc.title}</span>
                        <span className={`mt-1 block text-sm ${share.opened_at ? "text-zinc-400" : "text-black/80"}`}>
                          {[share.opened_at ? "" : t("library.new"), (share.sent_by && names.get(share.sent_by)) || "", date(share.sent_at), doc.file_path ? "PDF" : ""].filter(Boolean).join(" · ")}
                        </span>
                        {share.message ? <span className="mt-1 line-clamp-2 block text-sm">{share.message}</span> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          <section aria-labelledby="knowledge-title">
            <h2 id="knowledge-title" className="text-lg font-black">{t("library.knowledge")}</h2>
            {knowledge.length > 5 ? <input type="search" aria-label={t("library.search")} placeholder={t("library.search")} value={query} onChange={(e) => setQuery(e.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400" /> : null}
            {shownTopics.length > 1 ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {(["", ...shownTopics] as const).map((key) => (
                  <button key={key || "all"} type="button" aria-pressed={topic === key} onClick={() => setTopic(key)} className={`min-h-11 rounded-full px-4 text-sm font-bold ${topic === key ? "bg-white text-black" : "border border-white/15 text-zinc-200"}`}>
                    {t(key ? (`library.topic.${key}` as MessageKey) : "library.allTopics")}
                  </button>
                ))}
              </div>
            ) : null}
            {list.length ? (
              <ul className="mt-3 space-y-2">
                {list.map((doc) => (
                  <li key={doc.id}>
                    <button type="button" onClick={() => open(doc.id)} className="w-full rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left">
                      <span className="block font-bold text-white">{doc.title}</span>
                      {doc.summary ? <span className="mt-1 line-clamp-2 block text-sm text-zinc-300">{doc.summary}</span> : null}
                      <span className="mt-1 block text-xs text-zinc-500">{[t(`library.topic.${doc.topic}` as MessageKey), doc.language.toUpperCase(), doc.file_path ? "PDF" : ""].filter(Boolean).join(" · ")}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-2 text-sm text-zinc-400">{t(knowledge.length ? "library.noMatch" : "library.knowledgeEmpty")}</p>}
          </section>
        </>
      )}
    </div>
  );
}
