export const FINANCE_CURRENCIES = ["CAD", "VND", "USD"] as const;
export type FinanceCurrency = (typeof FINANCE_CURRENCIES)[number];

export const CURRENCY_LABELS: Record<FinanceCurrency, string> = {
  CAD: "CAD · Đô la Canada",
  VND: "VND · Việt Nam đồng",
  USD: "USD · Đô la Mỹ",
};

export function normalizeCurrency(value: string | null | undefined): FinanceCurrency {
  const upper = (value || "CAD").toUpperCase();
  return (FINANCE_CURRENCIES as readonly string[]).includes(upper)
    ? (upper as FinanceCurrency)
    : "CAD";
}

/** Number of decimals an amount may carry in this currency. */
export function currencyDecimals(currency: string | null | undefined) {
  return normalizeCurrency(currency) === "VND" ? 0 : 2;
}

/** Input `step` attribute for an amount field in this currency. */
export function currencyStep(currency: string | null | undefined) {
  return currencyDecimals(currency) === 0 ? "1" : "0.01";
}

/** Rounds to the currency's allowed decimals. */
export function roundForCurrency(value: number, currency: string | null | undefined) {
  const factor = 10 ** currencyDecimals(currency);
  return Math.round(value * factor) / factor;
}

/** True when the amount has no more decimals than the currency allows. */
export function isValidCurrencyAmount(value: number, currency: string | null | undefined) {
  return Number.isFinite(value) && roundForCurrency(value, currency) === value;
}

function toNumber(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Formats an amount in its own currency. No conversion. */
export function formatMoney(value: unknown, currency: string | null | undefined = "CAD") {
  const code = normalizeCurrency(currency);
  const decimals = currencyDecimals(code);
  if (code === "VND") {
    return new Intl.NumberFormat("vi-VN", {
      style: "currency",
      currency: "VND",
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(toNumber(value));
  }
  return new Intl.NumberFormat(code === "USD" ? "en-US" : "en-CA", {
    style: "currency",
    currency: code,
    currencyDisplay: code === "USD" ? "code" : "symbol",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(toNumber(value));
}

/** Adds an amount into a per-currency total map. */
export function addToCurrencyTotals(
  totals: Map<FinanceCurrency, number>,
  currency: string | null | undefined,
  amount: number,
) {
  const code = normalizeCurrency(currency);
  totals.set(code, (totals.get(code) || 0) + amount);
}

/** Sorted entries (CAD first) of a per-currency total map. */
export function currencyEntries(totals: Map<FinanceCurrency, number>) {
  return FINANCE_CURRENCIES.filter((code) => totals.has(code)).map(
    (code) => [code, totals.get(code) || 0] as const,
  );
}

/** "$1,200.00 · 4.500.000 ₫" — joins per-currency totals; CAD 0 when empty. */
export function formatCurrencyTotals(totals: Map<FinanceCurrency, number>) {
  const entries = currencyEntries(totals);
  if (entries.length === 0) return formatMoney(0, "CAD");
  return entries.map(([code, value]) => formatMoney(value, code)).join(" · ");
}

type AccountCurrencyRelation = { currency?: string | null } | { currency?: string | null }[] | null | undefined;

/**
 * True for a transaction that belongs to the CAD books: its account is CAD, or it
 * has no account (legacy rows). Use with a select that embeds
 * `finance_accounts(currency)`, so CAD-only reports never add VND or USD amounts.
 */
export function isCadTransaction(row: { finance_accounts?: AccountCurrencyRelation }) {
  const relation = Array.isArray(row.finance_accounts) ? row.finance_accounts[0] : row.finance_accounts;
  return normalizeCurrency(relation?.currency) === "CAD";
}
