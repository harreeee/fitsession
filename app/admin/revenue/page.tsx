"use client";
import { withEmail } from "@/lib/clientCards";
import AccountCurrency from "@/components/admin/AccountCurrency";
import { allRows } from "@/lib/dataIntegrity";
import { businessDate, currentPackage as selectCurrentPackage } from "@/lib/businessTime";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { supabase } from "../../../lib/supabaseClient";
import { getCurrentUserRole } from "../../../lib/checkUserRole";
import {
  CURRENCY_LABELS,
  FINANCE_CURRENCIES,
  addToCurrencyTotals,
  currencyStep,
  formatCurrencyTotals,
  formatMoney,
  isValidCurrencyAmount,
  normalizeCurrency,
  type FinanceCurrency,
} from "@/lib/money";

type AdminRole = "admin" | "manager";
type TabKey =
  | "overview"
  | "journal"
  | "payables"
  | "accounts"
  | "categories"
  | "profit_loss";
type TransactionType = "income" | "expense" | "cash_adjustment";
type CategoryKind = "income" | "expense";
type ReportGroup =
  | "sales_revenue"
  | "revenue_deduction"
  | "cost_of_sales"
  | "financial_income"
  | "financial_expense"
  | "selling_expense"
  | "admin_expense"
  | "other_income"
  | "other_expense"
  | "income_tax_current"
  | "income_tax_deferred"
  | "cash_only";
type PayableStatus = "unpaid" | "partial" | "paid" | "cancelled";
type PayableType =
  | "salary"
  | "commission"
  | "rent"
  | "utilities"
  | "internet"
  | "insurance"
  | "supplier"
  | "tax"
  | "loan"
  | "marketing"
  | "equipment"
  | "depreciation"
  | "other";
type AccountType = "cash" | "bank" | "credit_card" | "e_wallet" | "other";

type FinanceAccount = {
  id: string;
  name: string;
  account_type: AccountType;
  currency: string;
  opening_balance: number | string;
  allow_negative: boolean;
  is_active: boolean;
  notes: string | null;
  created_at: string;
};

type FinanceCategory = {
  id: string;
  name: string;
  category_kind: CategoryKind;
  system_key: string | null;
  parent_id: string | null;
  report_group: ReportGroup;
  is_system: boolean;
  is_active: boolean;
  sort_order: number;
};

type FinanceTransfer = {
  id: string;
  from_account_id: string;
  to_account_id: string;
  amount: number | string;
  transfer_date: string;
  notes: string | null;
  created_at: string;
};

type BusinessTransaction = {
  id: string;
  transaction_type: TransactionType;
  source: string;
  title: string;
  amount: number | string;
  notes: string | null;
  transaction_date: string;
  accounting_month: string | null;
  report_group: ReportGroup | null;
  counterparty: string | null;
  document_no: string | null;
  payable_id: string | null;
  account_id: string | null;
  category_id: string | null;
  transfer_id: string | null;
  trainer_id: string | null;
  client_id: string | null;
  created_at: string;
};

type BusinessPayable = {
  id: string;
  accounting_month: string;
  payable_type: PayableType;
  counterparty: string;
  title: string;
  total_amount: number | string;
  paid_amount: number | string;
  due_date: string | null;
  expense_group: ReportGroup;
  notes: string | null;
  status: PayableStatus;
  category_id: string | null;
  trainer_id: string | null;
  created_at: string;
  updated_at: string;
};

type PayableEditState = {
  id: string;
  categoryId: string;
  trainerId: string;
  counterparty: string;
  title: string;
  totalAmount: string;
  accountingMonth: string;
  dueDate: string;
  notes: string;
  editReason: string;
  paidAmount: number;
};

type StaffProfile = {
  id: string;
  full_name: string | null;
  email: string | null;
  role: string | null;
};

type ClientRelation = {
  id: string;
  full_name: string | null;
  client_code: string | null;
  email: string | null;
  status: string | null;
};

type ClientDebt = {
  id: string;
  client_id: string;
  plan_name: string | null;
  price: number | string | null;
  amount_paid: number | string | null;
  balance_due: number | string | null;
  debt_deadline: string | null;
  debt_month: string | null;
  status: string | null;
  created_at: string;
  clients: ClientRelation | ClientRelation[] | null;
};

const TABS: Array<{ key: TabKey; title: string; detail: string; group: "main" | "settings" }> = [
  { key: "overview", title: "Tổng quan", detail: "Số dư, lãi lỗ và việc cần làm", group: "main" },
  { key: "journal", title: "Sổ thu chi", detail: "Ghi nhận tiền vào và tiền ra", group: "main" },
  { key: "payables", title: "Công nợ", detail: "Khách còn nợ và khoản phải trả", group: "main" },
  { key: "profit_loss", title: "Lãi / lỗ", detail: "Theo nhóm kế toán quản trị", group: "main" },
  { key: "accounts", title: "Tài khoản & tiền tệ", detail: "Quỹ, ngân hàng, chuyển khoản", group: "settings" },
  { key: "categories", title: "Danh mục", detail: "Danh mục hệ thống và custom", group: "settings" },
];

const ACCOUNT_TYPES: Array<{ value: AccountType; label: string }> = [
  { value: "cash", label: "Tiền mặt" },
  { value: "bank", label: "Tài khoản ngân hàng" },
  { value: "credit_card", label: "Thẻ tín dụng" },
  { value: "e_wallet", label: "Ví điện tử" },
  { value: "other", label: "Nguồn khác" },
];


const REPORT_GROUP_LABELS: Record<ReportGroup, string> = {
  sales_revenue: "Doanh thu bán hàng / dịch vụ",
  revenue_deduction: "Giảm trừ doanh thu",
  cost_of_sales: "Giá vốn / chi phí trực tiếp",
  financial_income: "Doanh thu tài chính",
  financial_expense: "Chi phí tín dụng / tài chính",
  selling_expense: "Chi phí bán hàng / Marketing",
  admin_expense: "Chi phí quản lý",
  other_income: "Thu nhập khác",
  other_expense: "Chi phí khác",
  income_tax_current: "Thuế",
  income_tax_deferred: "Thuế hoãn lại",
  cash_only: "Dòng tiền / đầu tư, không vào lãi lỗ",
};

const CUSTOM_REPORT_GROUPS: Array<{ value: ReportGroup; label: string }> = [
  { value: "admin_expense", label: "Chi phí quản lý" },
  { value: "selling_expense", label: "Chi phí bán hàng / Marketing" },
  { value: "financial_expense", label: "Chi phí tín dụng / tài chính" },
  { value: "cost_of_sales", label: "Giá vốn / chi phí trực tiếp" },
  { value: "other_expense", label: "Chi phí khác" },
  { value: "income_tax_current", label: "Thuế" },
  { value: "cash_only", label: "Đầu tư / dòng tiền, không vào lãi lỗ" },
];

function currentMonthKey(){return businessDate().slice(0,7);}

function todayValue() {
  return businessDate();
}

function monthStart(monthKey: string) {
  return `${monthKey}-01`;
}

function monthLabel(monthKey: string) {
  const [year, month] = monthKey.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString("vi-VN", {
    month: "long",
    year: "numeric",
  });
}

function normalizeMonth(value: string | null | undefined) {
  return (value || currentMonthKey()).slice(0, 7);
}

function numberValue(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function money(value: unknown, currency: string | null | undefined = "CAD") {
  return formatMoney(value, currency);
}

function CurrencyBadge({ currency }: { currency: string | null | undefined }) {
  const code = normalizeCurrency(currency);
  const tone =
    code === "VND"
      ? "border-sky-400/30 bg-sky-400/10 text-sky-300"
      : code === "USD"
        ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300"
        : "border-yellow-400/30 bg-yellow-400/10 text-yellow-300";
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide ${tone}`}>
      {code}
    </span>
  );
}

function formatDate(value: string | null | undefined) {
  if (!value) return "-";
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("vi-VN");
}

function staffName(profile: StaffProfile | undefined) {
  return profile?.full_name || profile?.email || "Không rõ";
}

function getClient(value: ClientDebt["clients"]) {
  return Array.isArray(value) ? value[0] || null : value || null;
}

function categorySource(category: FinanceCategory | undefined) {
  return category?.system_key || "custom_expense";
}

function payableTypeFromCategory(category: FinanceCategory | undefined): PayableType {
  switch (category?.system_key) {
    case "salary":
      return "salary";
    case "rent":
      return "rent";
    case "utilities":
      return "utilities";
    case "internet":
      return "internet";
    case "insurance":
      return "insurance";
    case "tax":
      return "tax";
    case "credit_expense":
      return "loan";
    case "marketing":
      return "marketing";
    case "capital_investment":
      return "equipment";
    case "depreciation":
      return "depreciation";
    default:
      return "other";
  }
}

function inputClass() {
  return "w-full rounded-xl border border-white/15 bg-black/70 px-3 py-2.5 text-sm text-white outline-none placeholder:text-zinc-600 focus:border-yellow-400 disabled:cursor-not-allowed disabled:opacity-50";
}

function selectClass() {
  return "w-full rounded-xl border border-white/15 bg-white px-3 py-2.5 text-sm text-black outline-none focus:border-yellow-400 disabled:cursor-not-allowed disabled:opacity-50";
}

function Card({
  eyebrow,
  title,
  children,
  action,
}: {
  eyebrow: string;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="rounded-3xl border border-white/10 bg-white/[0.045] p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-yellow-400">
            {eyebrow}
          </p>
          <h2 className="mt-1 text-xl font-semibold text-white md:text-2xl">{title}</h2>
        </div>
        {action}
      </div>
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Kpi({
  label,
  value,
  detail,
  tone = "neutral",
}: {
  label: string;
  value: string;
  detail: string;
  tone?: "neutral" | "green" | "red" | "yellow" | "blue";
}) {
  const styles = {
    neutral: "border-white/10 bg-white/[0.04] text-white",
    green: "border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-300",
    red: "border-rose-400/20 bg-rose-400/[0.07] text-rose-300",
    yellow: "border-yellow-400/25 bg-yellow-400/[0.08] text-yellow-300",
    blue: "border-sky-400/20 bg-sky-400/[0.07] text-sky-300",
  }[tone];

  return (
    <div className={`rounded-2xl border p-4 ${styles}`}>
      <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
        {label}
      </p>
      <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs leading-5 text-zinc-500">{detail}</p>
    </div>
  );
}

export default function RevenuePage() {
  const router = useRouter();
  const [role, setRole] = useState<AdminRole | null>(null);
  const [checkingRole, setCheckingRole] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [activeTab, setActiveTab] = useState<TabKey>("overview");
  const [selectedMonth, setSelectedMonth] = useState(currentMonthKey());

  const [accounts, setAccounts] = useState<FinanceAccount[]>([]);
  const [categories, setCategories] = useState<FinanceCategory[]>([]);
  const [transactions, setTransactions] = useState<BusinessTransaction[]>([]);
  const [clientNames, setClientNames] = useState<Map<string, { id: string; full_name: string | null; client_code: string | null; email: string | null }>>(new Map());
  const [payables, setPayables] = useState<BusinessPayable[]>([]);
  const [transfers, setTransfers] = useState<FinanceTransfer[]>([]);
  const [staff, setStaff] = useState<StaffProfile[]>([]);
  const [allClientDebts, setClientDebts] = useState<ClientDebt[]>([]);
  // Debts of deactivated clients stay recorded but leave the lists and totals until asked for.
  const [showInactiveDebts, setShowInactiveDebts] = useState(false);
  const inactiveDebts = useMemo(() => allClientDebts.filter((row) => getClient(row.clients)?.status === "inactive"), [allClientDebts]);
  const clientDebts = useMemo(() => (showInactiveDebts ? allClientDebts : allClientDebts.filter((row) => getClient(row.clients)?.status !== "inactive")), [allClientDebts, showInactiveDebts]);
  // Opened from the dashboard: /admin/revenue?tab=payables&debt=<id>
  const [openDebtId, setOpenDebtId] = useState("");

  const [transactionType, setTransactionType] = useState<"income" | "expense">("income");
  const [transactionAccountId, setTransactionAccountId] = useState("");
  const [transactionCategoryId, setTransactionCategoryId] = useState("");
  const [transactionTitle, setTransactionTitle] = useState("");
  const [transactionAmount, setTransactionAmount] = useState("");
  const [transactionDate, setTransactionDate] = useState(todayValue());
  const [transactionMonth, setTransactionMonth] = useState(currentMonthKey());
  const [transactionCounterparty, setTransactionCounterparty] = useState("");
  const [transactionDocument, setTransactionDocument] = useState("");
  const [transactionNotes, setTransactionNotes] = useState("");
  const [transactionTrainerId, setTransactionTrainerId] = useState("");
  const [transactionDebtId, setTransactionDebtId] = useState("");

  const [accountName, setAccountName] = useState("");
  const [accountType, setAccountType] = useState<AccountType>("bank");
  const [accountCurrencyInput, setAccountCurrencyInput] = useState<FinanceCurrency>("CAD");
  const [journalCurrencyFilter, setJournalCurrencyFilter] = useState<"all" | FinanceCurrency>("all");
  const [accountOpeningBalance, setAccountOpeningBalance] = useState("");
  const [accountAllowNegative, setAccountAllowNegative] = useState(false);
  const [accountNotes, setAccountNotes] = useState("");
  const [adjustAccountId, setAdjustAccountId] = useState("");
  const [adjustNewBalance, setAdjustNewBalance] = useState("");
  const [adjustDate, setAdjustDate] = useState(todayValue());
  const [adjustReason, setAdjustReason] = useState("");

  const [transferFromId, setTransferFromId] = useState("");
  const [transferToId, setTransferToId] = useState("");
  const [transferAmount, setTransferAmount] = useState("");
  const [transferDate, setTransferDate] = useState(todayValue());
  const [transferNotes, setTransferNotes] = useState("");

  const [customCategoryName, setCustomCategoryName] = useState("");
  const [customCategoryGroup, setCustomCategoryGroup] = useState<ReportGroup>("other_expense");

  const [payableCategoryId, setPayableCategoryId] = useState("");
  const [payableTrainerId, setPayableTrainerId] = useState("");
  const [payableCounterparty, setPayableCounterparty] = useState("");
  const [payableTitle, setPayableTitle] = useState("");
  const [payableAmount, setPayableAmount] = useState("");
  const [payableMonth, setPayableMonth] = useState(currentMonthKey());
  const [payableDueDate, setPayableDueDate] = useState("");
  const [payableNotes, setPayableNotes] = useState("");
  const [paymentAmounts, setPaymentAmounts] = useState<Record<string, string>>({});
  const [paymentAccounts, setPaymentAccounts] = useState<Record<string, string>>({});
  const [paymentDates, setPaymentDates] = useState<Record<string, string>>({});
  const [editingPayable, setEditingPayable] = useState<PayableEditState | null>(null);

  const isAdmin = role === "admin";

  const fetchData = useCallback(async () => {
    setLoading(true);
    setMessage("");

    const [
      accountResult,
      categoryResult,
      transactionResult,
      payableResult,
      transferResult,
      staffResult,
      debtResult,
      clientNameResult,
    ] = await Promise.all([
      supabase
        .from("finance_accounts")
        .select("id, name, account_type, currency, opening_balance, allow_negative, is_active, notes, created_at")
        .order("is_active", { ascending: false })
        .order("name"),
      supabase
        .from("finance_categories")
        .select("id, name, category_kind, system_key, parent_id, report_group, is_system, is_active, sort_order")
        .order("sort_order")
        .order("name"),
      allRows(supabase
        .from("business_transactions")
        .select("id, transaction_type, source, title, amount, notes, transaction_date, accounting_month, report_group, counterparty, document_no, payable_id, account_id, category_id, transfer_id, trainer_id, client_id, created_at")
        .order("transaction_date", { ascending: false })
        .order("created_at", { ascending: false }).order("id")),
      supabase
        .from("business_payables")
        .select("id, accounting_month, payable_type, counterparty, title, total_amount, paid_amount, due_date, expense_group, notes, status, category_id, trainer_id, created_at, updated_at")
        .order("accounting_month", { ascending: false })
        .order("due_date", { ascending: true }),
      supabase
        .from("finance_transfers")
        .select("id, from_account_id, to_account_id, amount, transfer_date, notes, created_at")
        .order("transfer_date", { ascending: false })
        .limit(100),
      supabase
        .from("profiles")
        .select("id, full_name, email, role")
        .in("role", ["trainer", "nutrition_coach", "deactivated"])
        .order("full_name"),
      supabase
        .from("client_purchases")
        .select("id, client_id, plan_name, price, amount_paid, balance_due, debt_deadline, debt_month, status, created_at, clients(id, full_name, client_code, email, status)")
        .gt("balance_due", 0)
        .order("debt_deadline", { ascending: true, nullsFirst: false }),
      supabase.from("clients").select("id, full_name, client_code, email"),
    ]);

    const firstError = [
      accountResult.error,
      categoryResult.error,
      transactionResult.error,
      payableResult.error,
      transferResult.error,
      staffResult.error,
      debtResult.error,
    ].find(Boolean);

    if (firstError) {
      setMessage(
        `${firstError.message}. Hãy chạy migration 20260806_finance_accounts_categories_payroll.sql trước.`,
      );
      setLoading(false);
      return;
    }

    const nextAccounts = (accountResult.data || []) as FinanceAccount[];
    const nextCategories = (categoryResult.data || []) as FinanceCategory[];
    const nextPayables = (payableResult.data || []) as BusinessPayable[];

    setAccounts(nextAccounts);
    setCategories(nextCategories);
    setTransactions((transactionResult.data || []) as BusinessTransaction[]);
    setPayables(nextPayables);
    setTransfers((transferResult.data || []) as FinanceTransfer[]);
    setStaff((staffResult.data || []) as StaffProfile[]);
    setClientDebts((debtResult.data || []) as ClientDebt[]);
    setClientNames(
      new Map(
        ((clientNameResult.data || []) as { id: string; full_name: string | null; client_code: string | null; email: string | null }[]).map((c) => [c.id, c]),
      ),
    );

    const firstActiveAccount = nextAccounts.find((row) => row.is_active)?.id || "";
    const firstCadAccount = nextAccounts.find((row) => row.is_active && normalizeCurrency(row.currency) === "CAD")?.id || "";
    const firstIncomeCategory = nextCategories.find(
      (row) => row.is_active && row.category_kind === "income",
    )?.id || "";
    const firstExpenseCategory = nextCategories.find(
      (row) => row.is_active && row.category_kind === "expense",
    )?.id || "";

    setTransactionAccountId((current) => current || firstActiveAccount);
    setTransactionCategoryId((current) => current || firstIncomeCategory);
    setAdjustAccountId((current) => current || firstActiveAccount);
    setTransferFromId((current) => current || firstActiveAccount);
    setPaymentAccounts((current) => {
      const next = { ...current };
      for (const payable of nextPayables) {
        if (!next[payable.id]) next[payable.id] = firstCadAccount;
      }
      return next;
    });
    setPaymentDates((current) => {
      const next = { ...current };
      for (const payable of nextPayables) {
        if (!next[payable.id]) next[payable.id] = todayValue();
      }
      return next;
    });
    setPayableCategoryId((current) => current || firstExpenseCategory);
    setLoading(false);
  }, []);

  useEffect(()=>{const refresh=()=>{void fetchData();};window.addEventListener("fxa:finance-updated",refresh);return()=>window.removeEventListener("fxa:finance-updated",refresh);},[fetchData]);

  useEffect(() => {
    async function protect() {
      const { user, role: currentRole } = await getCurrentUserRole();
      if (!user) {
        router.push("/login");
        return;
      }
      if (currentRole === "admin" || currentRole === "manager") {
        setRole(currentRole);
        setCheckingRole(false);
        await fetchData();
        // The dashboard opens the debt list, on one debt when asked.
        const params = new URLSearchParams(window.location.search);
        if (params.get("tab") === "payables") {
          const debt = params.get("debt") || "";
          setActiveTab("payables");
          setOpenDebtId(debt);
          window.setTimeout(() => document.getElementById(debt ? `debt-${debt}` : "client-debts")?.scrollIntoView({ block: debt ? "center" : "start" }), 150);
        }
        return;
      }
      if (currentRole === "trainer" || currentRole === "nutrition_coach") {
        router.push("/trainer/scan");
        return;
      }
      router.push("/client");
    }
    void protect();
  }, [fetchData, router]);

  const accountMap = useMemo(
    () => new Map(accounts.map((row) => [row.id, row])),
    [accounts],
  );
  const categoryMap = useMemo(
    () => new Map(categories.map((row) => [row.id, row])),
    [categories],
  );
  const accountCurrency = useCallback(
    (accountId: string | null | undefined): FinanceCurrency =>
      normalizeCurrency(accountMap.get(accountId || "")?.currency),
    [accountMap],
  );
  // Transactions without an account (legacy rows) are treated as CAD.
  const transactionCurrency = useCallback(
    (row: Pick<BusinessTransaction, "account_id">): FinanceCurrency => accountCurrency(row.account_id),
    [accountCurrency],
  );
  const staffMap = useMemo(
    () => new Map(staff.map((row) => [row.id, row])),
    [staff],
  );

  const activeAccounts = useMemo(
    () => accounts.filter((row) => row.is_active),
    [accounts],
  );
  const activeIncomeCategories = useMemo(
    () => categories.filter((row) => row.is_active && row.category_kind === "income"),
    [categories],
  );
  const activeExpenseCategories = useMemo(
    () => categories.filter((row) => row.is_active && row.category_kind === "expense"),
    [categories],
  );

  useEffect(() => {
    const list = transactionType === "income" ? activeIncomeCategories : activeExpenseCategories;
    if (!list.some((row) => row.id === transactionCategoryId)) {
      setTransactionCategoryId(list[0]?.id || "");
    }
  }, [activeExpenseCategories, activeIncomeCategories, transactionCategoryId, transactionType]);

  useEffect(() => {
    const category = categoryMap.get(payableCategoryId);
    if (category?.system_key === "salary") {
      const trainer = staffMap.get(payableTrainerId);
      if (trainer) {
        setPayableCounterparty(staffName(trainer));
        if (!payableTitle.trim()) {
          setPayableTitle(`Lương PT - ${staffName(trainer)} - ${payableMonth}`);
        }
      }
    }
  }, [categoryMap, payableCategoryId, payableMonth, payableTitle, payableTrainerId, staffMap]);

  const accountBalances = useMemo<Map<string, number>>(() => {
    const balances = new Map<string, number>();
    for (const account of accounts) {
      balances.set(account.id, numberValue(account.opening_balance));
    }
    for (const transaction of transactions) {
      if (!transaction.account_id) continue;
      const current = balances.get(transaction.account_id) || 0;
      const amount = numberValue(transaction.amount);
      if (transaction.transaction_type === "income") {
        balances.set(transaction.account_id, current + Math.abs(amount));
      } else if (transaction.transaction_type === "expense") {
        balances.set(transaction.account_id, current - Math.abs(amount));
      } else {
        balances.set(transaction.account_id, current + amount);
      }
    }
    return balances;
  }, [accounts, transactions]);

  const monthTransactions = useMemo(
    () =>
      transactions.filter(
        (row) => normalizeMonth(row.accounting_month || row.transaction_date) === selectedMonth,
      ),
    [selectedMonth, transactions],
  );

  const monthPayables = useMemo(
    () => payables.filter((row) => normalizeMonth(row.accounting_month) === selectedMonth),
    [payables, selectedMonth],
  );

  const monthClientDebts = useMemo(
    () => clientDebts.filter((row) => normalizeMonth(row.debt_month || row.created_at) === selectedMonth),
    [clientDebts, selectedMonth],
  );

  const summary = useMemo(() => {
    const cashRows = transactions.filter(
      (row) => normalizeMonth(row.transaction_date) === selectedMonth,
    );
    const income = new Map<FinanceCurrency, number>();
    const expense = new Map<FinanceCurrency, number>();
    const adjustment = new Map<FinanceCurrency, number>();
    const netCash = new Map<FinanceCurrency, number>();
    for (const row of cashRows) {
      const currency = transactionCurrency(row);
      const amount = numberValue(row.amount);
      if (row.transaction_type === "income") {
        addToCurrencyTotals(income, currency, Math.abs(amount));
        addToCurrencyTotals(netCash, currency, Math.abs(amount));
      } else if (row.transaction_type === "expense") {
        addToCurrencyTotals(expense, currency, Math.abs(amount));
        addToCurrencyTotals(netCash, currency, -Math.abs(amount));
      } else {
        addToCurrencyTotals(adjustment, currency, amount);
        addToCurrencyTotals(netCash, currency, amount);
      }
    }
    const totalAccountBalance = new Map<FinanceCurrency, number>();
    for (const account of accounts) {
      addToCurrencyTotals(totalAccountBalance, account.currency, accountBalances.get(account.id) || 0);
    }
    const receivable = clientDebts.reduce(
      (sum, row) => sum + numberValue(row.balance_due),
      0,
    );
    const payable = payables
      .filter((row) => row.status !== "cancelled")
      .reduce(
        (sum, row) =>
          sum + Math.max(numberValue(row.total_amount) - numberValue(row.paid_amount), 0),
        0,
      );

    return {
      income,
      expense,
      adjustment,
      netCash,
      totalAccountBalance,
      // Client purchases and payables are recorded in CAD.
      receivable,
      payable,
    };
  }, [accountBalances, accounts, clientDebts, payables, selectedMonth, transactionCurrency, transactions]);

  const categoryTotals = useMemo<Map<string, Map<FinanceCurrency, number>>>(() => {
    const totals = new Map<string, Map<FinanceCurrency, number>>();
    const add = (key: string, currency: FinanceCurrency, value: number) => {
      const current = totals.get(key) || new Map<FinanceCurrency, number>();
      addToCurrencyTotals(current, currency, value);
      totals.set(key, current);
    };
    for (const transaction of monthTransactions) {
      if (transaction.payable_id && transaction.report_group === "cash_only") continue;
      add(transaction.category_id || "unclassified", transactionCurrency(transaction), Math.abs(numberValue(transaction.amount)));
    }
    for (const payable of monthPayables) {
      if (payable.status === "cancelled") continue;
      add(payable.category_id || "unclassified_payable", "CAD", numberValue(payable.total_amount));
    }
    return totals;
  }, [monthPayables, monthTransactions, transactionCurrency]);

  // One profit & loss per currency; amounts are never converted or mixed.
  const profitLossByCurrency = useMemo(() => {
    const groupsByCurrency = new Map<FinanceCurrency, Map<ReportGroup, number>>();
    const add = (currency: FinanceCurrency, group: ReportGroup, value: number) => {
      const groups = groupsByCurrency.get(currency) || new Map<ReportGroup, number>();
      groups.set(group, (groups.get(group) || 0) + value);
      groupsByCurrency.set(currency, groups);
    };
    groupsByCurrency.set("CAD", new Map());

    for (const transaction of monthTransactions) {
      if (transaction.payable_id && transaction.report_group === "cash_only") continue;
      const group = transaction.report_group || categoryMap.get(transaction.category_id || "")?.report_group;
      if (!group || group === "cash_only") continue;
      add(transactionCurrency(transaction), group, Math.abs(numberValue(transaction.amount)));
    }

    for (const payable of monthPayables) {
      if (payable.status === "cancelled" || payable.expense_group === "cash_only") continue;
      add("CAD", payable.expense_group, numberValue(payable.total_amount));
    }

    return FINANCE_CURRENCIES.filter((currency) => groupsByCurrency.has(currency)).map((currency) => {
      const groups = groupsByCurrency.get(currency) || new Map<ReportGroup, number>();
      const revenue = (groups.get("sales_revenue") || 0) + (groups.get("financial_income") || 0) + (groups.get("other_income") || 0);
      const expenses =
        (groups.get("revenue_deduction") || 0) +
        (groups.get("cost_of_sales") || 0) +
        (groups.get("financial_expense") || 0) +
        (groups.get("selling_expense") || 0) +
        (groups.get("admin_expense") || 0) +
        (groups.get("other_expense") || 0) +
        (groups.get("income_tax_current") || 0) +
        (groups.get("income_tax_deferred") || 0);
      return { currency, groups, revenue, expenses, net: revenue - expenses };
    });
  }, [categoryMap, monthPayables, monthTransactions, transactionCurrency]);

  const accountsByCurrency = useMemo(
    () =>
      FINANCE_CURRENCIES.map((currency) => {
        const rows = accounts.filter((account) => normalizeCurrency(account.currency) === currency);
        const total = rows.reduce((sum, account) => sum + (accountBalances.get(account.id) || 0), 0);
        return { currency, rows, total };
      }).filter((group) => group.rows.length > 0),
    [accountBalances, accounts],
  );

  const cadAccounts = useMemo(
    () => activeAccounts.filter((account) => normalizeCurrency(account.currency) === "CAD"),
    [activeAccounts],
  );

  const filteredMonthTransactions = useMemo(
    () =>
      journalCurrencyFilter === "all"
        ? monthTransactions
        : monthTransactions.filter((row) => transactionCurrency(row) === journalCurrencyFilter),
    [journalCurrencyFilter, monthTransactions, transactionCurrency],
  );

  const selectedAccountCurrency = accountCurrency(transactionAccountId);

  const selectedTransactionCategory = categoryMap.get(transactionCategoryId);
  const selectedPayableCategory = categoryMap.get(payableCategoryId);
  const selectedTransactionDebt =
    transactionType === "income" && transactionDebtId
      ? clientDebts.find((row) => row.id === transactionDebtId) || null
      : null;

  function debtLabel(row: ClientDebt) {
    const client = getClient(row.clients);
    return `${withEmail(client?.full_name || client?.client_code || "Khách hàng", client?.email)} · ${row.plan_name || "Công nợ"} · còn nợ ${money(row.balance_due)}`;
  }

  function selectTransactionDebt(debtId: string) {
    setTransactionDebtId(debtId);
    const debt = clientDebts.find((row) => row.id === debtId);
    if (debt) {
      setTransactionAmount(String(numberValue(debt.balance_due)));
      // Client debts are in CAD, so the payment must land in a CAD account.
      if (accountCurrency(transactionAccountId) !== "CAD") {
        setTransactionAccountId(cadAccounts[0]?.id || "");
      }
    }
  }

  function startDebtPayment(debtId: string) {
    setTransactionType("income");
    setActiveTab("journal");
    selectTransactionDebt(debtId);
  }

  async function addClientDebtPayment(debt: ClientDebt) {
    const amount = Number(transactionAmount);
    const remaining = numberValue(debt.balance_due);
    if (!transactionAccountId) {
      setMessage("Hãy chọn nguồn nhận tiền.");
      return;
    }
    if (accountCurrency(transactionAccountId) !== "CAD") {
      setMessage("Công nợ khách hàng tính bằng CAD, hãy chọn tài khoản CAD để nhận tiền.");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount > remaining) {
      setMessage(`Số tiền thu phải lớn hơn 0 và không vượt quá số còn nợ (${money(remaining)}).`);
      return;
    }

    setSaving(true);
    const { error } = await supabase.rpc("record_client_debt_payment_v2", {
      p_purchase_id: debt.id,
      p_amount: Math.round(amount * 100) / 100,
      p_payment_date: transactionDate,
      p_account_id: transactionAccountId,
      p_notes: transactionNotes.trim() || null,
    });
    setSaving(false);

    if (error) {
      setMessage(error.message);
      return;
    }

    setTransactionDebtId("");
    setTransactionAmount("");
    setTransactionNotes("");
    setMessage("Đã ghi thu nợ khách hàng, cập nhật công nợ và số dư nguồn tiền.");
    await fetchData();
  }

  async function addTransaction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isAdmin) return;

    if (selectedTransactionDebt) {
      await addClientDebtPayment(selectedTransactionDebt);
      return;
    }

    const amount = Number(transactionAmount);
    if (!transactionAccountId || !transactionCategoryId) {
      setMessage("Hãy chọn nguồn tiền và danh mục.");
      return;
    }
    if (!transactionTitle.trim() || !Number.isFinite(amount) || amount <= 0) {
      setMessage("Nội dung và số tiền hợp lệ là bắt buộc.");
      return;
    }
    if (!isValidCurrencyAmount(amount, selectedAccountCurrency)) {
      setMessage(selectedAccountCurrency === "VND" ? "Số tiền VND phải là số nguyên." : "Số tiền chỉ được có tối đa 2 số lẻ.");
      return;
    }
    if (selectedTransactionCategory?.system_key === "salary" && !transactionTrainerId) {
      setMessage("Chi phí lương phải chọn chính xác PT / nhân sự.");
      return;
    }

    setSaving(true);
    const { error } = await supabase.rpc("create_finance_transaction", {
      p_transaction_type: transactionType,
      p_account_id: transactionAccountId,
      p_category_id: transactionCategoryId,
      p_source: categorySource(selectedTransactionCategory),
      p_title: transactionTitle.trim(),
      p_amount: amount,
      p_transaction_date: transactionDate,
      p_accounting_month: monthStart(transactionMonth),
      p_counterparty: transactionCounterparty.trim() || null,
      p_document_no: transactionDocument.trim() || null,
      p_notes: transactionNotes.trim() || null,
      p_trainer_id: transactionTrainerId || null,
    });
    setSaving(false);

    if (error) {
      setMessage(error.message);
      return;
    }

    setTransactionTitle("");
    setTransactionAmount("");
    setTransactionCounterparty("");
    setTransactionDocument("");
    setTransactionNotes("");
    setTransactionTrainerId("");
    setMessage("Đã ghi giao dịch và cập nhật số dư nguồn tiền.");
    await fetchData();
  }

  async function addAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isAdmin) return;

    const openingBalance = Number(accountOpeningBalance || 0);
    if (!accountName.trim() || !Number.isFinite(openingBalance)) {
      setMessage("Tên nguồn tiền và số dư đầu kỳ phải hợp lệ.");
      return;
    }
    if (!isValidCurrencyAmount(openingBalance, accountCurrencyInput)) {
      setMessage(accountCurrencyInput === "VND" ? "Số dư VND phải là số nguyên." : "Số dư chỉ được có tối đa 2 số lẻ.");
      return;
    }

    setSaving(true);
    const { data: userData } = await supabase.auth.getUser();
    const { error } = await supabase.from("finance_accounts").insert({
      name: accountName.trim(),
      account_type: accountType,
      currency: accountCurrencyInput,
      opening_balance: openingBalance,
      allow_negative: accountAllowNegative,
      is_active: true,
      notes: accountNotes.trim() || null,
      created_by: userData.user?.id || null,
    });
    setSaving(false);

    if (error) {
      setMessage(error.message);
      return;
    }

    setAccountName("");
    setAccountOpeningBalance("");
    setAccountAllowNegative(false);
    setAccountNotes("");
    setAccountCurrencyInput("CAD");
    setMessage(`Đã thêm nguồn tiền mới (${accountCurrencyInput}).`);
    await fetchData();
  }

  async function adjustBalance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isAdmin) return;

    const newBalance = Number(adjustNewBalance);
    if (!adjustAccountId || !Number.isFinite(newBalance) || !adjustReason.trim()) {
      setMessage("Chọn tài khoản, nhập số dư mới và lý do điều chỉnh.");
      return;
    }
    if (!isValidCurrencyAmount(newBalance, accountCurrency(adjustAccountId))) {
      setMessage("Số dư VND phải là số nguyên; CAD/USD tối đa 2 số lẻ.");
      return;
    }

    setSaving(true);
    const { error } = await supabase.rpc("adjust_finance_account_balance", {
      p_account_id: adjustAccountId,
      p_new_balance: newBalance,
      p_adjustment_date: adjustDate,
      p_reason: adjustReason.trim(),
    });
    setSaving(false);

    if (error) {
      setMessage(error.message);
      return;
    }

    setAdjustNewBalance("");
    setAdjustReason("");
    setMessage("Đã tạo bút toán điều chỉnh số dư; lịch sử không bị xóa.");
    await fetchData();
  }

  async function createTransfer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isAdmin) return;

    const amount = Number(transferAmount);
    if (!transferFromId || !transferToId || transferFromId === transferToId) {
      setMessage("Nguồn chuyển và tài khoản nhận phải khác nhau.");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setMessage("Số tiền chuyển phải lớn hơn 0.");
      return;
    }
    if (accountCurrency(transferFromId) !== accountCurrency(transferToId)) {
      setMessage("Chỉ chuyển được giữa hai tài khoản cùng tiền tệ. Hệ thống không quy đổi tỷ giá.");
      return;
    }
    if (!isValidCurrencyAmount(amount, accountCurrency(transferFromId))) {
      setMessage("Số tiền VND phải là số nguyên; CAD/USD tối đa 2 số lẻ.");
      return;
    }

    setSaving(true);
    const { error } = await supabase.rpc("create_finance_transfer", {
      p_from_account_id: transferFromId,
      p_to_account_id: transferToId,
      p_amount: amount,
      p_transfer_date: transferDate,
      p_notes: transferNotes.trim() || null,
    });
    setSaving(false);

    if (error) {
      setMessage(error.message);
      return;
    }

    setTransferAmount("");
    setTransferNotes("");
    setMessage("Đã chuyển tiền và ghi hai bút toán đối ứng.");
    await fetchData();
  }

  async function toggleAccount(account: FinanceAccount) {
    if (!isAdmin) return;
    const { error } = await supabase
      .from("finance_accounts")
      .update({ is_active: !account.is_active })
      .eq("id", account.id);
    if (error) {
      setMessage(error.message);
      return;
    }
    setMessage(account.is_active ? "Đã ngừng sử dụng nguồn tiền." : "Đã kích hoạt nguồn tiền.");
    await fetchData();
  }

  async function addCustomCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isAdmin) return;
    if (!customCategoryName.trim()) {
      setMessage("Hãy nhập tên danh mục custom.");
      return;
    }

    const { data: userData } = await supabase.auth.getUser();
    const { error } = await supabase.from("finance_categories").insert({
      name: customCategoryName.trim(),
      category_kind: "expense",
      report_group: customCategoryGroup,
      is_system: false,
      is_active: true,
      sort_order: 500,
      created_by: userData.user?.id || null,
    });

    if (error) {
      setMessage(error.message);
      return;
    }

    setCustomCategoryName("");
    setMessage("Đã thêm danh mục chi phí custom.");
    await fetchData();
  }

  async function renameCustomCategory(category: FinanceCategory) {
    if (!isAdmin || category.is_system) return;
    const name = window.prompt("Tên mới cho danh mục", category.name)?.trim();
    if (!name || name === category.name) return;
    const { error } = await supabase
      .from("finance_categories")
      .update({ name })
      .eq("id", category.id);
    if (error) {
      setMessage(error.message);
      return;
    }
    setMessage("Đã đổi tên danh mục custom.");
    await fetchData();
  }

  async function toggleCustomCategory(category: FinanceCategory) {
    if (!isAdmin || category.is_system) return;
    const { error } = await supabase
      .from("finance_categories")
      .update({ is_active: !category.is_active })
      .eq("id", category.id);
    if (error) {
      setMessage(error.message);
      return;
    }
    await fetchData();
  }

  async function addPayable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isAdmin) return;

    const amount = Number(payableAmount);
    const category = categoryMap.get(payableCategoryId);
    const isSalary = category?.system_key === "salary";
    const trainer = staffMap.get(payableTrainerId);

    if (!category || !payableTitle.trim() || !Number.isFinite(amount) || amount <= 0) {
      setMessage("Danh mục, tiêu đề và số tiền công nợ là bắt buộc.");
      return;
    }
    if (isSalary && !trainer) {
      setMessage("Công nợ lương phải chọn chính xác PT / nhân sự.");
      return;
    }
    if (!isSalary && !payableCounterparty.trim()) {
      setMessage("Hãy nhập đối tượng phải trả.");
      return;
    }

    setSaving(true);
    const { data: userData } = await supabase.auth.getUser();
    const { error } = await supabase.from("business_payables").insert({
      accounting_month: monthStart(payableMonth),
      payable_type: payableTypeFromCategory(category),
      counterparty: isSalary ? staffName(trainer) : payableCounterparty.trim(),
      title: payableTitle.trim(),
      total_amount: amount,
      paid_amount: 0,
      due_date: payableDueDate || null,
      expense_group: category.report_group,
      notes: payableNotes.trim() || null,
      status: "unpaid",
      category_id: category.id,
      trainer_id: isSalary ? trainer?.id : null,
      created_by: userData.user?.id || null,
    });
    setSaving(false);

    if (error) {
      setMessage(error.message);
      return;
    }

    setPayableCounterparty("");
    setPayableTitle("");
    setPayableAmount("");
    setPayableDueDate("");
    setPayableNotes("");
    setPayableTrainerId("");
    setMessage("Đã ghi nhận công nợ phải trả.");
    await fetchData();
  }

  function openPayableEditor(payable: BusinessPayable) {
    if (!isAdmin) return;

    setEditingPayable({
      id: payable.id,
      categoryId: payable.category_id || "",
      trainerId: payable.trainer_id || "",
      counterparty: payable.counterparty,
      title: payable.title,
      totalAmount: String(payable.total_amount),
      accountingMonth: normalizeMonth(payable.accounting_month),
      dueDate: payable.due_date?.slice(0, 10) || "",
      notes: payable.notes || "",
      editReason: "",
      paidAmount: numberValue(payable.paid_amount),
    });
  }

  async function savePayableEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isAdmin || !editingPayable) return;

    const category = categoryMap.get(editingPayable.categoryId);
    const amount = Number(editingPayable.totalAmount);
    const isSalary = category?.system_key === "salary";
    const trainer = staffMap.get(editingPayable.trainerId);

    if (!category || category.category_kind !== "expense") {
      setMessage("Hãy chọn một danh mục chi phí hợp lệ.");
      return;
    }
    if (!editingPayable.title.trim()) {
      setMessage("Tiêu đề công nợ là bắt buộc.");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setMessage("Tổng công nợ phải lớn hơn 0.");
      return;
    }
    if (amount < editingPayable.paidAmount) {
      setMessage(
        `Tổng công nợ không được thấp hơn số đã trả ${money(editingPayable.paidAmount)}.`,
      );
      return;
    }
    if (isSalary && !trainer) {
      setMessage("Công nợ lương phải chọn chính xác PT / nhân sự.");
      return;
    }
    if (!isSalary && !editingPayable.counterparty.trim()) {
      setMessage("Hãy nhập đối tượng phải trả.");
      return;
    }
    if (!editingPayable.editReason.trim()) {
      setMessage("Hãy nhập lý do chỉnh sửa để lưu lịch sử kế toán.");
      return;
    }

    setSaving(true);
    const { error } = await supabase.rpc("update_business_payable_v2", {
      p_payable_id: editingPayable.id,
      p_category_id: editingPayable.categoryId,
      p_trainer_id: isSalary ? editingPayable.trainerId : null,
      p_counterparty: isSalary
        ? staffName(trainer)
        : editingPayable.counterparty.trim(),
      p_title: editingPayable.title.trim(),
      p_total_amount: amount,
      p_accounting_month: monthStart(editingPayable.accountingMonth),
      p_due_date: editingPayable.dueDate || null,
      p_notes: editingPayable.notes.trim() || null,
      p_edit_reason: editingPayable.editReason.trim(),
    });
    setSaving(false);

    if (error) {
      setMessage(error.message);
      return;
    }

    setEditingPayable(null);
    setMessage("Đã chỉnh sửa công nợ và lưu lịch sử thay đổi.");
    await fetchData();
  }

  async function payPayable(payable: BusinessPayable) {
    if (!isAdmin) return;
    const amount = Number(paymentAmounts[payable.id] || 0);
    const accountId = paymentAccounts[payable.id];
    const date = paymentDates[payable.id] || todayValue();
    const remaining = Math.max(
      numberValue(payable.total_amount) - numberValue(payable.paid_amount),
      0,
    );

    if (!accountId || !Number.isFinite(amount) || amount <= 0 || amount > remaining) {
      setMessage("Chọn nguồn thanh toán và nhập số tiền không vượt quá số còn phải trả.");
      return;
    }
    if (accountCurrency(accountId) !== "CAD") {
      setMessage("Công nợ phải trả tính bằng CAD, hãy chọn tài khoản CAD để thanh toán.");
      return;
    }
    if (payable.payable_type === "salary" && !payable.trainer_id) {
      setMessage("Khoản lương này chưa gắn PT. Hãy sửa dữ liệu trước khi thanh toán.");
      return;
    }

    const confirmed = window.confirm(
      `Thanh toán ${money(amount)} cho ${payable.counterparty} từ ${accountMap.get(accountId)?.name || "tài khoản"}?`,
    );
    if (!confirmed) return;

    setSaving(true);
    const { error } = await supabase.rpc("pay_business_payable_v2", {
      p_payable_id: payable.id,
      p_amount: amount,
      p_payment_date: date,
      p_account_id: accountId,
      p_notes: null,
    });
    setSaving(false);

    if (error) {
      setMessage(error.message);
      return;
    }

    setPaymentAmounts((current) => ({ ...current, [payable.id]: "" }));
    setMessage("Đã thanh toán công nợ và trừ đúng nguồn tiền.");
    await fetchData();
  }
  async function deletePayable(payable: BusinessPayable) {
  if (!isAdmin || saving) return;

  const paidAmount = numberValue(payable.paid_amount);

  if (paidAmount > 0) {
    setMessage(
      "Không thể xóa công nợ đã thanh toán một phần hoặc toàn bộ. Hãy giữ lại để bảo toàn lịch sử kế toán.",
    );
    return;
  }

  const confirmed = window.confirm(
    `Xóa công nợ “${payable.title}” của ${payable.counterparty}?\n\nHành động này không thể hoàn tác.`,
  );

  if (!confirmed) return;

  setSaving(true);
  setMessage("");

  // Kiểm tra lần cuối để tránh xóa khoản đã có giao dịch thanh toán.
  const {
    count: linkedTransactionCount,
    error: linkedTransactionError,
  } = await supabase
    .from("business_transactions")
    .select("id", {
      count: "exact",
      head: true,
    })
    .eq("payable_id", payable.id);

  if (linkedTransactionError) {
    setSaving(false);
    setMessage(linkedTransactionError.message);
    return;
  }

  if ((linkedTransactionCount || 0) > 0) {
    setSaving(false);
    setMessage(
      "Không thể xóa vì công nợ này đã liên kết với giao dịch thanh toán.",
    );
    return;
  }

  const { error } = await supabase
    .from("business_payables")
    .delete()
    .eq("id", payable.id)
    .eq("paid_amount", 0);

  setSaving(false);

  if (error) {
    setMessage(error.message);
    return;
  }

  if (editingPayable?.id === payable.id) {
    setEditingPayable(null);
  }

  setMessage(`Đã xóa công nợ “${payable.title}”.`);
  await fetchData();
}
  async function changeTransactionAccount(transaction: BusinessTransaction, nextAccountId: string) {
    if (!isAdmin || !nextAccountId || nextAccountId === transaction.account_id) return;
    if (transaction.transfer_id || !["income", "expense"].includes(transaction.transaction_type)) {
      setMessage("Không thể đổi nguồn tiền của giao dịch chuyển khoản hoặc điều chỉnh.");
      return;
    }
    const next = accountMap.get(nextAccountId);
    if (!next || !next.is_active || normalizeCurrency(next.currency) !== accountCurrency(transaction.account_id)) {
      setMessage("Chỉ được chọn tài khoản đang hoạt động cùng loại tiền tệ.");
      return;
    }
    const from = accountMap.get(transaction.account_id || "")?.name || "Chưa phân bổ";
    if (!window.confirm(`Chuyển nguồn tiền của “${transaction.title}” từ ${from} sang ${next.name}?\n\nSố dư các tài khoản sẽ được tính lại.`)) return;
    setSaving(true);
    const { error } = await supabase
      .from("business_transactions")
      .update({ account_id: nextAccountId })
      .eq("id", transaction.id);
    setSaving(false);
    if (error) {
      setMessage(error.message);
      return;
    }
    setMessage(`Đã đổi nguồn tiền sang ${next.name}.`);
    await fetchData();
  }

  async function deleteTransaction(transaction: BusinessTransaction) {
    if (!isAdmin) return;
    if (transaction.payable_id || transaction.transfer_id) {
      setMessage("Không thể xóa trực tiếp giao dịch công nợ hoặc chuyển khoản.");
      return;
    }
    if (!window.confirm(`Xóa giao dịch “${transaction.title}”?`)) return;
    const { error } = await supabase.from("business_transactions").delete().eq("id", transaction.id);
    if (error) {
      setMessage(error.message);
      return;
    }
    setMessage("Đã xóa giao dịch. Số dư được tính lại từ sổ nhật ký.");
    await fetchData();
  }

  if (checkingRole) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-black text-yellow-400">
        Đang kiểm tra quyền kế toán...
      </main>
    );
  }

  const upcomingPayables = payables
    .filter(
      (row) =>
        row.status !== "cancelled" &&
        numberValue(row.total_amount) - numberValue(row.paid_amount) > 0,
    )
    .sort((a, b) => (a.due_date || "9999-12-31").localeCompare(b.due_date || "9999-12-31"))
    .slice(0, 5);
  const topClientDebts = clientDebts.slice(0, 5);
  const recentTransactions = monthTransactions.slice(0, 8);
  const transferToOptions = activeAccounts.filter(
    (account) =>
      account.id !== transferFromId &&
      (!transferFromId || normalizeCurrency(account.currency) === accountCurrency(transferFromId)),
  );
  const transactionAccountOptions = selectedTransactionDebt ? cadAccounts : activeAccounts;

  function amountTone(row: BusinessTransaction) {
    return row.transaction_type === "income" ||
      (row.transaction_type === "cash_adjustment" && numberValue(row.amount) > 0)
      ? "text-emerald-300"
      : "text-rose-300";
  }

  function signedAmount(row: BusinessTransaction) {
    const sign = row.transaction_type === "expense" ? "−" : row.transaction_type === "income" ? "+" : "";
    return `${sign}${money(Math.abs(numberValue(row.amount)) * (row.transaction_type === "cash_adjustment" && numberValue(row.amount) < 0 ? -1 : 1), transactionCurrency(row))}`;
  }

  function openNewTransaction(type: "income" | "expense") {
    setTransactionType(type);
    setTransactionDebtId("");
    setActiveTab("journal");
  }

  const navButton = (tab: (typeof TABS)[number]) => (
    <button
      key={tab.key}
      type="button"
      onClick={() => setActiveTab(tab.key)}
      aria-current={activeTab === tab.key ? "page" : undefined}
      className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm transition ${
        activeTab === tab.key
          ? "bg-yellow-400 font-semibold text-black"
          : "text-zinc-300 hover:bg-white/[0.06] hover:text-white"
      }`}
    >
      <span>{tab.title}</span>
      {tab.key === "payables" && clientDebts.length > 0 ? (
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${activeTab === tab.key ? "bg-black/15 text-black" : "bg-rose-400/15 text-rose-300"}`}>
          {clientDebts.length}
        </span>
      ) : null}
    </button>
  );

  return (
    <main className="min-h-screen bg-[#070707] text-white">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-4 p-3 md:p-6 lg:flex-row lg:items-start">
        <aside className="shrink-0 rounded-3xl border border-white/10 bg-white/[0.03] p-3 lg:sticky lg:top-6 lg:w-60">
          <p className="px-3 pb-3 pt-1 text-[11px] font-semibold uppercase tracking-[0.28em] text-yellow-400">
            FxA · Tài chính
          </p>
          <nav aria-label="Doanh thu" className="grid gap-1 sm:grid-cols-2 lg:grid-cols-1">
            {TABS.filter((tab) => tab.group === "main").map(navButton)}
          </nav>
          <div className="mx-3 my-3 h-px bg-white/10" />
          <p className="px-3 pb-2 text-xs text-zinc-500">Cài đặt</p>
          <nav aria-label="Cài đặt tài chính" className="grid gap-1 sm:grid-cols-2 lg:grid-cols-1">
            {TABS.filter((tab) => tab.group === "settings").map(navButton)}
            <Link href="/admin/revenue/payroll" className="flex min-h-11 items-center rounded-xl px-3 py-2.5 text-sm text-zinc-300 hover:bg-white/[0.06] hover:text-white">
              Báo lương PT
            </Link>
            <Link href="/admin" className="flex min-h-11 items-center rounded-xl px-3 py-2.5 text-sm text-zinc-500 hover:bg-white/[0.06] hover:text-white">
              ← Dashboard
            </Link>
          </nav>
        </aside>

        <div className="min-w-0 flex-1 space-y-4">
          <header className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div>
              <h1 className="text-3xl font-semibold tracking-tight">Doanh thu</h1>
              <p className="mt-1 text-sm text-zinc-400">
                {monthLabel(selectedMonth)} · mỗi tài khoản hiển thị bằng đúng tiền tệ của nó, không quy đổi.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="revenue-month">Tháng</label>
              <input id="revenue-month" type="month" value={selectedMonth} onChange={(event) => setSelectedMonth(event.target.value)} className="h-11 rounded-xl border border-white/15 bg-black px-3 text-sm text-yellow-300" />
              {isAdmin ? (
                <>
                  <button type="button" onClick={() => openNewTransaction("income")} className="h-11 rounded-xl bg-yellow-400 px-4 text-sm font-semibold text-black hover:bg-yellow-300">+ Khoản thu</button>
                  <button type="button" onClick={() => openNewTransaction("expense")} className="h-11 rounded-xl border border-rose-400/60 px-4 text-sm font-semibold text-rose-300 hover:bg-rose-400/10">− Khoản chi</button>
                  <button type="button" onClick={() => setActiveTab("accounts")} className="h-11 rounded-xl border border-white/15 px-4 text-sm text-zinc-200 hover:border-yellow-400 hover:text-yellow-300">Chuyển tiền</button>
                </>
              ) : null}
              <button type="button" onClick={() => void fetchData()} className="h-11 rounded-xl border border-white/15 px-4 text-sm text-zinc-400 hover:border-yellow-400 hover:text-yellow-300">Làm mới</button>
            </div>
          </header>

          {role === "manager" ? (
            <div className="rounded-2xl border border-sky-400/20 bg-sky-400/[0.08] p-3 text-sm text-sky-200">
              Manager đang ở chế độ chỉ xem. Chỉ Admin được thêm, sửa số dư, chuyển tiền và thanh toán công nợ.
            </div>
          ) : null}

          {message ? (
            <div className="rounded-2xl border border-yellow-400/25 bg-yellow-400/[0.08] p-4 text-sm text-yellow-100">
              {message}
            </div>
          ) : null}

          {loading ? (
            <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-16 text-center text-yellow-400">
              Đang tải dữ liệu tài chính...
            </div>
          ) : (
            <>
              {activeTab === "overview" ? (
                <div className="space-y-4">
                  <section aria-label="Số dư tài khoản" className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                    {accountsByCurrency.map((group) => (
                      <div key={group.currency} className="rounded-3xl border border-white/10 bg-white/[0.045] p-5">
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-zinc-400">Tài khoản {group.currency}</p>
                          <CurrencyBadge currency={group.currency} />
                        </div>
                        <p className={`mt-3 text-3xl font-semibold tabular-nums ${group.total < 0 ? "text-rose-300" : "text-white"}`}>{money(group.total, group.currency)}</p>
                        <div className="mt-4 space-y-2 text-sm">
                          {group.rows.map((account) => (
                            <div key={account.id} className="flex items-center justify-between gap-3">
                              <span className={account.is_active ? "text-zinc-200" : "text-zinc-600"}>
                                {account.name}{account.is_active ? "" : " · ngừng"}
                              </span>
                              <span className={`tabular-nums ${(accountBalances.get(account.id) || 0) < 0 ? "text-rose-300" : "text-zinc-200"}`}>
                                {money(accountBalances.get(account.id) || 0, account.currency)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}

                    <div className="rounded-3xl border border-white/10 bg-white/[0.045] p-5">
                      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-zinc-400">Lãi / lỗ {monthLabel(selectedMonth)}</p>
                      <table className="mt-4 w-full text-sm tabular-nums">
                        <thead>
                          <tr className="text-xs text-zinc-500">
                            <th className="pb-2 text-left font-normal"><span className="sr-only">Chỉ tiêu</span></th>
                            {profitLossByCurrency.map((row) => <th key={row.currency} className="pb-2 text-right font-normal">{row.currency}</th>)}
                          </tr>
                        </thead>
                        <tbody>
                          <tr><td className="py-1 text-zinc-400">Doanh thu</td>{profitLossByCurrency.map((row) => <td key={row.currency} className="py-1 text-right font-semibold text-emerald-300">{money(row.revenue, row.currency)}</td>)}</tr>
                          <tr><td className="py-1 text-zinc-400">Chi phí</td>{profitLossByCurrency.map((row) => <td key={row.currency} className="py-1 text-right font-semibold text-rose-300">{money(row.expenses, row.currency)}</td>)}</tr>
                          <tr className="border-t border-white/10"><td className="pt-2 font-semibold">Lãi</td>{profitLossByCurrency.map((row) => <td key={row.currency} className={`pt-2 text-right text-base font-semibold ${row.net >= 0 ? "text-yellow-300" : "text-rose-300"}`}>{money(row.net, row.currency)}</td>)}</tr>
                        </tbody>
                      </table>
                      <p className="mt-3 text-xs leading-5 text-zinc-500">Công nợ phải trả được tính vào cột CAD.</p>
                    </div>
                  </section>

                  <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <Kpi label="Thực thu trong tháng" value={formatCurrencyTotals(summary.income)} detail="Tiền thực tế vào các tài khoản" tone="green" />
                    <Kpi label="Thực chi trong tháng" value={formatCurrencyTotals(summary.expense)} detail="Tiền thực tế ra khỏi các tài khoản" tone="red" />
                    <Kpi label="Dòng tiền ròng" value={formatCurrencyTotals(summary.netCash)} detail={`Gồm điều chỉnh ${formatCurrencyTotals(summary.adjustment)}`} tone="yellow" />
                    <Kpi label="Công nợ ròng (CAD)" value={money(summary.receivable - summary.payable)} detail={`Phải thu ${money(summary.receivable)} · Phải trả ${money(summary.payable)}`} tone="neutral" />
                  </section>

                  <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
                    <section aria-label="Giao dịch gần đây" className="min-w-0 flex-[2] overflow-hidden rounded-3xl border border-white/10 bg-white/[0.045]">
                      <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
                        <h2 className="text-lg font-semibold">Sổ thu chi gần đây</h2>
                        <button type="button" onClick={() => setActiveTab("journal")} className="text-sm text-yellow-300 hover:text-yellow-200">Xem toàn bộ →</button>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[620px] text-left text-sm">
                          <tbody>
                            {recentTransactions.map((row) => (
                              <tr key={row.id} className="border-b border-white/[0.06] last:border-0">
                                <td className="whitespace-nowrap px-5 py-3 text-zinc-400 tabular-nums">{formatDate(row.transaction_date)}</td>
                                <td className="px-2 py-3">
                                  <p className="font-medium">{row.title}</p>
                                  <p className="mt-0.5 text-xs text-zinc-500">{row.counterparty || categoryMap.get(row.category_id || "")?.name || "-"}</p>
                                </td>
                                <td className="whitespace-nowrap px-2 py-3 text-zinc-300">
                                  {accountMap.get(row.account_id || "")?.name || "Chưa phân bổ"} <CurrencyBadge currency={transactionCurrency(row)} />
                                </td>
                                <td className={`whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums ${amountTone(row)}`}>{signedAmount(row)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {recentTransactions.length === 0 ? <p className="py-10 text-center text-sm text-zinc-500">Chưa có giao dịch trong tháng.</p> : null}
                      </div>
                    </section>

                    <aside className="min-w-0 flex-1 space-y-4">
                      <section aria-label="Khách còn nợ" className="rounded-3xl border border-white/10 bg-white/[0.045] p-5">
                        <div className="flex items-baseline justify-between gap-3">
                          <h2 className="text-lg font-semibold">Khách còn nợ</h2>
                          <span className="font-semibold tabular-nums text-rose-300">{money(summary.receivable)}</span>
                        </div>
                        <div className="mt-3 divide-y divide-white/[0.06]">
                          {topClientDebts.map((row) => {
                            const client = getClient(row.clients);
                            return (
                              <div key={row.id} className="flex items-center justify-between gap-3 py-3">
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-medium">{client?.full_name || client?.client_code || "Khách hàng"}</p>
                                  {client?.email ? <p className="truncate text-xs text-zinc-400">{client.email}</p> : null}
                                  <p className="truncate text-xs text-zinc-500">{row.plan_name || "Công nợ"} · hạn {formatDate(row.debt_deadline)}</p>
                                </div>
                                <div className="flex shrink-0 items-center gap-2">
                                  <span className="text-sm font-semibold tabular-nums">{money(row.balance_due)}</span>
                                  {isAdmin ? (
                                    <button type="button" onClick={() => startDebtPayment(row.id)} className="min-h-9 rounded-lg border border-yellow-400/60 px-3 text-xs font-semibold text-yellow-300 hover:bg-yellow-400/10">Thu nợ</button>
                                  ) : null}
                                </div>
                              </div>
                            );
                          })}
                          {topClientDebts.length === 0 ? <p className="py-4 text-sm text-zinc-500">Không có khách còn nợ.</p> : null}
                        </div>
                        {clientDebts.length > topClientDebts.length ? (
                          <button type="button" onClick={() => setActiveTab("payables")} className="mt-2 text-sm text-yellow-300 hover:text-yellow-200">Tất cả {clientDebts.length} khoản nợ →</button>
                        ) : null}
                      </section>

                      <section aria-label="Sắp đến hạn trả" className="rounded-3xl border border-white/10 bg-white/[0.045] p-5">
                        <h2 className="text-lg font-semibold">Sắp đến hạn trả</h2>
                        <div className="mt-3 space-y-2 text-sm">
                          {upcomingPayables.map((row) => (
                            <div key={row.id} className="flex items-center justify-between gap-3">
                              <span className="min-w-0 truncate text-zinc-300">{row.title} · {formatDate(row.due_date)}</span>
                              <span className="shrink-0 font-semibold tabular-nums">{money(numberValue(row.total_amount) - numberValue(row.paid_amount))}</span>
                            </div>
                          ))}
                          {upcomingPayables.length === 0 ? <p className="text-zinc-500">Không có khoản phải trả đang mở.</p> : null}
                        </div>
                      </section>
                    </aside>
                  </div>
                </div>
              ) : null}

              {activeTab === "journal" ? (
                <div className="space-y-4">
                  <Card eyebrow={transactionType === "income" ? "Ghi khoản thu" : "Ghi khoản chi"} title={selectedTransactionDebt ? "Thu nợ khách hàng" : "Thêm giao dịch"}>
                    <form onSubmit={addTransaction} className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                      <div className="grid gap-1">
                        <span className="text-xs text-zinc-400">Loại giao dịch</span>
                        <div role="group" aria-label="Loại giao dịch" className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-black/40 p-1">
                          <button type="button" onClick={() => { setTransactionType("income"); setTransactionDebtId(""); }} disabled={!isAdmin} aria-pressed={transactionType === "income"} className={`min-h-9 rounded-lg text-sm font-semibold ${transactionType === "income" ? "bg-yellow-400 text-black" : "text-zinc-300"}`}>Thu</button>
                          <button type="button" onClick={() => { setTransactionType("expense"); setTransactionDebtId(""); }} disabled={!isAdmin} aria-pressed={transactionType === "expense"} className={`min-h-9 rounded-lg text-sm font-semibold ${transactionType === "expense" ? "bg-rose-400 text-black" : "text-zinc-300"}`}>Chi</button>
                        </div>
                      </div>
                      <label className="grid gap-1">
                        <span className="text-xs text-zinc-400">{transactionType === "income" ? "Nhận vào tài khoản" : "Chi từ tài khoản"}</span>
                        <select value={transactionAccountId} onChange={(event) => setTransactionAccountId(event.target.value)} disabled={!isAdmin} className={selectClass()} required>
                          <option value="">Chọn tài khoản</option>
                          {transactionAccountOptions.map((account) => (
                            <option key={account.id} value={account.id}>{account.name} · {normalizeCurrency(account.currency)} · {money(accountBalances.get(account.id) || 0, account.currency)}</option>
                          ))}
                        </select>
                      </label>
                      {transactionType === "income" ? (
                        <label className="grid gap-1 md:col-span-2">
                          <span className="text-xs text-zinc-400">Thu nợ khách hàng (tùy chọn, chỉ tài khoản CAD)</span>
                          <select value={transactionDebtId} onChange={(event) => selectTransactionDebt(event.target.value)} disabled={!isAdmin} className={selectClass()}>
                            <option value="">Không — doanh thu thông thường</option>
                            {clientDebts.map((row) => (
                              <option key={row.id} value={row.id}>{debtLabel(row)}</option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        <div className="hidden md:col-span-2 md:block" />
                      )}
                      {!selectedTransactionDebt ? (
                        <label className="grid gap-1">
                          <span className="text-xs text-zinc-400">Danh mục</span>
                          <select value={transactionCategoryId} onChange={(event) => setTransactionCategoryId(event.target.value)} disabled={!isAdmin} className={selectClass()} required>
                            {(transactionType === "income" ? activeIncomeCategories : activeExpenseCategories).map((category) => (
                              <option key={category.id} value={category.id}>{category.name}</option>
                            ))}
                          </select>
                        </label>
                      ) : null}
                      <label className="grid gap-1">
                        <span className="flex items-center gap-2 text-xs text-zinc-400">
                          {selectedTransactionDebt ? `Số tiền thu (tối đa ${money(selectedTransactionDebt.balance_due)})` : "Số tiền"}
                          <CurrencyBadge currency={selectedAccountCurrency} />
                        </span>
                        <input type="number" min={selectedAccountCurrency === "VND" ? "1" : "0.01"} step={currencyStep(selectedAccountCurrency)} max={selectedTransactionDebt ? numberValue(selectedTransactionDebt.balance_due) : undefined} value={transactionAmount} onChange={(event) => setTransactionAmount(event.target.value)} disabled={!isAdmin} className={inputClass()} required />
                        {selectedAccountCurrency === "VND" ? <span className="text-[11px] text-sky-300">VND: nhập số nguyên, lưu và hiển thị bằng VND.</span> : null}
                      </label>
                      {selectedTransactionDebt ? (
                        <div className="rounded-xl border border-yellow-400/30 bg-yellow-400/5 p-3 text-xs leading-5 text-zinc-300 md:col-span-2">
                          Ghi vào “Doanh thu bán hàng / dịch vụ”, tính vào tháng của ngày thực thu, gắn với khách hàng và tự trừ công nợ của gói này.
                        </div>
                      ) : (
                        <label className="grid gap-1 md:col-span-2">
                          <span className="text-xs text-zinc-400">Nội dung</span>
                          <input value={transactionTitle} onChange={(event) => setTransactionTitle(event.target.value)} placeholder="Ví dụ: Thu tiền gói 24 buổi - Nguyễn Văn A" disabled={!isAdmin} className={inputClass()} required />
                        </label>
                      )}
                      <label className="grid gap-1">
                        <span className="text-xs text-zinc-400">Ngày thực thu / chi</span>
                        <input type="date" value={transactionDate} onChange={(event) => setTransactionDate(event.target.value)} disabled={!isAdmin} className={inputClass()} />
                      </label>
                      {selectedTransactionCategory?.system_key === "salary" && !selectedTransactionDebt ? (
                        <label className="grid gap-1">
                          <span className="text-xs font-semibold text-yellow-300">PT / nhân sự nhận lương *</span>
                          <select value={transactionTrainerId} onChange={(event) => setTransactionTrainerId(event.target.value)} disabled={!isAdmin} className={selectClass()} required>
                            <option value="">Chọn PT</option>
                            {staff.filter((person) => person.role !== "deactivated").map((person) => <option key={person.id} value={person.id}>{staffName(person)}</option>)}
                          </select>
                        </label>
                      ) : null}
                      {!selectedTransactionDebt ? (
                        <details className="rounded-xl border border-white/10 bg-black/30 p-3 md:col-span-2 xl:col-span-4">
                          <summary className="cursor-pointer text-sm text-zinc-300">Thêm chi tiết (tháng hạch toán, đối tượng, số chứng từ)</summary>
                          <div className="mt-3 grid gap-3 md:grid-cols-3">
                            <label className="grid gap-1">
                              <span className="text-xs text-zinc-400">Tháng hạch toán</span>
                              <input type="month" value={transactionMonth} onChange={(event) => setTransactionMonth(event.target.value)} disabled={!isAdmin} className={inputClass()} />
                            </label>
                            <label className="grid gap-1">
                              <span className="text-xs text-zinc-400">Đối tượng</span>
                              <input value={transactionCounterparty} onChange={(event) => setTransactionCounterparty(event.target.value)} placeholder="Khách hàng / nhà cung cấp" disabled={!isAdmin} className={inputClass()} />
                            </label>
                            <label className="grid gap-1">
                              <span className="text-xs text-zinc-400">Số chứng từ</span>
                              <input value={transactionDocument} onChange={(event) => setTransactionDocument(event.target.value)} disabled={!isAdmin} className={inputClass()} />
                            </label>
                          </div>
                        </details>
                      ) : null}
                      <label className="grid gap-1 md:col-span-2 xl:col-span-3">
                        <span className="text-xs text-zinc-400">Ghi chú</span>
                        <textarea value={transactionNotes} onChange={(event) => setTransactionNotes(event.target.value)} disabled={!isAdmin} className={`${inputClass()} min-h-20`} />
                      </label>
                      <button disabled={!isAdmin || saving} className="self-end rounded-xl bg-yellow-400 px-4 py-3 text-sm font-semibold text-black disabled:opacity-50">
                        {saving ? "Đang lưu..." : selectedTransactionDebt ? "Ghi thu nợ" : transactionType === "income" ? "Ghi khoản thu" : "Ghi khoản chi"}
                      </button>
                    </form>
                  </Card>

                  <Card
                    eyebrow="Sổ nhật ký"
                    title={`Giao dịch ${monthLabel(selectedMonth)}`}
                    action={
                      <div role="group" aria-label="Lọc theo tiền tệ" className="flex flex-wrap gap-2">
                        {(["all", ...FINANCE_CURRENCIES] as const).map((code) => (
                          <button
                            key={code}
                            type="button"
                            onClick={() => setJournalCurrencyFilter(code)}
                            aria-pressed={journalCurrencyFilter === code}
                            className={`min-h-9 rounded-full border px-4 text-sm font-semibold ${journalCurrencyFilter === code ? "border-yellow-400 bg-yellow-400 text-black" : "border-white/15 text-zinc-300 hover:border-yellow-400"}`}
                          >
                            {code === "all" ? "Tất cả" : code}
                          </button>
                        ))}
                      </div>
                    }
                  >
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[1100px] text-left text-sm">
                        <thead><tr className="border-b border-white/10 text-xs text-zinc-500"><th className="px-3 py-3 font-medium">Ngày</th><th className="px-3 py-3 font-medium">Loại</th><th className="px-3 py-3 font-medium">Nội dung</th><th className="px-3 py-3 font-medium">Danh mục</th><th className="px-3 py-3 font-medium">Tài khoản</th><th className="px-3 py-3 font-medium">PT</th><th className="px-3 py-3 text-right font-medium">Số tiền</th>{isAdmin ? <th className="px-3 py-3 font-medium"><span className="sr-only">Thao tác</span></th> : null}</tr></thead>
                        <tbody>
                          {filteredMonthTransactions.map((row) => (
                            <tr key={row.id} className="border-b border-white/[0.06]">
                              <td className="whitespace-nowrap px-3 py-3 text-zinc-400 tabular-nums">{formatDate(row.transaction_date)}</td>
                              <td className="px-3 py-3 text-xs uppercase text-zinc-400">{row.transaction_type === "income" ? "Thu" : row.transaction_type === "expense" ? "Chi" : "Điều chỉnh"}</td>
                              <td className="max-w-[320px] px-3 py-3"><p className="font-medium">{row.title}</p>{row.client_id ? <p className="mt-1 text-sm font-semibold text-yellow-300">{clientNames.get(row.client_id)?.full_name || "Khách không rõ"}{clientNames.get(row.client_id)?.client_code ? <span className="ml-2 text-xs font-normal text-zinc-400">{clientNames.get(row.client_id)?.client_code}</span> : null}{clientNames.get(row.client_id)?.email ? <span className="block truncate text-xs font-normal text-zinc-400">{clientNames.get(row.client_id)?.email}</span> : null}</p> : <p className="mt-1 text-xs text-zinc-500">{row.counterparty || "-"}</p>}</td>
                              <td className="px-3 py-3 text-zinc-300">{categoryMap.get(row.category_id || "")?.name || REPORT_GROUP_LABELS[row.report_group || "cash_only"]}</td>
                              <td className="whitespace-nowrap px-3 py-3 text-zinc-300">{isAdmin && !row.transfer_id && (row.transaction_type === "income" || row.transaction_type === "expense") ? (
                                <select
                                  aria-label="Đổi nguồn tiền"
                                  value={row.account_id || ""}
                                  disabled={saving}
                                  onChange={(event) => void changeTransactionAccount(row, event.target.value)}
                                  className="max-w-[170px] rounded-lg border border-white/15 bg-black px-2 py-1 text-sm text-zinc-200 outline-none focus:border-yellow-400"
                                >
                                  {!row.account_id ? <option value="">Chưa phân bổ</option> : null}
                                  {accounts
                                    .filter((account) => account.id === row.account_id || (account.is_active && normalizeCurrency(account.currency) === transactionCurrency(row)))
                                    .map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                                </select>
                              ) : (accountMap.get(row.account_id || "")?.name || "Chưa phân bổ")} <CurrencyBadge currency={transactionCurrency(row)} /></td>
                              <td className="px-3 py-3 text-zinc-400">{row.trainer_id ? staffName(staffMap.get(row.trainer_id)) : "-"}</td>
                              <td className={`whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums ${amountTone(row)}`}>{signedAmount(row)}</td>
                              {isAdmin ? <td className="px-3 py-3"><button type="button" onClick={() => void deleteTransaction(row)} disabled={Boolean(row.payable_id || row.transfer_id)} className="text-xs text-rose-300 disabled:text-zinc-700">Xóa</button></td> : null}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {filteredMonthTransactions.length === 0 ? <p className="py-10 text-center text-zinc-500">Chưa có giao dịch trong tháng.</p> : null}
                    </div>
                  </Card>
                </div>
              ) : null}

              {activeTab === "payables" ? (
                <div className="space-y-4">
                  <div id="client-debts" className="scroll-mt-20">
                  <Card eyebrow="Công nợ khách hàng" title={`Khách còn nợ · ${money(summary.receivable)}`}>
                    <ul className="divide-y divide-white/[0.08]">
                      {clientDebts.map((row) => {
                        const client = getClient(row.clients);
                        const late = Boolean(row.debt_deadline && row.debt_deadline.slice(0, 10) < businessDate());
                        return (
                          <li key={row.id} id={`debt-${row.id}`} className={`scroll-mt-24 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4 ${openDebtId === row.id ? "-mx-3 rounded-2xl border-2 border-yellow-400 bg-yellow-400/10 px-3" : ""}`}>
                            <div className="min-w-0 flex-1 basis-56">
                              <p className="truncate text-base font-semibold">{client?.full_name || "Không rõ"}{client?.status === "inactive" ? <span className="ml-2 text-sm font-normal text-zinc-400">đã deactivate</span> : null}</p>
                              {client?.email ? <p className="truncate text-sm text-zinc-300">{client.email}</p> : null}
                              <p className="truncate text-sm text-zinc-400">{[client?.client_code, row.plan_name || "Công nợ khách hàng"].filter(Boolean).join(" · ")}</p>
                            </div>
                            <div className="basis-40">
                              <p className="text-lg font-bold tabular-nums text-rose-300">{money(row.balance_due)}</p>
                              <p className="text-sm text-zinc-400">Đã thu {money(row.amount_paid)}</p>
                            </div>
                            <p className={`basis-36 text-sm ${late ? "font-semibold text-rose-300" : "text-zinc-300"}`}>{row.debt_deadline ? `${late ? "Quá hạn" : "Hạn"} ${formatDate(row.debt_deadline)}` : "Chưa có hạn"}</p>
                            {isAdmin ? <button type="button" onClick={() => startDebtPayment(row.id)} className="min-h-12 rounded-xl bg-yellow-400 px-5 text-sm font-bold text-black hover:bg-yellow-300">Thu nợ</button> : null}
                          </li>
                        );
                      })}
                    </ul>
                    {clientDebts.length === 0 ? <p className="py-8 text-center text-zinc-400">Không có khách còn nợ.</p> : null}
                    {inactiveDebts.length > 0 ? (
                      <p className="mt-3 border-t border-white/10 pt-3 text-sm text-zinc-300">
                        {showInactiveDebts ? "Đang hiện" : "Đang ẩn"} {inactiveDebts.length} khoản nợ ({money(inactiveDebts.reduce((sum, row) => sum + numberValue(row.balance_due), 0))}) của khách đã deactivate{showInactiveDebts ? "." : ", không tính vào tổng."}
                        <button type="button" onClick={() => setShowInactiveDebts((on) => !on)} className="ml-2 min-h-11 font-semibold text-yellow-300">{showInactiveDebts ? "Ẩn đi" : "Hiện ra"}</button>
                      </p>
                    ) : null}
                  </Card>
                  </div>

                  <Card eyebrow="Tạo công nợ phải trả (CAD)" title="Lương, chi phí quản lý, thuế, Marketing và nhà cung cấp" action={<Link href="/admin/revenue/payroll" className="rounded-xl border border-yellow-400/30 px-4 py-2 text-sm text-yellow-300">Mở báo lương PT</Link>}>
                    <form onSubmit={addPayable} className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                      <label className="grid gap-1"><span className="text-xs text-zinc-400">Danh mục chi phí</span><select value={payableCategoryId} onChange={(event) => setPayableCategoryId(event.target.value)} disabled={!isAdmin} className={selectClass()}>{activeExpenseCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
                      {selectedPayableCategory?.system_key === "salary" ? (
                        <label className="grid gap-1"><span className="text-xs font-semibold text-yellow-300">PT / nhân sự *</span><select value={payableTrainerId} onChange={(event) => setPayableTrainerId(event.target.value)} disabled={!isAdmin} className={selectClass()} required><option value="">Chọn PT</option>{staff.filter((person) => person.role !== "deactivated").map((person) => <option key={person.id} value={person.id}>{staffName(person)}</option>)}</select></label>
                      ) : (
                        <label className="grid gap-1"><span className="text-xs text-zinc-400">Đối tượng phải trả</span><input value={payableCounterparty} onChange={(event) => setPayableCounterparty(event.target.value)} disabled={!isAdmin} className={inputClass()} required /></label>
                      )}
                      <label className="grid gap-1 md:col-span-2"><span className="text-xs text-zinc-400">Tiêu đề công nợ</span><input value={payableTitle} onChange={(event) => setPayableTitle(event.target.value)} placeholder="Ví dụ: Lương PT tháng 08/2026" disabled={!isAdmin} className={inputClass()} required /></label>
                      <label className="grid gap-1"><span className="text-xs text-zinc-400">Tổng phải trả CAD</span><input type="number" min="0.01" step="0.01" value={payableAmount} onChange={(event) => setPayableAmount(event.target.value)} disabled={!isAdmin} className={inputClass()} required /></label>
                      <label className="grid gap-1"><span className="text-xs text-zinc-400">Tháng hạch toán</span><input type="month" value={payableMonth} onChange={(event) => setPayableMonth(event.target.value)} disabled={!isAdmin} className={inputClass()} /></label>
                      <label className="grid gap-1"><span className="text-xs text-zinc-400">Hạn thanh toán</span><input type="date" value={payableDueDate} onChange={(event) => setPayableDueDate(event.target.value)} disabled={!isAdmin} className={inputClass()} /></label>
                      <label className="grid gap-1 md:col-span-2"><span className="text-xs text-zinc-400">Ghi chú</span><textarea value={payableNotes} onChange={(event) => setPayableNotes(event.target.value)} disabled={!isAdmin} className={`${inputClass()} min-h-20`} /></label>
                      <button disabled={!isAdmin || saving} className="rounded-xl bg-yellow-400 px-4 py-3 font-semibold text-black disabled:opacity-50">Thêm công nợ</button>
                    </form>
                  </Card>

                  <Card eyebrow="Công nợ phải trả" title={monthLabel(selectedMonth)}>
                    <div className="space-y-3">
                      {monthPayables.map((row) => {
                        const remaining = Math.max(numberValue(row.total_amount) - numberValue(row.paid_amount), 0);
                        return (
                          <div key={row.id} className="rounded-2xl border border-white/10 bg-black/35 p-4">
                            <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
                              <div>
                                <div className="flex flex-wrap items-center gap-2"><span className="rounded-full border border-yellow-400/25 bg-yellow-400/10 px-2 py-1 text-[10px] uppercase text-yellow-300">{row.status}</span><span className="text-xs text-zinc-500">Hạn {formatDate(row.due_date)}</span></div>
                                <h3 className="mt-2 font-semibold text-white">{row.title}</h3>
                                <p className="mt-1 text-sm text-zinc-400">{row.counterparty} · {categoryMap.get(row.category_id || "")?.name || REPORT_GROUP_LABELS[row.expense_group]}</p>
                                {row.trainer_id ? <p className="mt-1 text-sm text-yellow-200">PT: {staffName(staffMap.get(row.trainer_id))}</p> : null}
                                {row.notes ? <p className="mt-2 max-w-3xl whitespace-pre-wrap text-sm text-zinc-500">{row.notes}</p> : null}
                                <p className="mt-2 text-xs text-zinc-600">Cập nhật {formatDate(row.updated_at)}</p>
                              </div>
                              <div className="flex flex-col items-end gap-3">
                                <div className="grid grid-cols-3 gap-3 text-right text-sm"><div><p className="text-zinc-500">Tổng</p><p className="font-semibold">{money(row.total_amount)}</p></div><div><p className="text-zinc-500">Đã trả</p><p className="font-semibold text-emerald-300">{money(row.paid_amount)}</p></div><div><p className="text-zinc-500">Còn lại</p><p className="font-semibold text-rose-300">{money(remaining)}</p></div></div>
                                {isAdmin ? (
                                  <div className="flex flex-wrap justify-end gap-2">
                                    <button type="button" onClick={() => openPayableEditor(row)} disabled={saving} className="rounded-xl border border-yellow-400/30 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-yellow-300 transition hover:bg-yellow-400/10 disabled:cursor-not-allowed disabled:opacity-50">Chỉnh sửa</button>
                                    <button type="button" onClick={() => void deletePayable(row)} disabled={saving || numberValue(row.paid_amount) > 0} title={numberValue(row.paid_amount) > 0 ? "Không thể xóa công nợ đã có thanh toán" : "Xóa công nợ"} className="rounded-xl border border-rose-400/30 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-rose-300 transition hover:bg-rose-400/10 disabled:cursor-not-allowed disabled:border-white/10 disabled:text-zinc-700">Xóa</button>
                                  </div>
                                ) : null}
                              </div>
                            </div>
                            {isAdmin && remaining > 0 ? (
                              <div className="mt-4 grid gap-2 border-t border-white/10 pt-4 md:grid-cols-4">
                                <input type="number" min="0.01" step="0.01" max={remaining} value={paymentAmounts[row.id] || ""} onChange={(event) => setPaymentAmounts((current) => ({ ...current, [row.id]: event.target.value }))} placeholder={`Tối đa ${remaining}`} className={inputClass()} />
                                <select value={paymentAccounts[row.id] || ""} onChange={(event) => setPaymentAccounts((current) => ({ ...current, [row.id]: event.target.value }))} className={selectClass()}><option value="">Tài khoản CAD thanh toán</option>{cadAccounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {money(accountBalances.get(account.id) || 0, account.currency)}</option>)}</select>
                                <input type="date" value={paymentDates[row.id] || todayValue()} onChange={(event) => setPaymentDates((current) => ({ ...current, [row.id]: event.target.value }))} className={inputClass()} />
                                <button type="button" onClick={() => void payPayable(row)} disabled={saving} className="rounded-xl bg-yellow-400 px-4 py-2 font-semibold text-black disabled:opacity-50">Thanh toán</button>
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                      {monthPayables.length === 0 ? <p className="py-8 text-center text-zinc-500">Chưa có công nợ phải trả trong tháng.</p> : null}
                    </div>
                  </Card>
                </div>
              ) : null}

              {activeTab === "accounts" ? (
                <div className="space-y-4">
                  <Card eyebrow="Tài khoản" title="Số dư theo tiền tệ">
                    <div className="space-y-5">
                      {accountsByCurrency.map((group) => (
                        <div key={group.currency}>
                          <div className="mb-3 flex items-center gap-3">
                            <CurrencyBadge currency={group.currency} />
                            <span className="text-sm text-zinc-400">Tổng {money(group.total, group.currency)}</span>
                          </div>
                          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                            {group.rows.map((account) => (
                              <div key={account.id} className="rounded-2xl border border-white/10 bg-black/35 p-4">
                                <div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold">{account.name}</h3><p className="mt-1 text-xs text-zinc-500">{ACCOUNT_TYPES.find((item) => item.value === account.account_type)?.label} · {normalizeCurrency(account.currency)}</p></div><span className={`rounded-full px-2 py-1 text-[10px] uppercase ${account.is_active ? "bg-emerald-400/10 text-emerald-300" : "bg-zinc-700 text-zinc-300"}`}>{account.is_active ? "Active" : "Inactive"}</span></div>
                                <p className={`mt-4 text-2xl font-semibold tabular-nums ${(accountBalances.get(account.id) || 0) < 0 ? "text-rose-300" : "text-yellow-300"}`}>{money(accountBalances.get(account.id) || 0, account.currency)}</p>
                                <p className="mt-1 text-xs text-zinc-500">Số dư đầu kỳ: {money(account.opening_balance, account.currency)}</p>
                                {isAdmin ? (
                                  <div className="mt-2 flex flex-wrap items-center gap-x-5">
                                    {account.is_active ? <AccountCurrency account={account} balance={accountBalances.get(account.id) || 0} used={transactions.some((row) => row.account_id === account.id)} onDone={(text) => { setMessage(text); void fetchData(); }} /> : null}
                                    <button type="button" onClick={() => void toggleAccount(account)} className="min-h-11 text-sm text-zinc-300 hover:text-yellow-300">{account.is_active ? "Ngừng sử dụng" : "Kích hoạt lại"}</button>
                                  </div>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </Card>

                  <div className="grid gap-4 xl:grid-cols-2">
                    <Card eyebrow="Tài khoản mới" title="Thêm tài khoản / quỹ">
                      <form onSubmit={addAccount} className="grid gap-3 sm:grid-cols-2">
                        <label className="grid gap-1 sm:col-span-2"><span className="text-xs text-zinc-400">Tên tài khoản</span><input value={accountName} onChange={(event) => setAccountName(event.target.value)} placeholder="Ví dụ: Vietcombank" disabled={!isAdmin} className={inputClass()} required /></label>
                        <label className="grid gap-1"><span className="text-xs text-zinc-400">Loại</span><select value={accountType} onChange={(event) => setAccountType(event.target.value as AccountType)} disabled={!isAdmin} className={selectClass()}>{ACCOUNT_TYPES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
                        <label className="grid gap-1"><span className="text-xs text-zinc-400">Tiền tệ</span><select value={accountCurrencyInput} onChange={(event) => setAccountCurrencyInput(normalizeCurrency(event.target.value))} disabled={!isAdmin} className={selectClass()}>{FINANCE_CURRENCIES.map((code) => <option key={code} value={code}>{CURRENCY_LABELS[code]}</option>)}</select></label>
                        <label className="grid gap-1 sm:col-span-2"><span className="text-xs text-zinc-400">Số dư đầu kỳ ({accountCurrencyInput})</span><input type="number" step={currencyStep(accountCurrencyInput)} value={accountOpeningBalance} onChange={(event) => setAccountOpeningBalance(event.target.value)} disabled={!isAdmin} className={inputClass()} /></label>
                        <label className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/30 px-3 py-2 sm:col-span-2"><input type="checkbox" checked={accountAllowNegative} onChange={(event) => setAccountAllowNegative(event.target.checked)} disabled={!isAdmin} /><span className="text-sm text-zinc-300">Cho phép số dư âm, phù hợp thẻ tín dụng / hạn mức</span></label>
                        <textarea value={accountNotes} onChange={(event) => setAccountNotes(event.target.value)} placeholder="Ghi chú" aria-label="Ghi chú" disabled={!isAdmin} className={`${inputClass()} min-h-20 sm:col-span-2`} />
                        <button disabled={!isAdmin || saving} className="rounded-xl bg-yellow-400 px-4 py-3 font-semibold text-black sm:col-span-2 disabled:opacity-50">Thêm tài khoản</button>
                      </form>
                    </Card>

                    <div className="space-y-4">
                      <Card eyebrow="Chuyển khoản nội bộ" title="Chuyển tiền (cùng tiền tệ)">
                        <form onSubmit={createTransfer} className="grid gap-3 sm:grid-cols-2">
                          <select value={transferFromId} onChange={(event) => { setTransferFromId(event.target.value); setTransferToId(""); }} disabled={!isAdmin} aria-label="Từ tài khoản" className={selectClass()}><option value="">Từ tài khoản</option>{activeAccounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {money(accountBalances.get(account.id) || 0, account.currency)}</option>)}</select>
                          <select value={transferToId} onChange={(event) => setTransferToId(event.target.value)} disabled={!isAdmin} aria-label="Đến tài khoản" className={selectClass()}><option value="">Đến tài khoản</option>{transferToOptions.map((account) => <option key={account.id} value={account.id}>{account.name} · {normalizeCurrency(account.currency)}</option>)}</select>
                          <input type="number" min={accountCurrency(transferFromId) === "VND" ? "1" : "0.01"} step={currencyStep(accountCurrency(transferFromId))} value={transferAmount} onChange={(event) => setTransferAmount(event.target.value)} placeholder={`Số tiền ${accountCurrency(transferFromId)}`} aria-label="Số tiền chuyển" disabled={!isAdmin} className={inputClass()} />
                          <input type="date" value={transferDate} onChange={(event) => setTransferDate(event.target.value)} aria-label="Ngày chuyển" disabled={!isAdmin} className={inputClass()} />
                          <input value={transferNotes} onChange={(event) => setTransferNotes(event.target.value)} placeholder="Ghi chú chuyển tiền" aria-label="Ghi chú chuyển tiền" disabled={!isAdmin} className={`${inputClass()} sm:col-span-2`} />
                          <button disabled={!isAdmin || saving} className="rounded-xl bg-yellow-400 px-4 py-3 font-semibold text-black sm:col-span-2 disabled:opacity-50">Chuyển tiền</button>
                        </form>
                      </Card>

                      <Card eyebrow="Điều chỉnh" title="Đặt lại số dư có lịch sử">
                        <form onSubmit={adjustBalance} className="grid gap-3 sm:grid-cols-2">
                          <select value={adjustAccountId} onChange={(event) => setAdjustAccountId(event.target.value)} disabled={!isAdmin} aria-label="Tài khoản điều chỉnh" className={selectClass()}><option value="">Chọn tài khoản</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name} · hiện tại {money(accountBalances.get(account.id) || 0, account.currency)}</option>)}</select>
                          <input type="number" step={currencyStep(accountCurrency(adjustAccountId))} value={adjustNewBalance} onChange={(event) => setAdjustNewBalance(event.target.value)} placeholder={`Số dư mới (${accountCurrency(adjustAccountId)})`} aria-label="Số dư mới" disabled={!isAdmin} className={inputClass()} />
                          <input type="date" value={adjustDate} onChange={(event) => setAdjustDate(event.target.value)} aria-label="Ngày điều chỉnh" disabled={!isAdmin} className={inputClass()} />
                          <input value={adjustReason} onChange={(event) => setAdjustReason(event.target.value)} placeholder="Lý do điều chỉnh bắt buộc" aria-label="Lý do điều chỉnh" disabled={!isAdmin} className={inputClass()} />
                          <button disabled={!isAdmin || saving} className="rounded-xl border border-yellow-400 px-4 py-3 font-semibold text-yellow-300 sm:col-span-2 disabled:opacity-50">Ghi bút toán điều chỉnh</button>
                        </form>
                      </Card>
                    </div>
                  </div>

                  <Card eyebrow="Lịch sử chuyển khoản" title="100 giao dịch gần nhất">
                    <div className="overflow-x-auto"><table className="w-full min-w-[800px] text-left text-sm"><thead><tr className="border-b border-white/10 text-xs text-zinc-500"><th className="px-3 py-3 font-medium">Ngày</th><th className="px-3 py-3 font-medium">Từ</th><th className="px-3 py-3 font-medium">Đến</th><th className="px-3 py-3 text-right font-medium">Số tiền</th><th className="px-3 py-3 font-medium">Ghi chú</th></tr></thead><tbody>{transfers.map((row) => <tr key={row.id} className="border-b border-white/[0.06]"><td className="px-3 py-3 text-zinc-400">{formatDate(row.transfer_date)}</td><td className="px-3 py-3">{accountMap.get(row.from_account_id)?.name || "-"}</td><td className="px-3 py-3">{accountMap.get(row.to_account_id)?.name || "-"}</td><td className="px-3 py-3 text-right tabular-nums text-yellow-300">{money(row.amount, accountCurrency(row.from_account_id))}</td><td className="px-3 py-3 text-zinc-400">{row.notes || "-"}</td></tr>)}</tbody></table></div>
                  </Card>
                </div>
              ) : null}

              {activeTab === "categories" ? (
                <div className="space-y-4">
                  <Card eyebrow="Danh mục custom" title="Thêm loại chi phí riêng">
                    <form onSubmit={addCustomCategory} className="grid gap-3 md:grid-cols-[2fr_2fr_1fr]">
                      <input value={customCategoryName} onChange={(event) => setCustomCategoryName(event.target.value)} placeholder="Ví dụ: Phí vệ sinh, đào tạo nhân sự..." aria-label="Tên danh mục" disabled={!isAdmin} className={inputClass()} />
                      <select value={customCategoryGroup} onChange={(event) => setCustomCategoryGroup(event.target.value as ReportGroup)} aria-label="Nhóm báo cáo" disabled={!isAdmin} className={selectClass()}>{CUSTOM_REPORT_GROUPS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
                      <button disabled={!isAdmin} className="rounded-xl bg-yellow-400 px-4 py-3 font-semibold text-black disabled:opacity-50">Thêm danh mục</button>
                    </form>
                  </Card>

                  <Card eyebrow="Cấu trúc chi phí" title="Danh mục hệ thống và custom">
                    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                      {categories.map((category) => (
                        <div key={category.id} className="rounded-2xl border border-white/10 bg-black/35 p-4">
                          <div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold">{category.name}</h3><p className="mt-1 text-xs text-zinc-500">{REPORT_GROUP_LABELS[category.report_group]}</p></div><span className={`rounded-full px-2 py-1 text-[10px] uppercase ${category.is_system ? "bg-yellow-400/10 text-yellow-300" : "bg-sky-400/10 text-sky-300"}`}>{category.is_system ? "System" : "Custom"}</span></div>
                          <p className="mt-3 text-sm text-zinc-400">Đã hạch toán tháng này: <strong className="text-white">{formatCurrencyTotals(categoryTotals.get(category.id) || new Map())}</strong></p>
                          {!category.is_system && isAdmin ? <div className="mt-4 flex gap-3"><button type="button" onClick={() => void renameCustomCategory(category)} className="text-xs text-yellow-300">Đổi tên</button><button type="button" onClick={() => void toggleCustomCategory(category)} className="text-xs text-zinc-400">{category.is_active ? "Ẩn" : "Hiện"}</button></div> : null}
                        </div>
                      ))}
                    </div>
                  </Card>
                </div>
              ) : null}

              {activeTab === "profit_loss" ? (
                <div className="space-y-4">
                  <section className="grid gap-3 sm:grid-cols-3">
                    <Kpi label="Doanh thu" value={profitLossByCurrency.map((row) => money(row.revenue, row.currency)).join(" · ")} detail={monthLabel(selectedMonth)} tone="green" />
                    <Kpi label="Chi phí" value={profitLossByCurrency.map((row) => money(row.expenses, row.currency)).join(" · ")} detail="Không tính mua tài sản trực tiếp" tone="red" />
                    <Kpi label="Lợi nhuận" value={profitLossByCurrency.map((row) => money(row.net, row.currency)).join(" · ")} detail="Mỗi tiền tệ tính riêng, không quy đổi" tone="yellow" />
                  </section>

                  <Card eyebrow="Báo cáo lãi lỗ" title={`Phân loại ${monthLabel(selectedMonth)}`}>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[760px] text-left text-sm">
                        <thead><tr className="border-b border-white/10 text-xs text-zinc-500"><th className="px-4 py-3 font-medium">Nhóm</th>{profitLossByCurrency.map((row) => <th key={row.currency} className="px-4 py-3 text-right font-medium">{row.currency}</th>)}</tr></thead>
                        <tbody>
                          {(Object.keys(REPORT_GROUP_LABELS) as ReportGroup[]).filter((group) => group !== "cash_only").map((group) => (
                            <tr key={group} className="border-b border-white/[0.06]">
                              <td className="px-4 py-3 text-zinc-300">{REPORT_GROUP_LABELS[group]}</td>
                              {profitLossByCurrency.map((row) => <td key={row.currency} className="px-4 py-3 text-right font-semibold tabular-nums">{money(row.groups.get(group) || 0, row.currency)}</td>)}
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="bg-white/[0.05]">
                            <td className="px-4 py-4 font-semibold">Lợi nhuận quản trị</td>
                            {profitLossByCurrency.map((row) => <td key={row.currency} className={`px-4 py-4 text-right text-lg font-semibold tabular-nums ${row.net >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{money(row.net, row.currency)}</td>)}
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                    <div className="mt-5 rounded-2xl border border-yellow-400/20 bg-yellow-400/[0.06] p-4 text-sm leading-6 text-zinc-300">
                      Mỗi tiền tệ có lãi lỗ riêng; hệ thống không quy đổi tỷ giá. Công nợ phải trả và công nợ khách hàng tính bằng CAD. Chi phí mua máy móc được theo dõi là dòng tiền đầu tư; khấu hao ghi riêng vào lãi lỗ. Đây là báo cáo quản trị nội bộ, không thay thế hồ sơ thuế hoặc báo cáo pháp định.
                    </div>
                  </Card>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>

      {editingPayable ? (
        <div className="fixed inset-0 z-[220] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <section className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-3xl border border-yellow-400/30 bg-[#0b0b0b] shadow-2xl">
            <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-white/10 bg-[#0b0b0b]/95 p-5 backdrop-blur">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.25em] text-yellow-400">Công nợ phải trả</p>
                <h2 className="mt-1 text-2xl font-semibold text-white">Chỉnh sửa công nợ</h2>
                <p className="mt-2 text-sm text-zinc-400">Mọi thay đổi đều yêu cầu lý do và được lưu vào lịch sử kế toán.</p>
              </div>
              <button type="button" onClick={() => setEditingPayable(null)} className="rounded-xl border border-white/15 px-3 py-2 text-sm text-zinc-300 hover:text-white">Đóng</button>
            </header>

            <form onSubmit={savePayableEdit} className="p-5">
              {editingPayable.paidAmount > 0 ? (
                <div className="mb-5 rounded-2xl border border-amber-400/25 bg-amber-400/[0.08] p-4 text-sm leading-6 text-amber-100">
                  Khoản này đã thanh toán {money(editingPayable.paidAmount)}. Danh mục, PT/đối tượng và tháng hạch toán được khóa để không làm sai lịch sử giao dịch. Tổng công nợ chỉ có thể đặt bằng hoặc cao hơn số đã trả.
                </div>
              ) : null}

              <div className="grid gap-4 md:grid-cols-2">
                <label className="grid gap-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-zinc-400">Danh mục chi phí</span>
                  <select
                    value={editingPayable.categoryId}
                    onChange={(event) => setEditingPayable((current) => current ? { ...current, categoryId: event.target.value, trainerId: "", counterparty: "" } : current)}
                    disabled={editingPayable.paidAmount > 0 || saving}
                    className={selectClass()}
                    required
                  >
                    <option value="">Chọn danh mục</option>
                    {activeExpenseCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                  </select>
                </label>

                {categoryMap.get(editingPayable.categoryId)?.system_key === "salary" ? (
                  <label className="grid gap-1">
                    <span className="text-xs font-semibold uppercase tracking-wide text-yellow-300">PT / nhân sự *</span>
                    <select
                      value={editingPayable.trainerId}
                      onChange={(event) => setEditingPayable((current) => current ? { ...current, trainerId: event.target.value } : current)}
                      disabled={editingPayable.paidAmount > 0 || saving}
                      className={selectClass()}
                      required
                    >
                      <option value="">Chọn PT / nhân sự</option>
                      {staff.filter((person) => person.role !== "deactivated").map((person) => <option key={person.id} value={person.id}>{staffName(person)}</option>)}
                    </select>
                  </label>
                ) : (
                  <label className="grid gap-1">
                    <span className="text-xs font-semibold uppercase tracking-wide text-zinc-400">Đối tượng phải trả</span>
                    <input
                      value={editingPayable.counterparty}
                      onChange={(event) => setEditingPayable((current) => current ? { ...current, counterparty: event.target.value } : current)}
                      disabled={editingPayable.paidAmount > 0 || saving}
                      className={inputClass()}
                      required
                    />
                  </label>
                )}

                <label className="grid gap-1 md:col-span-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-zinc-400">Tiêu đề công nợ</span>
                  <input
                    value={editingPayable.title}
                    onChange={(event) => setEditingPayable((current) => current ? { ...current, title: event.target.value } : current)}
                    disabled={saving}
                    className={inputClass()}
                    required
                  />
                </label>

                <label className="grid gap-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-zinc-400">Tổng phải trả CAD</span>
                  <input
                    type="number"
                    min={Math.max(editingPayable.paidAmount, 0.01)}
                    step="0.01"
                    value={editingPayable.totalAmount}
                    onChange={(event) => setEditingPayable((current) => current ? { ...current, totalAmount: event.target.value } : current)}
                    disabled={saving}
                    className={inputClass()}
                    required
                  />
                  <span className="text-xs text-zinc-600">Đã trả: {money(editingPayable.paidAmount)}</span>
                </label>

                <label className="grid gap-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-zinc-400">Tháng hạch toán</span>
                  <input
                    type="month"
                    value={editingPayable.accountingMonth}
                    onChange={(event) => setEditingPayable((current) => current ? { ...current, accountingMonth: event.target.value } : current)}
                    disabled={editingPayable.paidAmount > 0 || saving}
                    className={inputClass()}
                    required
                  />
                </label>

                <label className="grid gap-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-zinc-400">Hạn thanh toán</span>
                  <input
                    type="date"
                    value={editingPayable.dueDate}
                    onChange={(event) => setEditingPayable((current) => current ? { ...current, dueDate: event.target.value } : current)}
                    disabled={saving}
                    className={inputClass()}
                  />
                </label>

                <label className="grid gap-1 md:col-span-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-zinc-400">Ghi chú</span>
                  <textarea
                    value={editingPayable.notes}
                    onChange={(event) => setEditingPayable((current) => current ? { ...current, notes: event.target.value } : current)}
                    disabled={saving}
                    className={`${inputClass()} min-h-24`}
                  />
                </label>

                <label className="grid gap-1 md:col-span-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-rose-300">Lý do chỉnh sửa *</span>
                  <textarea
                    value={editingPayable.editReason}
                    onChange={(event) => setEditingPayable((current) => current ? { ...current, editReason: event.target.value } : current)}
                    placeholder="Ví dụ: Điều chỉnh số tiền theo hóa đơn chính thức; sửa hạn thanh toán theo thỏa thuận mới..."
                    disabled={saving}
                    className={`${inputClass()} min-h-24 border-rose-400/30 focus:border-rose-300`}
                    required
                  />
                </label>
              </div>

              <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                <button type="button" onClick={() => setEditingPayable(null)} disabled={saving} className="rounded-xl border border-white/15 px-5 py-3 text-sm font-semibold text-zinc-300 disabled:opacity-50">Hủy</button>
                <button disabled={saving} className="rounded-xl bg-yellow-400 px-5 py-3 text-sm font-bold uppercase text-black disabled:opacity-50">{saving ? "Đang lưu..." : "Lưu chỉnh sửa"}</button>
              </div>
            </form>
          </section>
        </div>
      ) : null}
    </main>
  );
}
