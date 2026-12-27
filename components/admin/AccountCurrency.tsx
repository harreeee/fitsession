"use client";

import { useState } from "react";
import { CURRENCY_LABELS, FINANCE_CURRENCIES, currencyStep, formatMoney, isValidCurrencyAmount, normalizeCurrency, type FinanceCurrency } from "@/lib/money";
import { supabase } from "@/lib/supabaseClient";

type Account = { id: string; name: string; currency: string };
const field = "mt-1 min-h-12 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

/** Changes the currency of an account. Recorded amounts are never converted: see the database function. */
export default function AccountCurrency({ account, balance, used, onDone }: { account: Account; balance: number; used: boolean; onDone: (message: string) => void }) {
  const from = normalizeCurrency(account.currency);
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState<FinanceCurrency | "">("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const value = Number(amount);
  const ready = to !== "" && amount.trim() !== "" && isValidCurrencyAmount(value, to);
  // Shown from the stronger currency, so the number is easy to check.
  const rate = ready && value > 0 && balance > 0 ? value / balance : 0;

  async function save() {
    if (!ready || !to) return setError(to === "VND" ? "Nhập số dư VND là số nguyên." : "Chọn tiền tệ và nhập số dư mới (tối đa 2 số lẻ).");
    setBusy(true);
    setError("");
    const { error: problem } = await supabase.rpc("change_finance_account_currency", { p_account_id: account.id, p_currency: to, p_new_balance: value, p_expected_balance: Math.round(balance * 100) / 100 });
    setBusy(false);
    if (problem) return setError(/BALANCE_CHANGED/.test(problem.message) ? "Số dư vừa thay đổi. Tải lại trang rồi thử lại." : /at least one CAD/.test(problem.message) ? "Phải giữ ít nhất một nguồn CAD để thu tiền gói tập và công nợ." : problem.message);
    setOpen(false);
    onDone(`Đã đổi ${account.name} sang ${to}.`);
  }

  if (!open) return <button type="button" onClick={() => setOpen(true)} className="min-h-11 text-sm font-semibold text-yellow-300">Đổi tiền tệ</button>;
  return (
    <div className="mt-3 w-full border-t border-white/10 pt-3">
      <p className="text-sm font-semibold">Đổi {from} sang</p>
      <div role="radiogroup" aria-label={`Tiền tệ mới của ${account.name}`} className="mt-2 grid grid-cols-2 gap-2">
        {FINANCE_CURRENCIES.filter((code) => code !== from).map((code) => (
          <button key={code} type="button" role="radio" aria-checked={to === code} title={CURRENCY_LABELS[code]} onClick={() => { setTo(code); setAmount(balance === 0 ? "0" : ""); setError(""); }} className={`min-h-12 rounded-xl border-2 text-base font-bold ${to === code ? "border-yellow-400 bg-yellow-400 text-black" : "border-white/20"}`}>{code}</button>
        ))}
      </div>
      {to ? (
        <>
          <label className="mt-3 block text-sm text-zinc-300">Số dư thật hiện có ({to})
            <input type="number" inputMode="decimal" step={currencyStep(to)} value={amount} onChange={(e) => setAmount(e.target.value)} className={field} />
          </label>
          {ready ? <p className="mt-1 text-sm text-zinc-300">{formatMoney(balance, from)} → <b className="text-white">{formatMoney(value, to)}</b>{rate ? ` · 1 ${rate >= 1 ? from : to} = ${formatMoney(rate >= 1 ? rate : 1 / rate, rate >= 1 ? to : from)}` : ""}</p> : null}
          <ul className="mt-3 list-disc space-y-1 pl-4 text-sm leading-6 text-zinc-300">
            {used ? <li>Giao dịch cũ giữ nguyên bằng {from}, nằm ở nguồn “{account.name} · {from}” đã ngừng dùng.</li> : <li>Nguồn này chưa có giao dịch nên đổi trực tiếp.</li>}
            {from === "CAD" ? <li className="text-amber-200">Nguồn {to} chưa nhận được tiền gói tập, công nợ và lương. Các khoản đó vẫn phải chọn nguồn CAD.</li> : null}
          </ul>
        </>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-sm text-rose-300">{error}</p> : null}
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={busy || !ready} onClick={save} className="min-h-12 flex-1 rounded-xl bg-yellow-400 px-4 text-sm font-bold text-black disabled:opacity-40">{busy ? "Đang lưu..." : to ? `Đổi sang ${to}` : "Đổi tiền tệ"}</button>
        <button type="button" disabled={busy} onClick={() => setOpen(false)} className="min-h-12 rounded-xl border border-white/20 px-4 text-sm">Huỷ</button>
      </div>
    </div>
  );
}
