"use client";

import Link from "next/link";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import FXABrandLogo from "@/components/FXABrandLogo";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { useI18n } from "@/lib/i18n";
import { studioLink } from "@/lib/studioCode";
import { supabase } from "@/lib/supabaseClient";

/** The sheet for the studio wall, one page of letter or A4 paper. Both languages, whatever the admin's own is. */
export default function StudioCodeSheet() {
  const router = useRouter();
  const { t } = useI18n();
  const [svg, setSvg] = useState("");
  useEffect(() => {
    void (async () => {
      const { role } = await getCurrentUserRole();
      if (role !== "admin") return router.replace("/login");
      const { data } = await supabase.from("studio_codes").select("token").eq("is_active", true).maybeSingle();
      const token = (data as { token: string } | null)?.token;
      if (!token) return router.replace("/admin/surveys?tab=wall");
      setSvg(await QRCode.toString(studioLink(token), { type: "svg", margin: 0, errorCorrectionLevel: "M" }));
    })();
  }, [router]);

  return (
    <main className="min-h-screen bg-zinc-900 px-3 py-5 print:min-h-0 print:bg-white print:p-0">
      <style>{"@page{size:portrait;margin:0}@media print{html,body{background:#fff!important}nextjs-portal,[data-language-toggle]{display:none!important}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}"}</style>
      <div className="mx-auto mb-4 flex max-w-[640px] gap-2 print:hidden">
        <Link href="/admin/surveys?tab=wall" className="flex min-h-12 items-center rounded-2xl border border-white/25 px-4 text-base text-white">←</Link>
        <button type="button" disabled={!svg} onClick={() => window.print()} className="min-h-12 flex-1 rounded-2xl bg-yellow-400 text-base font-bold text-black disabled:opacity-40">{t("voice.printNow")}</button>
      </div>
      <article lang="en" className="mx-auto flex aspect-[8.5/11] w-full max-w-[640px] flex-col bg-[#fcb426] text-black print:aspect-auto print:h-[100vh] print:max-w-none">
        <div className="flex flex-1 flex-col justify-between px-[8%] pb-[5%] pt-[7%]">
          <FXABrandLogo className="h-auto w-[42%] !text-black" />
          <div>
            <h1 className="text-[clamp(28px,8.5vw,56px)] font-black leading-[1] tracking-tight print:text-[60pt]">How was it today?</h1>
            <p lang="vi" className="mt-[2%] text-[clamp(16px,4.4vw,29px)] font-semibold leading-snug print:text-[25pt]">Hôm nay bạn thấy thế nào?</p>
          </div>
        </div>
        <div className="flex items-center gap-[6%] bg-white px-[8%] py-[7%]">
          <div aria-label="QR" role="img" className="w-[46%] shrink-0 [&_svg]:block [&_svg]:h-auto [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />
          <div className="text-[clamp(12px,3.1vw,20px)] leading-snug print:text-[17pt]">
            <p className="font-bold">Scan with your phone camera to leave a review, a compliment, a complaint or a report.</p>
            <p className="mt-[6%]">No app, no sign-in. Anonymous if you like.</p>
            <p lang="vi" className="mt-[10%] font-bold">Quét bằng camera điện thoại để đánh giá, khen, góp ý hoặc báo sự cố.</p>
            <p lang="vi" className="mt-[6%]">Không cần app hay đăng nhập. Có thể ẩn danh.</p>
          </div>
        </div>
      </article>
    </main>
  );
}
