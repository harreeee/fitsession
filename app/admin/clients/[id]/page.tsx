"use client";

import PackageSplit from "@/components/admin/PackageSplit";
import { useI18n } from "@/lib/i18n";
import ClientStatusLog from "@/components/admin/ClientStatusLog";
import { PackageTermCard, TermPicker, type Term } from "@/components/admin/PackageTerm";
import ClientQuickPanel from "@/components/admin/ClientQuickPanel";
import GenderSelect from "@/components/admin/GenderSelect";
import { canBePt } from "@/lib/role";
import type { SessionMode } from "@/lib/sessionMode";
import OverviewProgramCard from "@/components/programs/OverviewProgramCard";
import AccountSelect from "../../../../components/AccountSelect";
import { SessionHistoryFilterBar, SessionHistoryFooter, SessionHistorySummary } from "../../../../components/SessionHistoryControls";
import { useSessionHistory } from "../../../../lib/useSessionHistory";
import { useCadAccounts } from "../../../../lib/useFinanceAccounts";
import { splitSessionText } from "@/lib/sessionRecord";
import { bookingFetch } from "@/lib/booking/client";
import { sessionText } from "@/lib/dataIntegrity";
import { businessDate, businessInputToIso, currentPackage as selectCurrentPackage, formatBusinessDate, formatBusinessDateTime, toBusinessInputValue } from "@/lib/businessTime";

import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "../../../../lib/supabaseClient";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import QRCode from "qrcode";
import { useDailyCode } from "@/lib/useDailyCode";

import { getCurrentUserRole } from "../../../../lib/checkUserRole";
import {
  canEditClientBasicInfo,
  canEditDebt,
  canEditPackages,
  getRoleDisplayName,
  type AppRole,
} from "../../../../lib/role";
import { SessionTypeBadge } from "@/components/checkin/SessionMode";
import ClientSessionMode from "@/components/admin/ClientSessionMode";
import type { ClientMode } from "@/lib/sessionMode";

type ClientDetail = {
  id: string;
  client_code: string | null;
  full_name: string;
  email: string | null;
  phone: string | null;
  gender: string | null;
  date_of_birth: string | null;
  qr_token: string | null;
  profile_id: string | null;
  activation_code: string | null;
  status: string | null;
  client_note: string | null;
  client_source: string | null;
  client_source_other: string | null;
  sales_person_id: string | null;
  assigned_trainer_id: string | null;
  assigned_nutrition_coach_id: string | null;
  session_mode: ClientMode | null;
  created_at: string | null;
};

type SessionPackage = {
  id: string;
  client_id: string;
  total_sessions: number | null;
  used_sessions: number | null;
  remaining_sessions: number | null;
  status: string | null;
  starts_at: string | null;
  expires_at: string | null;
  no_expiry?: boolean | null;
  package_name: string | null;
  package_value: number | null;
  created_at: string | null;
};

type ClientPurchase = {
  id: string;
  client_id: string;
  plan_name: string | null;
  session_count: number | null;
  price: number | null;
  amount_paid: number | null;
  balance_due: number | null;
  debt_deadline: string | null;
  purchase_type: string | null;
  status: string | null;
  created_at: string | null;
};

type SessionType = "training" | "nutrition_follow_up";

type SessionHistory = {
  id: string;
  trainer_id: string | null;
  session_type: SessionType | null;
  session_mode?: SessionMode | null;
  status: string;
  message: string | null;
  trainer_note: string | null;
  session_topic?: string | null;
  session_content?: string | null;
  remaining_after: number | null;
  created_at: string | null;
  trainer_name: string;
};

type TrainerProfile = {
  id: string;
  full_name: string | null;
  role?: string | null;
};

type SessionAdjustAction = "add" | "subtract" | "fixRemaining" | "fixTotal";

const CLIENT_SOURCE_OPTIONS = [
  { value: "", label: "Select source" },
  { value: "coach", label: "Coach" },
  { value: "google", label: "Google" },
  { value: "facebook", label: "Facebook" },
  { value: "instagram", label: "Instagram" },
  { value: "direct_lead_walk_in", label: "Direct Lead (Walk In)" },
  { value: "referral_lead", label: "Referral Lead" },
  { value: "other", label: "Other" },
];

// 8 characters from an alphabet without look-alikes (no 0/O, 1/I/L):
// 31^8 ≈ 8.5e11 combinations, generated with a cryptographic RNG.
const ACTIVATION_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function generateActivationCode() {
  const bytes = new Uint32Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => ACTIVATION_CODE_ALPHABET[value % ACTIVATION_CODE_ALPHABET.length]).join("");
}

function formatDate(value: string | null | undefined) {
  return formatBusinessDate(value);
}

function formatDateTime(value: string | null) {
  return formatBusinessDateTime(value);
}

function formatDateInput(value: string | null | undefined) {
  if (!value) return "";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "";

  return date.toISOString().slice(0, 10);
}

function formatDateTimeInput(value: string | null | undefined) {
  return toBusinessInputValue(value);
}

function getTodayInputDate() {
  return businessDate();
}

function formatMoney(value: number | null | undefined) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return "-";
  }

  return `$${Number(value).toLocaleString("en-CA", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

function getStatusClass(status: string | null) {
  if (status === "active" || status === "paid" || status === "success") {
    return "bg-green-500/20 text-green-300";
  }

  if (status === "inactive" || status === "failed" || status === "cancelled") {
    return "bg-red-500/20 text-red-300";
  }

  return "bg-gray-500/20 text-gray-300";
}

function getPurchaseTypeLabel(value: string | null) {
  if (value === "new") return "New";
  if (value === "renew") return "Renew";
  if (value === "renewal") return "Renew";
  if (value === "paid") return "Paid";
  if (value === "debt") return "Debt";
  return "-";
}

function getDaysUntil(value: string | null) {
  if (!value) return null;

  const today = new Date();
  const deadline = new Date(`${value.slice(0, 10)}T00:00:00`);

  if (Number.isNaN(deadline.getTime())) return null;

  today.setHours(0, 0, 0, 0);

  return Math.ceil((deadline.getTime() - today.getTime()) / 86400000);
}

function getDebtNotice(
  balanceDue: number | null | undefined,
  deadline: string | null,
) {
  const cleanBalance = Number(balanceDue || 0);

  if (cleanBalance <= 0) {
    return {
      label: "No active debt",
      className: "border-green-400/30 bg-green-400/10 text-green-300",
    };
  }

  if (!deadline) {
    return {
      label: "Debt has no deadline",
      className: "border-orange-400/30 bg-orange-400/10 text-orange-300",
    };
  }

  const daysLeft = getDaysUntil(deadline);

  if (daysLeft === null) {
    return {
      label: "Invalid debt deadline",
      className: "border-red-400/30 bg-red-400/10 text-red-300",
    };
  }

  if (daysLeft < 0) {
    return {
      label: `Overdue by ${Math.abs(daysLeft)} day${
        Math.abs(daysLeft) === 1 ? "" : "s"
      }`,
      className: "border-red-400/30 bg-red-400/10 text-red-300",
    };
  }

  if (daysLeft === 0) {
    return {
      label: "Debt is due today",
      className: "border-red-400/30 bg-red-400/10 text-red-300",
    };
  }

  if (daysLeft <= 7) {
    return {
      label: `Debt due in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`,
      className: "border-orange-400/30 bg-orange-400/10 text-orange-300",
    };
  }

  return {
    label: `Debt due in ${daysLeft} days`,
    className: "border-yellow-400/30 bg-yellow-400/10 text-yellow-300",
  };
}

function getPackageNumbers(packageRow: SessionPackage | null) {
  const totalSessions = Number(packageRow?.total_sessions || 0);
  const usedSessions = Number(packageRow?.used_sessions || 0);

  const remainingSessions =
    packageRow?.remaining_sessions !== null &&
    packageRow?.remaining_sessions !== undefined
      ? Number(packageRow.remaining_sessions)
      : Math.max(totalSessions - usedSessions, 0);

  return {
    totalSessions,
    usedSessions,
    remainingSessions,
  };
}

function getCleanPurchaseType(purchase: ClientPurchase) {
  return (purchase.purchase_type || "").toLowerCase();
}

function isPackagePurchase(purchase: ClientPurchase) {
  const type = getCleanPurchaseType(purchase);
  const sessionCount = Number(purchase.session_count || 0);

  return (
    (type === "new" || type === "renew" || type === "renewal") &&
    sessionCount > 0
  );
}

function isDebtPurchase(purchase: ClientPurchase) {
  const type = getCleanPurchaseType(purchase);
  const balanceDue = Number(purchase.balance_due || 0);
  const sessionCount = Number(purchase.session_count || 0);
  const planName = (purchase.plan_name || "").toLowerCase();

  return (
    type === "debt" ||
    balanceDue > 0 ||
    (sessionCount === 0 && planName.includes("debt"))
  );
}

type ClientTab = "overview" | "sessions" | "package" | "debt" | "staff";
const CLIENT_TAB_KEYS: ClientTab[] = ["overview", "sessions", "package", "debt", "staff"];

function AdminClientDetailPageContent() {
  const params = useParams();
  const router = useRouter();
  const mutationLock=useRef(false);
  const operationKeys=useRef<Record<string,string>>({});
  const requestKey=(kind:string)=>operationKeys.current[kind] ||= crypto.randomUUID();
  const errorText=(e:unknown)=>e instanceof Error?e.message:(e as {message?:string})?.message||"Unable to save.";
  async function checkedClientUpdate(values:Record<string,unknown>){
    try{await bookingFetch(`/api/admin/clients/${clientId}/basic-info`,"PATCH",values);return {error:null};}
    catch(e){return {error:{message:errorText(e)}};}
  }

  const [statusTick, setStatusTick] = useState(0);
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const [activeTab, setActiveTab] = useState<ClientTab>(() => {
    const requested = searchParams.get("tab") as ClientTab | null;
    if (requested && CLIENT_TAB_KEYS.includes(requested)) return requested;
    return searchParams.get("action") === "renew" ? "package" : "overview";
  });

  const clientId = params.id as string;
  const history = useSessionHistory<Omit<SessionHistory, "trainer_name">, SessionHistory>({
    clientId,
    columns:
      "id, trainer_id, session_type, session_mode, status, message, session_topic, session_content, trainer_note, remaining_after, created_at",
    enrich: async (rawRows) => {
      const trainerIds = Array.from(
        new Set(rawRows.map((log) => log.trainer_id).filter((id): id is string => Boolean(id))),
      );
      const nameMap = new Map<string, string>();
      if (trainerIds.length > 0) {
        const { data: profiles } = await supabase.from("profiles").select("id, full_name").in("id", trainerIds);
        ((profiles || []) as TrainerProfile[]).forEach((profile) =>
          nameMap.set(profile.id, profile.full_name || "Unknown Trainer"),
        );
      }
      return rawRows.map((log) => ({
        ...log,
        trainer_name: (log.trainer_id && nameMap.get(log.trainer_id)) || "Admin / Manual",
      }));
    },
  });
  const sessionHistory = history.rows;
  const action = searchParams.get("action");

  const [client, setClient] = useState<ClientDetail | null>(null);
  const dailyCode = useDailyCode(Boolean(client?.profile_id), client?.id);
  const [packages, setPackages] = useState<SessionPackage[]>([]);
  const [purchases, setPurchases] = useState<ClientPurchase[]>([]);
  const [fixedCode, setQrCode] = useState("");

  const [salesPeople, setSalesPeople] = useState<TrainerProfile[]>([]);
  const [selectedSalesPersonId, setSelectedSalesPersonId] = useState("");
  const [savingSalesPerson, setSavingSalesPerson] = useState(false);

  const [trainerOptions, setTrainerOptions] = useState<TrainerProfile[]>([]);
  const [nutritionCoachOptions, setNutritionCoachOptions] = useState<
    TrainerProfile[]
  >([]);
  const [selectedTrainerId, setSelectedTrainerId] = useState("");
  const [selectedNutritionCoachId, setSelectedNutritionCoachId] = useState("");
  const [savingStaffAssignment, setSavingStaffAssignment] = useState(false);

  const [userRole, setUserRole] = useState<AppRole | null>(null);
  const [checkingRole, setCheckingRole] = useState(true);
  const [checkingMessage, setCheckingMessage] = useState(
    "Checking client access...",
  );
  const [loading, setLoading] = useState(true);

  const [editClientCode, setEditClientCode] = useState("");
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editGender, setEditGender] = useState("");
  const [editDateOfBirth, setEditDateOfBirth] = useState("");
  const [editClientSource, setEditClientSource] = useState("");
  const [editClientSourceOther, setEditClientSourceOther] = useState("");
  const [editClientNote, setEditClientNote] = useState("");
  const [savingClientInfo, setSavingClientInfo] = useState(false);

  const [activationCode, setActivationCode] = useState("");
  const [generatingActivationCode, setGeneratingActivationCode] =
    useState(false);

  const [packageName, setPackageName] = useState("");
  const [packageTotalSessions, setPackageTotalSessions] = useState("");
  const [packageValue, setPackageValue] = useState("");
  const [packageAmountPaid, setPackageAmountPaid] = useState("");
  const cadAccounts = useCadAccounts();
  const [renewAccountId, setRenewAccountId] = useState("");
  const [debtPayAccounts, setDebtPayAccounts] = useState<Record<string, string>>({});
  const [debtFixAccountId, setDebtFixAccountId] = useState("");
  const [packageStartDate, setPackageStartDate] = useState("");
  const [renewOnline, setRenewOnline] = useState("");
  const [renewOffline, setRenewOffline] = useState("");
  const [purchaseDate, setPurchaseDate] = useState(() => businessDate());
  const [packageExpireDate, setPackageExpireDate] = useState("");
  const [renewTerm, setRenewTerm] = useState<Term>("date");

  const [uploadedPurchaseType, setUploadedPurchaseType] = useState("");
  const [savingUploadedPurchaseType, setSavingUploadedPurchaseType] =
    useState(false);

  const [renewPackageMode, setRenewPackageMode] = useState(false);
  const [savingPackage, setSavingPackage] = useState(false);

  const [sessionAdjustValue, setSessionAdjustValue] = useState("");
  const [sessionAdjustAction, setSessionAdjustAction] =
    useState<SessionAdjustAction | null>(null);

  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editSessionTrainerId, setEditSessionTrainerId] = useState("");
  const [editSessionStatus, setEditSessionStatus] = useState("success");
  const [editSessionDateTime, setEditSessionDateTime] = useState("");
  const [editSessionMessage, setEditSessionMessage] = useState("");
  const [editSessionNote, setEditSessionNote] = useState("");
  const [savingSessionHistoryId, setSavingSessionHistoryId] = useState<string | null>(null);

  const [debtAmount, setDebtAmount] = useState("");
  const [debtDeadline, setDebtDeadline] = useState("");
  const [savingDebt, setSavingDebt] = useState(false);
  const [selectedDebtFixId, setSelectedDebtFixId] = useState<string | null>(
    null,
  );

  const [newDebtAmount, setNewDebtAmount] = useState("");
  const [newDebtDeadline, setNewDebtDeadline] = useState("");
  const [newDebtNote, setNewDebtNote] = useState("");
  const [addingDebt, setAddingDebt] = useState(false);
  const [completingDebtId, setCompletingDebtId] = useState<string | null>(null);
  const [debtPaymentAmounts, setDebtPaymentAmounts] = useState<
    Record<string, string>
  >({});
  const [debtPaymentDates, setDebtPaymentDates] = useState<
    Record<string, string>
  >({});
  const [debtFixAddsRevenue, setDebtFixAddsRevenue] = useState(true);
  const [debtFixRevenueDate, setDebtFixRevenueDate] =
    useState(getTodayInputDate());

  const roleLabel = getRoleDisplayName(userRole);
  const allowBasicInfoEdit = canEditClientBasicInfo(userRole);
  const allowPackageEdit = canEditPackages(userRole);
  const allowDebtEdit = canEditDebt(userRole);
  const isAdmin = userRole === "admin";

  function scrollToSection(id: string) {
    window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
  }

  function goToTab(tab: ClientTab, sectionId?: string) {
    setActiveTab(tab);
    if (sectionId) scrollToSection(sectionId);
  }

  function scrollToPackageSection() {
    goToTab("package", "package-renew-section");
  }

  function startRenewPackage() {
    setRenewPackageMode(true);
    window.setTimeout(scrollToPackageSection, 100);
  }

  async function fetchSessionHistory() {
    await history.reload(true);
  }

  async function fetchClientDetail() {
    setLoading(true);

    const [clientResult, packageResult, purchaseResult, salesPeopleResult] =
      await Promise.all([
        supabase
          .from("clients")
          .select(
            "id, client_code, full_name, email, phone, gender, date_of_birth, qr_token, profile_id, activation_code, status, client_note, client_source, client_source_other, sales_person_id, assigned_trainer_id, assigned_nutrition_coach_id, session_mode, created_at",
          )
          .eq("id", clientId)
          .maybeSingle(),

        supabase
          .from("session_packages")
          .select(
            "id, client_id, total_sessions, used_sessions, remaining_sessions, status, starts_at, expires_at, no_expiry, package_name, package_value, created_at",
          )
          .eq("client_id", clientId)
          .order("created_at", { ascending: false }),

        supabase
          .from("client_purchases")
          .select(
            "id, client_id, plan_name, session_count, price, amount_paid, balance_due, debt_deadline, purchase_type, status, created_at",
          )
          .eq("client_id", clientId)
          .order("created_at", { ascending: false }),

        supabase
          .from("profiles")
          .select("id, full_name, role")
          .in("role", ["trainer", "nutrition_coach"])
          .order("full_name", { ascending: true }),
      ]);

    if (clientResult.error) {
      alert(clientResult.error.message);
      setLoading(false);
      return;
    }

    if (!clientResult.data) {
      setClient(null);
      setLoading(false);
      return;
    }

    if (packageResult.error) {
      alert(packageResult.error.message);
      setLoading(false);
      return;
    }

    if (purchaseResult.error) {
      alert(purchaseResult.error.message);
      setLoading(false);
      return;
    }

    if (salesPeopleResult.error) {
      alert(salesPeopleResult.error.message);
      setLoading(false);
      return;
    }

    const cleanClient = clientResult.data as ClientDetail;
    const cleanPackages = (packageResult.data || []) as SessionPackage[];
    const cleanPurchases = (purchaseResult.data || []) as ClientPurchase[];

    const latestPurchase = cleanPurchases[0] || null;
    const firstDebtPurchase =
      cleanPurchases.find(
        (purchase) => isDebtPurchase(purchase) && Number(purchase.balance_due || 0) > 0,
      ) ||
      cleanPurchases.find((purchase) => isDebtPurchase(purchase)) ||
      null;

    setClient(cleanClient);
    setPackages(cleanPackages);
    setPurchases(cleanPurchases);
    const cleanStaffPeople = (salesPeopleResult.data || []) as TrainerProfile[];

    setSalesPeople(cleanStaffPeople);
    setTrainerOptions(
      cleanStaffPeople.filter((person) => canBePt(person.role)),
    );
    setNutritionCoachOptions(
      cleanStaffPeople.filter((person) => person.role === "nutrition_coach"),
    );

    setSelectedSalesPersonId(cleanClient.sales_person_id || "");
    setSelectedTrainerId(cleanClient.assigned_trainer_id || "");
    setSelectedNutritionCoachId(cleanClient.assigned_nutrition_coach_id || "");

    setEditClientCode(cleanClient.client_code || "");
    setEditName(cleanClient.full_name || "");
    setEditEmail(cleanClient.email || "");
    setEditPhone(cleanClient.phone || "");
    setEditGender(cleanClient.gender || "");
    setEditDateOfBirth(formatDateInput(cleanClient.date_of_birth));
    setEditClientSource(cleanClient.client_source || "");
    setEditClientSourceOther(cleanClient.client_source_other || "");
    setEditClientNote(cleanClient.client_note || "");
    setActivationCode(cleanClient.activation_code || "");

    setPackageName("");
    setPackageTotalSessions("");
    setPackageValue("");
    setPackageAmountPaid("");
    setPackageStartDate("");
    setPackageExpireDate("");
    setRenewTerm("date");
    setUploadedPurchaseType(latestPurchase?.purchase_type || "");
    setRenewPackageMode(action === "renew");

    setDebtAmount(
      firstDebtPurchase?.balance_due !== null &&
        firstDebtPurchase?.balance_due !== undefined
        ? String(firstDebtPurchase.balance_due)
        : "",
    );
    setDebtDeadline(formatDateInput(firstDebtPurchase?.debt_deadline || null));

    if (cleanClient.qr_token) {
      const qrImage = await QRCode.toDataURL(cleanClient.qr_token);
      setQrCode(qrImage);
    } else {
      setQrCode("");
    }

    await fetchSessionHistory();

    setLoading(false);
  }

  async function generateClientActivationCode() {
    if (!client) return;

    if (!isAdmin) {
      alert("Only admins can generate activation codes.");
      return;
    }

    if (!client.email) {
      alert("Please save a client email before generating an activation code.");
      return;
    }

    const nextCode = generateActivationCode();

    setGeneratingActivationCode(true);

    const { error } = await supabase.from("clients").update({activation_code:nextCode}).eq("id",client.id).select("id").single();

    if (error) {
      alert(error.message);
      setGeneratingActivationCode(false);
      return;
    }

    setActivationCode(nextCode);
    setClient({
      ...client,
      activation_code: nextCode,
    });

    setGeneratingActivationCode(false);
    alert(`Activation code generated: ${nextCode}`);
  }

  async function saveClientInfo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!client) return;

    if (!allowBasicInfoEdit) {
      alert("You do not have permission to edit client information.");
      return;
    }

    if (!editName.trim()) {
      alert("Client name is required.");
      return;
    }

    if (editClientSource === "other" && !editClientSourceOther.trim()) {
      alert("Please specify the other client source.");
      return;
    }

    setSavingClientInfo(true);

    const updatePayload =
      userRole === "admin"
        ? {
            client_code: editClientCode.trim() || null,
            full_name: editName.trim(),
            email: editEmail.trim() || null,
            phone: editPhone.trim() || null,
            gender: editGender.trim() || null,
            date_of_birth: editDateOfBirth || null,
            client_source: editClientSource || null,
            client_source_other:
              editClientSource === "other"
                ? editClientSourceOther.trim() || null
                : null,
            client_note: editClientNote.trim() || null,
          }
        : {
            full_name: editName.trim(),
            email: editEmail.trim() || null,
            phone: editPhone.trim() || null,
            gender: editGender.trim() || null,
            date_of_birth: editDateOfBirth || null,
            client_source: editClientSource || null,
            client_source_other:
              editClientSource === "other"
                ? editClientSourceOther.trim() || null
                : null,
          };

    const { error } = await checkedClientUpdate(updatePayload);

    if (error) {
      alert(error.message);
      setSavingClientInfo(false);
      return;
    }

    alert("Client information saved.");
    await fetchClientDetail();
    setSavingClientInfo(false);
  }

  async function saveSalesPerson(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!client) return;

    if (!allowBasicInfoEdit) {
      alert("You do not have permission to assign a sale person.");
      return;
    }

    setSavingSalesPerson(true);

    const { error } = await checkedClientUpdate({
        sales_person_id: selectedSalesPersonId || null,
      });

    if (error) {
      alert(error.message);
      setSavingSalesPerson(false);
      return;
    }

    alert("Sale person saved.");
    await fetchClientDetail();
    setSavingSalesPerson(false);
  }

  async function saveStaffAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!client) return;

    if (!allowBasicInfoEdit) {
      alert("You do not have permission to assign staff.");
      return;
    }

    setSavingStaffAssignment(true);

    const { error } = await checkedClientUpdate({
        assigned_trainer_id: selectedTrainerId || null,
        assigned_nutrition_coach_id: selectedNutritionCoachId || null,
      });

    if (error) {
      alert(error.message);
      setSavingStaffAssignment(false);
      return;
    }

    alert("Trainer and Nutrition Coach assignment saved.");
    await fetchClientDetail();
    setSavingStaffAssignment(false);
  }

  async function saveUploadedPurchaseType(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!client) return;

    if (!allowPackageEdit) {
      alert("Only admins can edit uploaded purchase type.");
      return;
    }

    if (!uploadedPurchaseType) {
      alert("Please select New or Renew.");
      return;
    }

    const latestPurchase = purchases[0] || null;

    setSavingUploadedPurchaseType(true);

    if (latestPurchase) {
      const { error } = await supabase
        .from("client_purchases")
        .update({
          purchase_type: uploadedPurchaseType,
        })
        .eq("id", latestPurchase.id);

      if (error) {
        alert(error.message);
        setSavingUploadedPurchaseType(false);
        return;
      }
    } else {
      const { error } = await supabase.from("client_purchases").insert({
        client_id: client.id,
        plan_name: "Uploaded Purchase",
        session_count: 0,
        price: 0,
        amount_paid: 0,
        balance_due: 0,
        purchase_type: uploadedPurchaseType,
        status: "paid",
        created_at: new Date().toISOString(),
      });

      if (error) {
        alert(error.message);
        setSavingUploadedPurchaseType(false);
        return;
      }
    }

    alert(`Uploaded purchase type saved as ${uploadedPurchaseType}.`);
    await fetchClientDetail();
    setSavingUploadedPurchaseType(false);
  }

  async function saveNewRenewPackage(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!client||!allowPackageEdit||mutationLock.current)return;
    const mix=client.session_mode==="mix",n=mix?Number(renewOnline||0)+Number(renewOffline||0):Number(packageTotalSessions),value=Number(packageValue||0),paid=packageAmountPaid.trim()?Number(packageAmountPaid):value;
    if(!Number.isInteger(n)||n<=0||(mix&&(Number(renewOnline||0)<0||Number(renewOffline||0)<0||!Number.isInteger(Number(renewOnline||0))))||!Number.isFinite(value)||!Number.isFinite(paid)||paid<0||paid>value){alert("Check sessions and payment amounts.");return;}
    if(renewTerm==="date"&&!packageExpireDate){alert("Chọn ngày hết hạn, hoặc chọn Không thời hạn / Cài sau. / Choose an expiry date, no time limit, or set it later.");return;}
    if(paid>0&&!renewAccountId){alert("Select which account receives this payment.");return;}
    mutationLock.current=true;setSavingPackage(true);
    try{const {error}=await supabase.rpc("fxa_renew_package",{p_request_id:requestKey("renew"),p_client_id:client.id,p_package:{name:packageName,sessions:n,...(mix?{online_sessions:Number(renewOnline||0)}:{}),value,paid,purchased_on:purchaseDate,starts_at:packageStartDate,expires_at:packageExpireDate,term:renewTerm,account_id:paid>0?renewAccountId:""}});if(error)throw error;
      delete operationKeys.current.renew;alert(`Renew completed. Added ${n} sessions.`);await fetchClientDetail();setRenewPackageMode(false);window.dispatchEvent(new Event("fxa:finance-updated"));
    }catch(e){alert(errorText(e));}finally{mutationLock.current=false;setSavingPackage(false);}
  }

  async function adjustClientSessions(actionType:SessionAdjustAction){
    if(!client||!allowPackageEdit||mutationLock.current)return;const value=Number(sessionAdjustValue);
    if(!Number.isInteger(value)||value<0){alert("Enter a non-negative whole number.");return;}
    if(!window.confirm(`Apply ${actionType}: ${value} sessions?`))return;
    mutationLock.current=true;setSessionAdjustAction(actionType);
    try{const {error}=await supabase.rpc("fxa_adjust_sessions",{p_request_id:requestKey("adjust"),p_client_id:client.id,p_action:actionType,p_value:value});if(error)throw error;
      delete operationKeys.current.adjust;setSessionAdjustValue("");await fetchClientDetail();alert("Sessions updated.");
    }catch(e){alert(errorText(e));}finally{mutationLock.current=false;setSessionAdjustAction(null);}
  }

  function startFixExistingDebt(purchase: ClientPurchase) {
    setSelectedDebtFixId(purchase.id);
    setDebtAmount(String(Number(purchase.balance_due || 0)));
    setDebtDeadline(formatDateInput(purchase.debt_deadline));
    setDebtFixAddsRevenue(true);
    setDebtFixRevenueDate(getTodayInputDate());

    goToTab("debt", "debt-fix-section");
  }

  async function addDebtRecord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!client) return;

    if (!allowDebtEdit) {
      alert("Only admins can add debt records.");
      return;
    }

    const numericDebtAmount = newDebtAmount.trim() ? Number(newDebtAmount) : 0;

    if (Number.isNaN(numericDebtAmount) || numericDebtAmount <= 0) {
      alert("Debt amount must be greater than 0.");
      return;
    }

    if (!newDebtDeadline) {
      alert("Please add a deadline for this debt.");
      return;
    }

    setAddingDebt(true);

    const { error } = await supabase.from("client_purchases").insert({
      client_id: client.id,
      plan_name: newDebtNote.trim()
        ? `Debt - ${newDebtNote.trim()}`
        : "Debt - Manual Debt",
      session_count: 0,
      price: numericDebtAmount,
      amount_paid: 0,
      balance_due: numericDebtAmount,
      debt_deadline: newDebtDeadline,
      purchase_type: "debt",
      status: "confirmed",
      created_at: new Date().toISOString(),
    });

    if (error) {
      alert(error.message);
      setAddingDebt(false);
      return;
    }

    setNewDebtAmount("");
    setNewDebtDeadline("");
    setNewDebtNote("");

    alert("Debt record added.");
    await fetchClientDetail();
    setAddingDebt(false);
  }

  async function completeDebtRecord(purchase:ClientPurchase,forcedPaymentAmount?:number){
    if(!client||!allowDebtEdit||mutationLock.current)return;
    const amount=forcedPaymentAmount??Number(debtPaymentAmounts[purchase.id]??purchase.balance_due??0);
    if(!Number.isFinite(amount)||amount<=0||amount>Number(purchase.balance_due||0)){alert("Enter a payment within the outstanding balance.");return;}
    if(!debtPayAccounts[purchase.id]){alert("Select which account receives this payment.");return;}
    if(!window.confirm(`Record payment of ${formatMoney(amount)} and add it to Revenue?`))return;
    mutationLock.current=true;setCompletingDebtId(purchase.id);
    try{const {error}=await supabase.rpc("fxa_record_debt_payment",{p_request_id:requestKey(`payment:${purchase.id}`),p_purchase_id:purchase.id,p_amount:amount,p_date:debtPaymentDates[purchase.id]||getTodayInputDate(),p_account_id:debtPayAccounts[purchase.id]});if(error)throw error;
      delete operationKeys.current[`payment:${purchase.id}`];await fetchClientDetail();alert("Payment and Revenue saved together.");window.dispatchEvent(new Event("fxa:finance-updated"));
    }catch(e){alert(errorText(e));}finally{mutationLock.current=false;setCompletingDebtId(null);}
  }

  async function saveDebtDetails(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!client||!allowDebtEdit||mutationLock.current)return;
    const purchase=purchases.find(p=>p.id===selectedDebtFixId)||purchases.find(p=>Number(p.balance_due||0)>0)||purchases[0]||null;
    const amount=Number(debtAmount||0);
    if(!Number.isFinite(amount)||amount<0||(amount>0&&!debtDeadline)){alert("Enter a valid debt and deadline.");return;}
    if(debtFixAddsRevenue&&debtFixRevenueAmount>0&&!debtFixAccountId){alert("Select which account receives the debt reduction.");return;}
    if(!window.confirm("Save this debt correction?"))return;
    mutationLock.current=true;setSavingDebt(true);
    try{const {error}=await supabase.rpc("fxa_set_debt",{p_request_id:requestKey("debt_fix"),p_client_id:client.id,p_purchase_id:purchase?.id||null,p_new_balance:amount,p_deadline:debtDeadline||null,p_record_income:debtFixAddsRevenue,p_income_date:debtFixRevenueDate||getTodayInputDate(),p_account_id:debtFixAddsRevenue&&debtFixRevenueAmount>0?debtFixAccountId:null,p_expected_balance:purchase?.balance_due??0});if(error)throw error;
      delete operationKeys.current.debt_fix;setSelectedDebtFixId(null);await fetchClientDetail();alert("Debt details saved.");window.dispatchEvent(new Event("fxa:finance-updated"));
    }catch(e){alert(errorText(e));}finally{mutationLock.current=false;setSavingDebt(false);}
  }

  function startEditSessionHistory(log: SessionHistory) {
    if (!isAdmin) {
      alert("Only admins can edit session history.");
      return;
    }

    setEditingSessionId(log.id);
    setEditSessionTrainerId(log.trainer_id || "");
    setEditSessionStatus(log.status || "success");
    setEditSessionDateTime(formatDateTimeInput(log.created_at));
    setEditSessionMessage(log.message || "");
    setEditSessionNote(splitSessionText(log).note);
  }

  function cancelEditSessionHistory() {
    setEditingSessionId(null);
    setEditSessionTrainerId("");
    setEditSessionStatus("success");
    setEditSessionDateTime("");
    setEditSessionMessage("");
    setEditSessionNote("");
  }

  async function saveSessionHistoryEdit(log:SessionHistory){
    if(!isAdmin||mutationLock.current||!editSessionDateTime)return;
    const unchanged=editSessionDateTime===toBusinessInputValue(log.created_at);
    const editedCreatedAt=unchanged&&log.created_at?log.created_at:businessInputToIso(editSessionDateTime);
    if(!editedCreatedAt){alert("Invalid date/time. Times are in Toronto time; a time skipped or repeated by the daylight-saving change cannot be saved.");return;}
    if(!window.confirm("Save session history and reconcile its original package balance?"))return;
    mutationLock.current=true;setSavingSessionHistoryId(log.id);
    try{const {error}=await supabase.rpc("fxa_edit_session_history",{p_history_id:log.id,p_client_id:clientId,p_trainer_id:editSessionTrainerId||null,p_status:editSessionStatus,p_created_at:editedCreatedAt,p_message:editSessionMessage.trim()||null,p_note:editSessionNote.trim()||null});if(error)throw error;
      cancelEditSessionHistory();await fetchClientDetail();alert("Session history and package balance saved.");
    }catch(e){alert(errorText(e));}finally{mutationLock.current=false;setSavingSessionHistoryId(null);}
  }

  useEffect(() => {
    async function protectPage() {
      const { user, role, hasManagerAccess } = await getCurrentUserRole();

      if (!user) {
        setCheckingMessage("Redirecting to login...");
        router.push("/login");
        return;
      }

      const canAccessAdminClientPage =
        role === "admin" ||
        role === "manager" ||
        (role === "trainer" && hasManagerAccess);

      if (!canAccessAdminClientPage) {
        if (role === "marketing_manager") {
          router.push("/admin/leads");
          return;
        }

        if (role === "trainer" || role === "nutrition_coach") {
          router.push(`/trainer/clients/${clientId}`);
          return;
        }

        if (role === "client") {
          router.push("/client");
          return;
        }

        await supabase.auth.signOut();
        router.push("/login");
        return;
      }

      // Keep the database role as trainer so client assignment, sessions,
      // and payroll continue to use the correct profile ID. For this page,
      // a trainer with Manager Access receives the manager UI permissions.
      setUserRole(role === "admin" ? "admin" : "manager");
      setCheckingRole(false);
      await fetchClientDetail();
    }

    void protectPage();
  }, [router, clientId]);

  useEffect(() => {
    if (action === "renew" && !loading) {
      setRenewPackageMode(true);
      window.setTimeout(scrollToPackageSection, 300);
    }
  }, [action, loading]);

  if (checkingRole) {
    return (
      <main className="min-h-screen bg-black p-6 text-white">
        <div className="min-h-screen rounded-[2rem] bg-[radial-gradient(circle_at_top_left,_rgba(250,180,20,0.18),_transparent_35%),linear-gradient(135deg,_#050505,_#111111_45%,_#050505)] p-6">
          <p className="text-sm font-semibold text-yellow-400">
            {checkingMessage}
          </p>
        </div>
      </main>
    );
  }

  if (loading) {
    return (
      <main className="min-h-screen bg-black p-6 text-white">
        <div className="min-h-screen rounded-[2rem] bg-[radial-gradient(circle_at_top_left,_rgba(250,180,20,0.18),_transparent_35%),linear-gradient(135deg,_#050505,_#111111_45%,_#050505)] p-6">
          <p className="text-sm font-semibold text-yellow-400">
            Loading client...
          </p>
        </div>
      </main>
    );
  }

  if (!client) {
    return (
      <main className="min-h-screen bg-black p-6 text-white">
        <div className="min-h-screen rounded-[2rem] bg-[radial-gradient(circle_at_top_left,_rgba(250,180,20,0.18),_transparent_35%),linear-gradient(135deg,_#050505,_#111111_45%,_#050505)] p-6">
          <p className="text-sm font-semibold text-yellow-400">
            Client not found.
          </p>

          <Link
            href="/admin/clients"
            className="mt-5 inline-block rounded-2xl bg-yellow-400 px-5 py-3 text-sm font-semibold uppercase text-black"
          >
            Back to Clients
          </Link>
        </div>
      </main>
    );
  }

  const activePackage = selectCurrentPackage(packages);

  const packagePurchases = purchases.filter(isPackagePurchase);
  const debtPurchases = purchases.filter(isDebtPurchase);

  const activeDebtPurchases = debtPurchases.filter(
    (purchase) => Number(purchase.balance_due || 0) > 0,
  );

  const completedDebtPurchases = debtPurchases.filter((purchase) => {
    const paidAmount = Number(purchase.amount_paid || 0);
    const balanceDue = Number(purchase.balance_due || 0);

    return balanceDue <= 0 && paidAmount > 0;
  });

  const totalClientDebt = activeDebtPurchases.reduce(
    (sum, purchase) => sum + Number(purchase.balance_due || 0),
    0,
  );

  const totalCompletedDebt = completedDebtPurchases.reduce(
    (sum, purchase) => sum + Number(purchase.amount_paid || 0),
    0,
  );

  const debtPurchase = activeDebtPurchases[0] || debtPurchases[0] || null;
  const selectedDebtFixPurchase =
    debtPurchases.find((purchase) => purchase.id === selectedDebtFixId) ||
    debtPurchase ||
    null;

  const currentDebtBalanceForFix = Number(
    selectedDebtFixPurchase?.balance_due || 0,
  );
  const nextDebtBalanceForFix = debtAmount.trim() ? Number(debtAmount) : 0;
  const debtFixRevenueAmount =
    !Number.isNaN(nextDebtBalanceForFix) &&
    currentDebtBalanceForFix > nextDebtBalanceForFix
      ? currentDebtBalanceForFix - nextDebtBalanceForFix
      : 0;
  const debtFixWillAddRevenue = debtFixAddsRevenue && debtFixRevenueAmount > 0;

  const debtNotice = getDebtNotice(
    totalClientDebt,
    debtPurchase?.debt_deadline || null,
  );

  const selectedSalesPerson = salesPeople.find(
    (person) => person.id === client.sales_person_id,
  );

  const selectedTrainer = trainerOptions.find(
    (person) => person.id === client.assigned_trainer_id,
  );

  const selectedNutritionCoach = nutritionCoachOptions.find(
    (person) => person.id === client.assigned_nutrition_coach_id,
  );

  const activePackageNumbers = getPackageNumbers(activePackage);
  const purchaseHistory = packagePurchases;

  const clientTabs: {
    key: ClientTab;
    label: string;
    badge?: string;
    badgeTone?: "alert";
  }[] = [
    { key: "overview", label: "Overview" },
    {
      key: "sessions",
      label: "Sessions",
      badge: history.total > 0 ? String(history.total) : undefined,
    },
    {
      key: "package",
      label: "Package",
      badge: activePackage ? `${activePackageNumbers.remainingSessions} left` : undefined,
    },
    {
      key: "debt",
      label: "Debt",
      badge: totalClientDebt > 0 ? formatMoney(totalClientDebt) : undefined,
      badgeTone: "alert",
    },
    { key: "staff", label: "Staff" },
  ];

  return (
    <main className="min-h-screen bg-black p-4 text-white md:p-6">
      <div className="min-h-screen rounded-[2rem] bg-[radial-gradient(circle_at_top_left,_rgba(250,180,20,0.18),_transparent_35%),linear-gradient(135deg,_#050505,_#111111_45%,_#050505)] p-4 md:p-8">
        <div className="mx-auto max-w-7xl">
          <header className="mb-8 flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-[0.45em] text-yellow-400">
                FXA FITNESS
              </p>

              <h1 className="text-4xl font-semibold tracking-tight md:text-6xl">
                Client Detail
              </h1>

              <p className="mt-3 text-sm font-normal text-gray-400 md:text-base">
                Use the tabs below to manage this client.
              </p>

              <p className="mt-3 inline-flex rounded-full border border-yellow-400/25 bg-yellow-400/10 px-3 py-1 text-xs font-normal text-yellow-300">
                Signed in as {roleLabel}
              </p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              {isAdmin && (
                <button
                  type="button"
                  onClick={startRenewPackage}
                  className="rounded-2xl bg-green-400 px-5 py-3 text-center text-sm font-semibold uppercase tracking-wide text-black transition hover:bg-green-300"
                >
                  Renew Package
                </button>
              )}

              <Link
                href="/admin/clients"
                className="rounded-2xl bg-yellow-400 px-5 py-3 text-center text-sm font-semibold uppercase tracking-wide text-black transition hover:bg-yellow-300"
              >
                Back
              </Link>
            </div>
          </header>

          <section className="mb-6 rounded-[2rem] border border-yellow-500/30 bg-white/[0.07] p-6 shadow-2xl backdrop-blur">
            <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                  Client
                </p>

                <h2 className="mt-1 text-3xl font-semibold text-yellow-400">
                  {client.full_name}
                </h2>

                <p className="mt-2 text-sm font-normal text-gray-400">
                  Client Code:{" "}
                  <span className="text-white">
                    {client.client_code || "-"}
                  </span>
                </p>

                <p className="mt-2 text-sm font-normal text-gray-400">
                  Sale Person:{" "}
                  <span className="text-yellow-300">
                    {selectedSalesPerson?.full_name || "Not assigned"}
                  </span>
                </p>

              </div>

              <div className="flex flex-col items-start gap-2 md:items-end">
                <span
                  className={`w-fit rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-wide ${getStatusClass(
                    client.status,
                  )}`}
                >
                  {client.status || "-"}
                </span>

                <span
                  className={`w-fit rounded-full border px-4 py-2 text-xs font-semibold uppercase tracking-wide ${debtNotice.className}`}
                >
                  {debtNotice.label}
                </span>

                {activePackage ? (
                  <span className="w-fit rounded-full border border-yellow-400/30 bg-yellow-400/10 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-yellow-300">
                    {activePackageNumbers.remainingSessions} sessions left
                  </span>
                ) : null}
              </div>
            </div>
          </section>

          <ClientQuickPanel
            key={`${client.assigned_trainer_id}-${client.assigned_nutrition_coach_id}-${client.email}-${client.phone}`}
            client={client}
            trainers={trainerOptions}
            coaches={nutritionCoachOptions}
            expiresAt={activePackage?.expires_at || null}
            canEdit={allowBasicInfoEdit}
            isAdmin={isAdmin}
            update={checkedClientUpdate}
            onChanged={async () => { await fetchClientDetail(); setStatusTick((n) => n + 1); }}
          />

          {activePackage ? <PackageTermCard key={`${activePackage.id}-${activePackage.expires_at}-${activePackage.no_expiry}`} pkg={activePackage} isAdmin={isAdmin} onSaved={() => void fetchClientDetail()} /> : null}
          {client.session_mode === "mix" ? <PackageSplit clientId={clientId} isAdmin={isAdmin} refresh={(activePackage?.remaining_sessions ?? 0) + (activePackage?.total_sessions ?? 0) * 1000} /> : null}
          <Link
            href={`/coaching/clients/${clientId}`}
            className="mb-4 inline-flex min-h-11 items-center rounded-xl border border-yellow-400/40 bg-yellow-400/10 px-4 text-sm font-bold text-yellow-300 hover:bg-yellow-400 hover:text-black"
          >
            Workouts / Giáo án →
          </Link>
          <Link
            href={`/coaching/clients/${clientId}/progress`}
            className="mb-4 ml-2 inline-flex min-h-11 items-center rounded-xl border border-white/15 px-4 text-sm font-bold text-white hover:border-yellow-400"
          >
            Progress / Tiến trình →
          </Link>
          <Link
            href={`/coaching/clients/${clientId}/goals`}
            className="mb-4 inline-flex min-h-11 items-center rounded-xl border border-white/15 px-4 text-sm font-bold text-white hover:border-yellow-400 sm:ml-2"
          >
            Goals / Mục tiêu →
          </Link>

          {/* TAB BAR */}
          <nav aria-label="Client sections" className="sticky top-0 z-30 -mx-2 mb-6 overflow-x-auto rounded-2xl border border-yellow-500/30 bg-black/85 px-2 py-2 shadow-xl backdrop-blur">
            <div className="flex min-w-max gap-2">
              {clientTabs.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === item.key}
                  onClick={() => goToTab(item.key)}
                  className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold uppercase tracking-wide transition ${
                    activeTab === item.key
                      ? "bg-yellow-400 text-black"
                      : "text-gray-300 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  <span>{item.label}</span>
                  {item.badge ? (
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${item.badgeTone === "alert" ? "bg-red-500 text-white" : activeTab === item.key ? "bg-black/20 text-black" : "bg-white/15 text-gray-200"}`}>
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          </nav>

          <div role="tabpanel" hidden={activeTab !== "overview"}>
          <OverviewProgramCard clientId={String(clientId)} readOnly={!isAdmin} />

          <section className="mb-6 grid gap-4 md:grid-cols-5">
            <div className="rounded-[2rem] border border-yellow-500/30 bg-white/[0.07] p-5 text-center shadow-2xl backdrop-blur">
              <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                Current Package Sessions
              </p>
              <p className="mt-3 text-4xl font-semibold text-yellow-400">
                {activePackageNumbers.totalSessions}
              </p>
            </div>

            <div className="rounded-[2rem] border border-yellow-500/30 bg-white/[0.07] p-5 text-center shadow-2xl backdrop-blur">
              <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                Used Sessions
              </p>
              <p className="mt-3 text-4xl font-semibold text-yellow-400">
                {activePackageNumbers.usedSessions}
              </p>
            </div>

            <div className="rounded-[2rem] border border-yellow-500/30 bg-white/[0.07] p-5 text-center shadow-2xl backdrop-blur">
              <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                Remaining
              </p>
              <p className="mt-3 text-4xl font-semibold text-yellow-400">
                {activePackageNumbers.remainingSessions}
              </p>
            </div>

            <div className="rounded-[2rem] border border-red-500/30 bg-red-500/10 p-5 text-center shadow-2xl backdrop-blur">
              <p className="text-xs font-semibold uppercase tracking-widest text-gray-300">
                Active Debt
              </p>
              <p className="mt-3 text-4xl font-semibold text-red-300">
                {formatMoney(totalClientDebt)}
              </p>
            </div>

            <div className="rounded-[2rem] border border-green-500/30 bg-green-500/10 p-5 text-center shadow-2xl backdrop-blur">
              <p className="text-xs font-semibold uppercase tracking-widest text-gray-300">
                Completed Debt
              </p>
              <p className="mt-3 text-4xl font-semibold text-green-300">
                {formatMoney(totalCompletedDebt)}
              </p>
            </div>
          </section>

          <section className="mb-6 grid gap-6 lg:grid-cols-[1.35fr_0.65fr]">
            <form
              onSubmit={saveClientInfo}
              className="rounded-[2rem] border border-yellow-500/30 bg-white/[0.07] p-6 shadow-2xl backdrop-blur"
            >
              <h2 className="text-2xl font-semibold">Client Info</h2>

              <div className="mt-5 grid gap-4 md:grid-cols-2">
                {isAdmin && (
                  <label>
                    <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400">
                      Client Code
                    </span>
                    <input
                      value={editClientCode}
                      onChange={(event) =>
                        setEditClientCode(event.target.value)
                      }
                      className="w-full rounded-2xl border border-yellow-500/30 bg-black/60 px-4 py-3 text-sm font-normal text-white outline-none focus:border-yellow-400"
                    />
                  </label>
                )}

                <label>
                  <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400">
                    Full Name
                  </span>
                  <input
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    disabled={!allowBasicInfoEdit}
                    className="w-full rounded-2xl border border-yellow-500/30 bg-black/60 px-4 py-3 text-sm font-normal text-white outline-none focus:border-yellow-400 disabled:opacity-70"
                    required
                  />
                </label>

                <label>
                  <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400">
                    Email
                  </span>
                  <input
                    type="email"
                    value={editEmail}
                    onChange={(event) => setEditEmail(event.target.value)}
                    disabled={!allowBasicInfoEdit}
                    className="w-full rounded-2xl border border-yellow-500/30 bg-black/60 px-4 py-3 text-sm font-normal text-white outline-none focus:border-yellow-400 disabled:opacity-70"
                  />
                </label>

                <label>
                  <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400">
                    Phone
                  </span>
                  <input
                    value={editPhone}
                    onChange={(event) => setEditPhone(event.target.value)}
                    disabled={!allowBasicInfoEdit}
                    className="w-full rounded-2xl border border-yellow-500/30 bg-black/60 px-4 py-3 text-sm font-normal text-white outline-none focus:border-yellow-400 disabled:opacity-70"
                  />
                </label>

                <label>
                  <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400">
                    Gender
                  </span>
                  <GenderSelect value={editGender} onChange={setEditGender} />
                </label>

                <label>
                  <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400">
                    Date of Birth
                  </span>
                  <input
                    type="date"
                    value={editDateOfBirth}
                    onChange={(event) => setEditDateOfBirth(event.target.value)}
                    disabled={!allowBasicInfoEdit}
                    className="w-full rounded-2xl border border-yellow-500/30 bg-black/60 px-4 py-3 text-sm font-normal text-white outline-none focus:border-yellow-400 disabled:opacity-70"
                  />
                </label>

                <label>
                  <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400">
                    Client Source
                  </span>
                  <select
                    value={editClientSource}
                    onChange={(event) =>
                      setEditClientSource(event.target.value)
                    }
                    disabled={!allowBasicInfoEdit}
                    className="w-full rounded-2xl border border-yellow-500/30 bg-white px-4 py-3 text-sm font-normal text-black outline-none focus:border-yellow-400 disabled:opacity-70"
                  >
                    {CLIENT_SOURCE_OPTIONS.map((option) => (
                      <option
                        key={option.value}
                        value={option.value}
                        className="bg-white text-black"
                      >
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>

                {editClientSource === "other" ? (
                  <label>
                    <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400">
                      Other Source
                    </span>
                    <input
                      value={editClientSourceOther}
                      onChange={(event) =>
                        setEditClientSourceOther(event.target.value)
                      }
                      disabled={!allowBasicInfoEdit}
                      className="w-full rounded-2xl border border-yellow-500/30 bg-black/60 px-4 py-3 text-sm font-normal text-white outline-none focus:border-yellow-400 disabled:opacity-70"
                    />
                  </label>
                ) : null}
              </div>

              {isAdmin && (
                <label className="mt-5 block">
                  <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400">
                    Client Note
                  </span>
                  <textarea
                    value={editClientNote}
                    onChange={(event) => setEditClientNote(event.target.value)}
                    className="min-h-32 w-full rounded-2xl border border-yellow-500/30 bg-black/60 px-4 py-3 text-sm font-normal leading-6 text-white outline-none focus:border-yellow-400"
                  />
                </label>
              )}

              {allowBasicInfoEdit && (
                <button
                  type="submit"
                  disabled={savingClientInfo}
                  className="mt-5 rounded-2xl bg-yellow-400 px-5 py-3 text-sm font-semibold uppercase text-black transition hover:bg-yellow-300 disabled:opacity-60"
                >
                  {savingClientInfo ? "Saving..." : "Save Client Info"}
                </button>
              )}
            </form>

            <section className="rounded-[2rem] border border-yellow-500/30 bg-white/[0.07] p-6 text-center shadow-2xl backdrop-blur">
              <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                QR Access
              </p>

              <h2 className="mt-2 text-2xl font-semibold text-white">
                Client QR Code
              </h2>

              <div className="mt-5 inline-block rounded-2xl bg-white p-4">
                {(client.profile_id ? dailyCode : fixedCode) ? (
                  <img
                    src={client.profile_id ? dailyCode : fixedCode}
                    alt="Client QR Code"
                    className="h-56 w-56 rounded-xl"
                  />
                ) : (
                  <div className="flex h-56 w-56 items-center justify-center rounded-xl bg-gray-100 text-sm text-gray-500">
                    No QR token
                  </div>
                )}
              </div>

              <p className="mt-3 text-sm text-gray-300">{client.profile_id ? "Mã của hôm nay, đổi mỗi ngày / Today's code, changes daily" : "Mã cố định, khách chưa có app / Permanent code, no app login yet"}</p>

              {isAdmin && (
                <button
                  type="button"
                  onClick={generateClientActivationCode}
                  disabled={generatingActivationCode}
                  className="mt-5 rounded-2xl border border-yellow-400 px-5 py-3 text-sm font-semibold uppercase text-yellow-400 transition hover:bg-yellow-400 hover:text-black disabled:opacity-60"
                >
                  {generatingActivationCode
                    ? "Generating..."
                    : "Generate Activation Code"}
                </button>
              )}

              <p className="mt-3 text-xs text-gray-400">
                Activation Code:{" "}
                <span className="text-yellow-300">{activationCode || "-"}</span>
              </p>
            </section>
          </section>

          </div>

          <div role="tabpanel" hidden={activeTab !== "sessions"}>
          <section className="mb-6 rounded-3xl border border-white/20 bg-[#121212] p-5">
            <h2 className="mb-4 text-xl font-semibold text-white">{t("status.log")}</h2>
            <ClientStatusLog clientId={clientId} status={client.status} refresh={statusTick} />
          </section>
          <section
            id="session-control-section"
            className="mb-6 rounded-[2rem] border border-cyan-400/40 bg-cyan-400/10 p-6 shadow-2xl backdrop-blur"
          >
            <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-cyan-300">
                  Session Control
                </p>

                <h2 className="mt-2 text-2xl font-semibold text-white">
                  Add / Subtract / Fix Remaining / Fix Total
                </h2>

                <p className="mt-2 text-sm font-normal leading-6 text-gray-300">
                  Use this only when the package session numbers need manual
                  correction. Fix Remaining changes the current balance. Fix
                  Total changes the full package size while keeping used
                  sessions unchanged.
                </p>
              </div>

              <div className="rounded-2xl border border-cyan-400/25 bg-black/40 px-4 py-3">
                <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                  Current
                </p>
                <p className="mt-1 text-sm font-semibold text-cyan-300">
                  Total {activePackageNumbers.totalSessions} / Used{" "}
                  {activePackageNumbers.usedSessions} / Left{" "}
                  {activePackageNumbers.remainingSessions}
                </p>
              </div>
            </div>

            <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_2.5fr]">
              <label>
                <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-cyan-300">
                  Session Number
                </span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={sessionAdjustValue}
                  onChange={(event) =>
                    setSessionAdjustValue(event.target.value)
                  }
                  disabled={!allowPackageEdit}
                  placeholder="Example: 5"
                  className="w-full rounded-2xl border border-cyan-400/40 bg-black/70 px-4 py-3 text-sm font-normal text-white outline-none focus:border-cyan-300 disabled:opacity-70"
                />
              </label>

              {allowPackageEdit && (
                <div className="grid gap-3 md:grid-cols-4">
                  <button
                    type="button"
                    onClick={() => adjustClientSessions("add")}
                    disabled={sessionAdjustAction !== null}
                    className="rounded-2xl bg-green-400 px-4 py-3 text-sm font-semibold uppercase text-black transition hover:bg-green-300 disabled:opacity-60"
                  >
                    {sessionAdjustAction === "add"
                      ? "Adding..."
                      : "Add Sessions"}
                  </button>

                  <button
                    type="button"
                    onClick={() => adjustClientSessions("subtract")}
                    disabled={sessionAdjustAction !== null}
                    className="rounded-2xl bg-red-400 px-4 py-3 text-sm font-semibold uppercase text-black transition hover:bg-red-300 disabled:opacity-60"
                  >
                    {sessionAdjustAction === "subtract"
                      ? "Subtracting..."
                      : "Subtract Sessions"}
                  </button>

                  <button
                    type="button"
                    onClick={() => adjustClientSessions("fixRemaining")}
                    disabled={sessionAdjustAction !== null}
                    className="rounded-2xl bg-cyan-400 px-4 py-3 text-sm font-semibold uppercase text-black transition hover:bg-cyan-300 disabled:opacity-60"
                  >
                    {sessionAdjustAction === "fixRemaining"
                      ? "Fixing..."
                      : "Fix Remaining"}
                  </button>

                  <button
                    type="button"
                    onClick={() => adjustClientSessions("fixTotal")}
                    disabled={sessionAdjustAction !== null}
                    className="rounded-2xl bg-purple-400 px-4 py-3 text-sm font-semibold uppercase text-black transition hover:bg-purple-300 disabled:opacity-60"
                  >
                    {sessionAdjustAction === "fixTotal"
                      ? "Fixing..."
                      : "Fix Total"}
                  </button>
                </div>
              )}
            </div>

            <div className="mt-4 grid gap-3 md:grid-cols-4">
              <div className="rounded-2xl border border-green-400/20 bg-green-400/10 p-4">
                <p className="text-xs font-semibold uppercase tracking-widest text-green-300">
                  Add Sessions
                </p>
                <p className="mt-2 text-sm text-gray-300">
                  Adds to total and remaining. Used sessions stay the same.
                </p>
              </div>

              <div className="rounded-2xl border border-red-400/20 bg-red-400/10 p-4">
                <p className="text-xs font-semibold uppercase tracking-widest text-red-300">
                  Subtract Sessions
                </p>
                <p className="mt-2 text-sm text-gray-300">
                  Reduces remaining and increases used sessions.
                </p>
              </div>

              <div className="rounded-2xl border border-cyan-400/20 bg-cyan-400/10 p-4">
                <p className="text-xs font-semibold uppercase tracking-widest text-cyan-300">
                  Fix Remaining
                </p>
                <p className="mt-2 text-sm text-gray-300">
                  Sets exact remaining. Total stays the same.
                </p>
              </div>

              <div className="rounded-2xl border border-purple-400/20 bg-purple-400/10 p-4">
                <p className="text-xs font-semibold uppercase tracking-widest text-purple-300">
                  Fix Total
                </p>
                <p className="mt-2 text-sm text-gray-300">
                  Sets exact total. Remaining becomes total minus used.
                </p>
              </div>
            </div>
          </section>

          <section className="rounded-[2rem] border border-yellow-500/30 bg-white/[0.07] p-6 shadow-2xl backdrop-blur">
            <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-yellow-400">
                  Session History
                </p>
                <h2 className="mt-1 text-2xl font-semibold">Sessions</h2>
              </div>

              {isAdmin ? (
                <p className="max-w-xl text-sm leading-6 text-gray-400">
                  Admin can edit date, staff, status, message, and note. All statuses are shown here so corrected, failed, cancelled, and reversed records remain available for audit.
                </p>
              ) : null}
            </div>

            <SessionHistoryFilterBar
              filters={history.filters}
              onChange={history.setFilters}
              onClear={history.clearFilters}
              staffOptions={trainerOptions.map((staff) => ({
                id: staff.id,
                name: staff.full_name || "Unknown staff",
              }))}
            />
            <SessionHistorySummary
              loaded={sessionHistory.length}
              total={history.total}
              loading={history.loading}
            />

            {history.loading && sessionHistory.length === 0 ? (
              <p className="mt-3 rounded-2xl border border-white/10 bg-black/40 p-4 text-sm font-normal text-gray-400">
                Loading session history...
              </p>
            ) : sessionHistory.length === 0 ? (
              <p className="mt-3 rounded-2xl border border-white/10 bg-black/40 p-4 text-sm font-normal text-gray-400">
                {history.error
                  ? "Session history could not be loaded."
                  : history.total === 0 && history.filters.sessionType === "all" && !history.filters.year && !history.filters.startDate && !history.filters.endDate && !history.filters.staffId && !history.filters.status
                    ? "No session history yet."
                    : "No sessions match the selected filters."}
              </p>
            ) : (
              <div className="mt-5 space-y-3">
                {sessionHistory.map((log) => {
                  const isEditing = editingSessionId === log.id;

                  return (
                    <div
                      key={log.id}
                      className={`rounded-2xl border p-4 ${
                        isEditing
                          ? "border-cyan-400/50 bg-cyan-400/10"
                          : "border-white/10 bg-black/40"
                      }`}
                    >
                      {isEditing ? (
                        <div>
                          <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                            <h3 className="text-lg font-semibold text-cyan-300">
                              Edit Session
                            </h3>
                            <p className="text-xs text-gray-400">Session ID: {log.id}</p>
                          </div>

                          <div className="mt-4 grid gap-4 md:grid-cols-2">
                            <label>
                              <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-300">
                                Date & Time
                              </span>
                              <input
                                type="datetime-local"
                                value={editSessionDateTime}
                                onChange={(event) =>
                                  setEditSessionDateTime(event.target.value)
                                }
                                className="w-full rounded-2xl border border-cyan-400/40 bg-black/70 px-4 py-3 text-sm text-white outline-none focus:border-cyan-300"
                              />
                            </label>

                            <label>
                              <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-300">
                                Trainer / Nutrition Coach
                              </span>
                              <select
                                value={editSessionTrainerId}
                                onChange={(event) =>
                                  setEditSessionTrainerId(event.target.value)
                                }
                                className="w-full rounded-2xl border border-cyan-400/40 bg-white px-4 py-3 text-sm text-black outline-none focus:border-cyan-300"
                              >
                                <option value="">Admin / Manual</option>
                                {salesPeople.map((person) => (
                                  <option key={person.id} value={person.id}>
                                    {person.full_name || "Unnamed Staff"}
                                    {person.role === "nutrition_coach"
                                      ? " (Nutrition Coach)"
                                      : " (Trainer)"}
                                  </option>
                                ))}
                              </select>
                            </label>

                            <label>
                              <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-300">
                                Status
                              </span>
                              <select
                                value={editSessionStatus}
                                onChange={(event) =>
                                  setEditSessionStatus(event.target.value)
                                }
                                className="w-full rounded-2xl border border-cyan-400/40 bg-white px-4 py-3 text-sm text-black outline-none focus:border-cyan-300"
                              >
                                <option value="success">Completed</option>
                                <option value="reversed">Reverse Duplicate</option>
                                <option value="cancelled">Cancelled</option>
                                <option value="failed">Failed</option>
                              </select>
                            </label>

                            <label>
                              <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-300">
                                Message
                              </span>
                              <input
                                value={editSessionMessage}
                                onChange={(event) =>
                                  setEditSessionMessage(event.target.value)
                                }
                                className="w-full rounded-2xl border border-cyan-400/40 bg-black/70 px-4 py-3 text-sm text-white outline-none focus:border-cyan-300"
                                placeholder="Optional system message"
                              />
                            </label>
                          </div>

                          <label className="mt-4 block">
                            <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-300">
                              Session Note
                            </span>
                            <textarea
                              value={editSessionNote}
                              onChange={(event) =>
                                setEditSessionNote(event.target.value)
                              }
                              className="min-h-28 w-full rounded-2xl border border-cyan-400/40 bg-black/70 px-4 py-3 text-sm leading-6 text-white outline-none focus:border-cyan-300"
                              placeholder="Optional trainer note"
                            />
                          </label>

                          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                            <button
                              type="button"
                              onClick={() => saveSessionHistoryEdit(log)}
                              disabled={savingSessionHistoryId === log.id}
                              className="rounded-2xl bg-cyan-400 px-5 py-3 text-sm font-semibold uppercase text-black transition hover:bg-cyan-300 disabled:opacity-60"
                            >
                              {savingSessionHistoryId === log.id
                                ? "Saving..."
                                : "Save Session"}
                            </button>

                            <button
                              type="button"
                              onClick={cancelEditSessionHistory}
                              disabled={savingSessionHistoryId === log.id}
                              className="rounded-2xl border border-white/20 px-5 py-3 text-sm font-semibold uppercase text-white transition hover:bg-white/10 disabled:opacity-60"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                            <div>
                              <span
                                className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-wide ${getStatusClass(
                                  log.status,
                                )}`}
                              >
                                {log.status === "success" ? "Completed" : log.status}
                              </span>
                              <span className="ml-2"><SessionTypeBadge type={log.session_type} mode={log.session_mode} /></span>

                              <p className="mt-2 text-sm text-gray-400">
                                Staff: {log.trainer_name}
                              </p>
                            </div>

                            <div className="flex flex-col items-start gap-3 md:items-end">
                              <p className="text-sm text-gray-400">
                                {formatDateTime(log.created_at)}
                              </p>

                              {isAdmin ? (
                                <button
                                  type="button"
                                  onClick={() => startEditSessionHistory(log)}
                                  className="rounded-xl border border-cyan-400 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-cyan-300 transition hover:bg-cyan-400 hover:text-black"
                                >
                                  Edit Session
                                </button>
                              ) : null}
                            </div>
                          </div>

                          <p className="mt-3 text-sm text-gray-300">
                            Remaining After: {" "}
                            <span className="font-semibold text-yellow-400">
                              {log.remaining_after ?? "-"}
                            </span>
                          </p>

                          {log.message ? (
                            <p className="mt-2 text-sm text-gray-400">
                              {log.message}
                            </p>
                          ) : null}

                          {sessionText(log) ? (
                            <div className="mt-3 rounded-2xl border border-yellow-400/20 bg-yellow-400/10 p-3">
                              <p className="text-xs font-semibold uppercase tracking-widest text-yellow-400">
                                Session Note
                              </p>
                              <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-yellow-100">
                                {sessionText(log)}
                              </p>
                            </div>
                          ) : null}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <SessionHistoryFooter
              loaded={sessionHistory.length}
              total={history.total}
              loadingMore={history.loadingMore}
              error={history.error}
              onLoadMore={history.loadMore}
              onLoadAll={history.loadAll}
              onRetry={() => void history.reload(true)}
            />
          </section>

          </div>

          <div role="tabpanel" hidden={activeTab !== "package"}>
          <section
            id="package-renew-section"
            className={`mb-6 rounded-[2rem] border p-6 shadow-2xl backdrop-blur ${
              renewPackageMode
                ? "border-green-400/60 bg-green-400/10"
                : "border-yellow-500/30 bg-white/[0.07]"
            }`}
          >
            <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-yellow-400">
                  Package Management
                </p>

                <h2 className="mt-2 text-2xl font-semibold">
                  Renew / Add Sessions
                </h2>

                <p className="mt-2 text-sm font-normal text-gray-400">
                  Renew package adds sessions on top of the client&apos;s
                  current remaining sessions. It keeps used sessions the same.
                </p>
              </div>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setRenewPackageMode(true)}
                  className="rounded-xl bg-green-400 px-4 py-2 text-xs font-semibold uppercase text-black transition hover:bg-green-300"
                >
                  Renew Package
                </button>
              )}
            </div>

            <div className="mt-5 grid gap-5 lg:grid-cols-[0.8fr_1.2fr]">
              <form
                onSubmit={saveUploadedPurchaseType}
                className="rounded-3xl border border-yellow-400/25 bg-black/40 p-5"
              >
                <p className="text-xs font-semibold uppercase tracking-widest text-yellow-300">
                  From Uploaded Data
                </p>

                <h3 className="mt-2 text-xl font-semibold text-white">
                  Save As New / Renew
                </h3>

                <p className="mt-2 text-sm font-normal text-gray-400">
                  Use this to mark the uploaded purchase record as New or Renew.
                  This does not add sessions.
                </p>

                <label className="mt-5 block">
                  <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-yellow-300">
                    Uploaded Purchase Type
                  </span>

                  <select
                    value={uploadedPurchaseType}
                    onChange={(event) =>
                      setUploadedPurchaseType(event.target.value)
                    }
                    disabled={!allowPackageEdit}
                    className="w-full rounded-2xl border border-yellow-400 bg-white px-4 py-3 text-sm font-normal text-black outline-none focus:border-yellow-300 disabled:opacity-70"
                  >
                    <option value="" className="bg-white text-black">
                      Select New or Renew
                    </option>
                    <option value="new" className="bg-white text-black">
                      New
                    </option>
                    <option value="renew" className="bg-white text-black">
                      Renew
                    </option>
                  </select>
                </label>

                {allowPackageEdit && (
                  <button
                    type="submit"
                    disabled={savingUploadedPurchaseType}
                    className="mt-5 rounded-2xl bg-yellow-400 px-5 py-3 text-sm font-semibold uppercase text-black transition hover:bg-yellow-300 disabled:opacity-60"
                  >
                    {savingUploadedPurchaseType
                      ? "Saving..."
                      : "Save Uploaded Type"}
                  </button>
                )}
              </form>

              <form
                onSubmit={saveNewRenewPackage}
                className="rounded-3xl border border-green-400/25 bg-black/40 p-5"
              >
                <p className="text-xs font-semibold uppercase tracking-widest text-green-300">
                  Renew Package
                </p>

                <h3 className="mt-2 text-xl font-semibold text-white">
                  Add Sessions to Current Package
                </h3>

                <p className="mt-2 text-sm font-normal text-gray-400">
                  This adds sessions to the current package and records a renew
                  purchase.
                </p>

                <div className="mt-5 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  <label>
                    <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400">
                      Package Name
                    </span>
                    <input
                      value={packageName}
                      onChange={(event) => setPackageName(event.target.value)}
                      disabled={!allowPackageEdit}
                      className="w-full rounded-2xl border border-yellow-500/30 bg-black/60 px-4 py-3 text-sm font-normal text-white outline-none focus:border-yellow-400 disabled:opacity-70"
                      placeholder="Example: 10 Session Package"
                    />
                  </label>

                {client.session_mode === "mix" ? (
                  <div className="grid grid-cols-2 gap-3">
                    {([["split.online", renewOnline, setRenewOnline], ["split.offline", renewOffline, setRenewOffline]] as const).map(([label, value, change]) => (
                      <label key={label} className="text-sm font-semibold text-green-200">{t(label)}
                        <input type="number" min="0" step="1" value={value} onChange={(event) => change(event.target.value)} disabled={!allowPackageEdit} className="mt-2 w-full rounded-2xl border border-green-400/50 bg-black/60 px-4 py-3 text-base font-normal text-white outline-none focus:border-green-300 disabled:opacity-70" />
                      </label>
                    ))}
                    <p className="col-span-2 text-sm text-zinc-300">{t("split.total", { count: Number(renewOnline || 0) + Number(renewOffline || 0) })}</p>
                  </div>
                ) : (
                  <label>
                    <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-green-300">
                      Sessions to Add
                    </span>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={packageTotalSessions}
                      onChange={(event) =>
                        setPackageTotalSessions(event.target.value)
                      }
                      disabled={!allowPackageEdit}
                      className="w-full rounded-2xl border border-green-400/50 bg-black/60 px-4 py-3 text-sm font-normal text-white outline-none focus:border-green-300 disabled:opacity-70"
                      placeholder="Example: 10"
                    />
                  </label>
                )}

                  <label>
                    <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400">
                      Package Value
                    </span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={packageValue}
                      onChange={(event) => setPackageValue(event.target.value)}
                      disabled={!allowPackageEdit}
                      className="w-full rounded-2xl border border-yellow-500/30 bg-black/60 px-4 py-3 text-sm font-normal text-white outline-none focus:border-yellow-400 disabled:opacity-70"
                    />
                  </label>

                  <label>
                    <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400">
                      Amount Paid
                    </span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={packageAmountPaid}
                      onChange={(event) =>
                        setPackageAmountPaid(event.target.value)
                      }
                      disabled={!allowPackageEdit}
                      className="w-full rounded-2xl border border-yellow-500/30 bg-black/60 px-4 py-3 text-sm font-normal text-white outline-none focus:border-yellow-400 disabled:opacity-70"
                      placeholder="Leave blank if fully paid"
                    />
                  </label>

                  <AccountSelect
                    accounts={cadAccounts}
                    value={renewAccountId}
                    onChange={setRenewAccountId}
                    disabled={!allowPackageEdit}
                  />

                  <label>
                    <span className="mb-2 block text-sm font-semibold text-yellow-200">Ngày mua / Purchase date</span>
                    <input
                      type="date"
                      required
                      max={businessDate()}
                      value={purchaseDate}
                      onChange={(event) => setPurchaseDate(event.target.value)}
                      disabled={!allowPackageEdit}
                      className="w-full rounded-2xl border border-yellow-400 bg-black/60 px-4 py-3 text-base font-normal text-white outline-none focus:border-yellow-300 disabled:opacity-70"
                    />
                  </label>

                  <label>
                    <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400">
                      Start Date
                    </span>
                    <input
                      type="date"
                      value={packageStartDate}
                      onChange={(event) =>
                        setPackageStartDate(event.target.value)
                      }
                      disabled={!allowPackageEdit}
                      className="w-full rounded-2xl border border-yellow-500/30 bg-black/60 px-4 py-3 text-sm font-normal text-white outline-none focus:border-yellow-400 disabled:opacity-70"
                    />
                  </label>

                  <div className="md:col-span-2"><TermPicker term={renewTerm} date={packageExpireDate} min={packageStartDate} onChange={(next, value) => { setRenewTerm(next); setPackageExpireDate(value); }} /></div>
                </div>

                {allowPackageEdit && (
                  <button
                    type="submit"
                    disabled={savingPackage}
                    className="mt-5 rounded-2xl bg-green-400 px-5 py-3 text-sm font-semibold uppercase text-black transition hover:bg-green-300 disabled:opacity-60"
                  >
                    {savingPackage ? "Saving..." : "Add Renew Sessions"}
                  </button>
                )}
              </form>
            </div>
          </section>

          {purchaseHistory.length > 0 ? (
            <section className="mb-6 rounded-[2rem] border border-yellow-500/30 bg-white/[0.07] p-6 shadow-2xl backdrop-blur">
              <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-widest text-yellow-400">
                    Purchase History
                  </p>
                  <h2 className="mt-1 text-2xl font-semibold">
                    New / Renew Purchases Only
                  </h2>
                </div>

                <p className="text-sm text-gray-400">
                  Debt-only records are hidden here and shown in Debt History.
                </p>
              </div>

              <div className="mt-5 space-y-3">
                {purchaseHistory.map((purchase) => (
                  <div
                    key={purchase.id}
                    className="grid gap-3 rounded-2xl border border-white/10 bg-black/40 p-4 md:grid-cols-[1.2fr_0.7fr_0.7fr_0.8fr_0.8fr_0.8fr]"
                  >
                    <div>
                      <p className="font-semibold text-white">
                        {purchase.plan_name || "Package Purchase"}
                      </p>
                      <p className="mt-1 text-xs text-gray-400">
                        {formatDate(purchase.created_at)}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                        Type
                      </p>
                      <p className="mt-1 text-sm text-yellow-300">
                        {getPurchaseTypeLabel(purchase.purchase_type)}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                        Sessions
                      </p>
                      <p className="mt-1 text-sm text-cyan-300">
                        {purchase.session_count ?? "-"}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                        Price
                      </p>
                      <p className="mt-1 text-sm text-green-300">
                        {formatMoney(purchase.price)}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                        Paid
                      </p>
                      <p className="mt-1 text-sm text-green-300">
                        {formatMoney(purchase.amount_paid)}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                        Balance
                      </p>
                      <p className="mt-1 text-sm text-red-300">
                        {formatMoney(purchase.balance_due)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          </div>

          <div role="tabpanel" hidden={activeTab !== "debt"}>
          <section
            id="debt-section"
            className="mb-6 rounded-[2rem] border border-red-500/30 bg-red-500/10 p-6 shadow-2xl backdrop-blur"
          >
            <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-red-300">
                  Debt Tools
                </p>
                <h2 className="mt-2 text-2xl font-semibold text-white">
                  Add Debt / Fix Existing Debt / Add Payment / Complete Debt
                </h2>

                <p className="mt-2 text-sm font-normal text-gray-300">
                  Add debt when a client owes money. Use Add Payment when money
                  is collected. Complete Debt records the full remaining balance
                  as paid and adds the payment to Revenue.
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-red-400/30 bg-red-400/10 px-4 py-3">
                  <p className="text-xs font-semibold uppercase tracking-widest text-gray-300">
                    Active Debt
                  </p>
                  <p className="mt-1 text-xl font-semibold text-red-300">
                    {formatMoney(totalClientDebt)}
                  </p>
                </div>

                <div className="rounded-2xl border border-green-400/30 bg-green-400/10 px-4 py-3">
                  <p className="text-xs font-semibold uppercase tracking-widest text-gray-300">
                    Completed Debt
                  </p>
                  <p className="mt-1 text-xl font-semibold text-green-300">
                    {formatMoney(totalCompletedDebt)}
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-5 grid gap-5 xl:grid-cols-[0.95fr_1.45fr]">
              <form
                onSubmit={addDebtRecord}
                className="rounded-3xl border border-red-400/30 bg-black/40 p-5"
              >
                <p className="text-xs font-semibold uppercase tracking-widest text-red-300">
                  Action 1
                </p>

                <h3 className="mt-1 text-xl font-semibold text-white">
                  Add Debt
                </h3>

                <p className="mt-2 text-sm font-normal text-gray-400">
                  Creates a new debt record only. This does not add income until
                  a payment is recorded.
                </p>

                <div className="mt-5 grid gap-4">
                  <label>
                    <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-300">
                      Debt Amount
                    </span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={newDebtAmount}
                      onChange={(event) => setNewDebtAmount(event.target.value)}
                      disabled={!allowDebtEdit}
                      placeholder="Example: 300"
                      className="w-full rounded-2xl border border-red-400/40 bg-black/70 px-4 py-3 text-sm font-normal text-white outline-none focus:border-yellow-400 disabled:opacity-70"
                    />
                  </label>

                  <label>
                    <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-300">
                      Deadline
                    </span>
                    <input
                      type="date"
                      value={newDebtDeadline}
                      onChange={(event) => setNewDebtDeadline(event.target.value)}
                      disabled={!allowDebtEdit}
                      className="w-full rounded-2xl border border-red-400/40 bg-black/70 px-4 py-3 text-sm font-normal text-white outline-none focus:border-yellow-400 disabled:opacity-70"
                    />
                  </label>

                  <label>
                    <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-300">
                      Note / Debt Name
                    </span>
                    <input
                      value={newDebtNote}
                      onChange={(event) => setNewDebtNote(event.target.value)}
                      disabled={!allowDebtEdit}
                      placeholder="Example: Old package debt"
                      className="w-full rounded-2xl border border-red-400/40 bg-black/70 px-4 py-3 text-sm font-normal text-white outline-none focus:border-yellow-400 disabled:opacity-70"
                    />
                  </label>
                </div>

                {allowDebtEdit && (
                  <button
                    type="submit"
                    disabled={addingDebt}
                    className="mt-5 w-full rounded-2xl bg-red-400 px-5 py-3 text-sm font-semibold uppercase text-black transition hover:bg-red-300 disabled:opacity-60"
                  >
                    {addingDebt ? "Adding..." : "Add Debt"}
                  </button>
                )}
              </form>

              <div className="rounded-3xl border border-red-400/30 bg-black/45 p-5">
                <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-widest text-red-300">
                      Actions 2 / 3 / 4
                    </p>
                    <h3 className="mt-1 text-lg font-semibold text-white">
                      Active Debt Records
                    </h3>
                    <p className="mt-1 text-sm text-gray-400">
                      Fix existing debt for corrections. Add payment or complete
                      debt when money is actually collected.
                    </p>
                  </div>

                  <span
                    className={`w-fit rounded-full border px-4 py-2 text-xs font-semibold uppercase tracking-wide ${debtNotice.className}`}
                  >
                    {debtNotice.label}
                  </span>
                </div>

                {activeDebtPurchases.length === 0 ? (
                  <p className="mt-4 rounded-2xl border border-white/10 bg-black/40 p-4 text-sm text-gray-400">
                    No active debt records.
                  </p>
                ) : (
                  <div className="mt-4 space-y-4">
                    {activeDebtPurchases.map((purchase) => {
                      const currentBalance = Number(purchase.balance_due || 0);
                      const paymentAmountValue =
                        debtPaymentAmounts[purchase.id] ?? String(currentBalance);
                      const paymentDateValue =
                        debtPaymentDates[purchase.id] || getTodayInputDate();
                      const isSelectedForFix = selectedDebtFixId === purchase.id;

                      return (
                        <div
                          key={purchase.id}
                          className={`rounded-3xl border p-5 ${
                            isSelectedForFix
                              ? "border-yellow-400/60 bg-yellow-400/10"
                              : "border-red-400/25 bg-red-400/10"
                          }`}
                        >
                          <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr_0.8fr]">
                            <div>
                              <p className="text-xs font-semibold uppercase tracking-widest text-red-300">
                                Debt Record
                              </p>

                              <h4 className="mt-2 text-xl font-semibold text-white">
                                {purchase.plan_name || "Manual Debt"}
                              </h4>

                              <p className="mt-2 text-xs text-gray-400">
                                Added {formatDate(purchase.created_at)}
                              </p>

                              <p className="mt-2 text-sm text-gray-300">
                                Deadline:{" "}
                                <span className="text-yellow-300">
                                  {formatDate(purchase.debt_deadline)}
                                </span>
                              </p>
                            </div>

                            <div className="rounded-2xl border border-red-400/20 bg-black/40 p-4">
                              <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                                Current Debt
                              </p>
                              <p className="mt-2 text-3xl font-semibold text-red-300">
                                {formatMoney(currentBalance)}
                              </p>
                            </div>

                            <div className="rounded-2xl border border-green-400/20 bg-green-400/10 p-4">
                              <p className="text-xs font-semibold uppercase tracking-widest text-gray-300">
                                Paid So Far
                              </p>
                              <p className="mt-2 text-3xl font-semibold text-green-300">
                                {formatMoney(purchase.amount_paid)}
                              </p>
                            </div>
                          </div>

                          {allowDebtEdit && (
                            <div className="mt-5 grid gap-4 rounded-3xl border border-white/10 bg-black/45 p-5 lg:grid-cols-[1fr_1fr_auto_auto_auto]">
                              <label>
                                <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-300">
                                  Payment Amount
                                </span>
                                <input
                                  type="number"
                                  min="0"
                                  max={currentBalance}
                                  step="0.01"
                                  value={paymentAmountValue}
                                  onChange={(event) =>
                                    setDebtPaymentAmounts((current) => ({
                                      ...current,
                                      [purchase.id]: event.target.value,
                                    }))
                                  }
                                  className="w-full rounded-2xl border border-green-400/35 bg-black/70 px-4 py-3 text-sm font-normal text-white outline-none focus:border-green-300"
                                />
                              </label>

                              <label>
                                <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-300">
                                  Payment Date
                                </span>
                                <input
                                  type="date"
                                  value={paymentDateValue}
                                  onChange={(event) =>
                                    setDebtPaymentDates((current) => ({
                                      ...current,
                                      [purchase.id]: event.target.value,
                                    }))
                                  }
                                  className="w-full rounded-2xl border border-green-400/35 bg-black/70 px-4 py-3 text-sm font-normal text-white outline-none focus:border-green-300"
                                />
                              </label>

                              <AccountSelect
                                accounts={cadAccounts}
                                value={debtPayAccounts[purchase.id] || ""}
                                onChange={(value) =>
                                  setDebtPayAccounts((current) => ({
                                    ...current,
                                    [purchase.id]: value,
                                  }))
                                }
                              />

                              <div className="flex items-end">
                                <button
                                  type="button"
                                  onClick={() => completeDebtRecord(purchase)}
                                  disabled={completingDebtId === purchase.id}
                                  className="w-full rounded-2xl bg-green-400 px-4 py-3 text-sm font-semibold uppercase text-black transition hover:bg-green-300 disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  {completingDebtId === purchase.id
                                    ? "Recording..."
                                    : "Add Payment"}
                                </button>
                              </div>

                              <div className="flex items-end">
                                <button
                                  type="button"
                                  onClick={() =>
                                    completeDebtRecord(purchase, currentBalance)
                                  }
                                  disabled={completingDebtId === purchase.id}
                                  className="w-full rounded-2xl bg-yellow-400 px-4 py-3 text-sm font-semibold uppercase text-black transition hover:bg-yellow-300 disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  Complete Debt
                                </button>
                              </div>

                              <div className="flex items-end">
                                <button
                                  type="button"
                                  onClick={() => startFixExistingDebt(purchase)}
                                  className="w-full rounded-2xl border border-cyan-400 px-4 py-3 text-sm font-semibold uppercase text-cyan-300 transition hover:bg-cyan-400 hover:text-black"
                                >
                                  Fix Existing
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <form
              id="debt-fix-section"
              onSubmit={saveDebtDetails}
              className="mt-5 rounded-3xl border border-cyan-400/25 bg-cyan-400/10 p-5"
            >
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-widest text-cyan-300">
                    Action 5
                  </p>
                  <h3 className="mt-1 text-lg font-semibold text-white">
                    Fix Existing Debt
                  </h3>
                  <p className="mt-2 text-sm leading-6 text-gray-300">
                    Select a debt record above, then correct the amount or
                    deadline here. Lowering the amount can be counted as a debt
                    payment and added to Revenue.
                  </p>
                </div>

                <div className="rounded-2xl border border-cyan-400/25 bg-black/40 px-4 py-3">
                  <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                    Selected
                  </p>
                  <p className="mt-1 text-sm font-semibold text-cyan-300">
                    {selectedDebtFixPurchase?.plan_name || "First active debt"}
                  </p>
                </div>
              </div>

              <div className="mt-5 grid gap-4 md:grid-cols-3">
                <label>
                  <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-300">
                    New Debt Amount
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={debtAmount}
                    onChange={(event) => setDebtAmount(event.target.value)}
                    disabled={!allowDebtEdit}
                    placeholder="0"
                    className="w-full rounded-2xl border border-cyan-400/40 bg-black/70 px-4 py-3 text-sm font-normal text-white outline-none focus:border-yellow-400 disabled:opacity-70"
                  />
                </label>

                <label>
                  <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-300">
                    New Deadline
                  </span>
                  <input
                    type="date"
                    value={debtDeadline}
                    onChange={(event) => setDebtDeadline(event.target.value)}
                    disabled={!allowDebtEdit}
                    className="w-full rounded-2xl border border-cyan-400/40 bg-black/70 px-4 py-3 text-sm font-normal text-white outline-none focus:border-yellow-400 disabled:opacity-70"
                  />
                </label>

                <div className="rounded-2xl border border-red-400/30 bg-black/40 p-4">
                  <p className="text-xs font-semibold uppercase tracking-widest text-gray-300">
                    Current Deadline
                  </p>
                  <p className="mt-2 text-sm font-normal text-white">
                    {formatDate(selectedDebtFixPurchase?.debt_deadline || null)}
                  </p>
                  <p className="mt-2 text-xs font-normal text-gray-400">
                    Active debt notices appear when due within 7 days or overdue.
                  </p>
                </div>
              </div>

              {allowDebtEdit && (
                <div className="mt-5 rounded-3xl border border-yellow-400/25 bg-yellow-400/10 p-5">
                  <div className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr_0.9fr]">
                    <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-white/10 bg-black/40 p-4">
                      <input
                        type="checkbox"
                        checked={debtFixAddsRevenue}
                        onChange={(event) =>
                          setDebtFixAddsRevenue(event.target.checked)
                        }
                        className="mt-1 h-4 w-4 accent-yellow-400"
                      />

                      <span>
                        <span className="block text-xs font-semibold uppercase tracking-widest text-yellow-300">
                          Add Debt Reduction to Revenue
                        </span>
                        <span className="mt-2 block text-sm leading-6 text-gray-300">
                          When the new debt amount is lower than the current
                          debt, the difference will be recorded as income.
                        </span>
                      </span>
                    </label>

                    <label>
                      <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-300">
                        Revenue Date
                      </span>
                      <input
                        type="date"
                        value={debtFixRevenueDate}
                        onChange={(event) =>
                          setDebtFixRevenueDate(event.target.value)
                        }
                        disabled={!debtFixAddsRevenue}
                        className="w-full rounded-2xl border border-yellow-400/35 bg-black/70 px-4 py-3 text-sm font-normal text-white outline-none focus:border-yellow-400 disabled:opacity-50"
                      />
                    </label>

                    <AccountSelect
                      accounts={cadAccounts}
                      value={debtFixAccountId}
                      onChange={setDebtFixAccountId}
                      disabled={!debtFixAddsRevenue}
                    />

                    <div className="rounded-2xl border border-green-400/25 bg-green-400/10 p-4">
                      <p className="text-xs font-semibold uppercase tracking-widest text-green-300">
                        Revenue Preview
                      </p>
                      <p className="mt-2 text-2xl font-semibold text-green-300">
                        {formatMoney(
                          debtFixWillAddRevenue ? debtFixRevenueAmount : 0,
                        )}
                      </p>
                      <p className="mt-2 text-xs text-gray-400">
                        Old debt {formatMoney(currentDebtBalanceForFix)} → new
                        debt{" "}
                        {formatMoney(
                          Number.isNaN(nextDebtBalanceForFix)
                            ? 0
                            : nextDebtBalanceForFix,
                        )}
                      </p>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={savingDebt}
                    className="mt-5 rounded-2xl bg-yellow-400 px-5 py-3 text-sm font-semibold uppercase text-black transition hover:bg-yellow-300 disabled:opacity-60"
                  >
                    {savingDebt
                      ? "Saving..."
                      : debtFixWillAddRevenue
                        ? "Save Debt + Add Revenue"
                        : "Save Debt Fix"}
                  </button>
                </div>
              )}
            </form>

            <div className="mt-5 rounded-3xl border border-green-400/20 bg-green-400/10 p-5">
              <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-widest text-green-300">
                    Debt History
                  </p>
                  <h3 className="mt-1 text-lg font-semibold text-white">
                    Completed Debt Records
                  </h3>
                </div>

                <p className="text-sm font-semibold text-green-300">
                  Total Completed: {formatMoney(totalCompletedDebt)}
                </p>
              </div>

              {completedDebtPurchases.length === 0 ? (
                <p className="mt-3 rounded-2xl border border-white/10 bg-black/40 p-4 text-sm text-gray-400">
                  No completed debt records yet.
                </p>
              ) : (
                <div className="mt-4 space-y-2">
                  {completedDebtPurchases.map((purchase) => (
                    <div
                      key={purchase.id}
                      className="grid gap-3 rounded-2xl border border-green-400/20 bg-black/35 p-4 md:grid-cols-[1fr_auto_auto]"
                    >
                      <div>
                        <p className="font-semibold text-white">
                          {purchase.plan_name || "Completed Debt"}
                        </p>
                        <p className="mt-1 text-xs text-gray-400">
                          Original deadline {formatDate(purchase.debt_deadline)}
                        </p>
                      </div>

                      <div className="text-left md:text-right">
                        <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                          Paid Amount
                        </p>
                        <p className="mt-1 text-lg font-semibold text-green-300">
                          {formatMoney(purchase.amount_paid)}
                        </p>
                      </div>

                      <div className="text-left md:text-right">
                        <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                          Balance
                        </p>
                        <p className="mt-1 text-sm font-semibold text-green-300">
                          Complete
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          </div>

          <div role="tabpanel" hidden={activeTab !== "staff"}>
          <section
            id="sales-person-section"
            className="mb-6 rounded-[2rem] border border-yellow-500/30 bg-white/[0.07] p-6 shadow-2xl backdrop-blur"
          >
            <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-yellow-400">
                  Sale Person
                </p>

                <h2 className="mt-2 text-2xl font-semibold text-white">
                  Assigned Staff
                </h2>

                <p className="mt-2 text-sm font-normal text-gray-400">
                  Choose from trainers and nutrition coaches. This name will
                  show on the client table.
                </p>
              </div>

              <div className="rounded-2xl border border-yellow-400/20 bg-black/40 px-4 py-3">
                <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                  Current
                </p>
                <p className="mt-1 text-sm font-semibold text-yellow-300">
                  {selectedSalesPerson?.full_name || "Not assigned"}
                </p>
              </div>
            </div>

            <form
              onSubmit={saveSalesPerson}
              className="mt-5 grid gap-4 md:grid-cols-[1fr_auto]"
            >
              <select
                value={selectedSalesPersonId}
                onChange={(event) =>
                  setSelectedSalesPersonId(event.target.value)
                }
                disabled={!allowBasicInfoEdit}
                className="w-full rounded-2xl border border-yellow-500/30 bg-white px-4 py-3 text-sm font-normal text-black outline-none focus:border-yellow-400 disabled:opacity-70"
              >
                <option value="">No sale person</option>

                {salesPeople.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.full_name || "Unnamed Staff"}{" "}
                    {person.role === "nutrition_coach"
                      ? "(Nutrition Coach)"
                      : "(Trainer)"}
                  </option>
                ))}
              </select>

              {allowBasicInfoEdit && (
                <button
                  type="submit"
                  disabled={savingSalesPerson}
                  className="rounded-2xl bg-yellow-400 px-5 py-3 text-sm font-semibold uppercase text-black transition hover:bg-yellow-300 disabled:opacity-60"
                >
                  {savingSalesPerson ? "Saving..." : "Save Sale Person"}
                </button>
              )}
            </form>
          </section>

          <section
            id="staff-assignment-section"
            className="mb-6 rounded-[2rem] border border-purple-500/30 bg-purple-500/10 p-6 shadow-2xl backdrop-blur"
          >
            <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-purple-300">
                  Staff Assignment
                </p>

                <h2 className="mt-2 text-2xl font-semibold text-white">
                  Assign Personal Trainer & Nutrition Coach
                </h2>

                <p className="mt-2 text-sm font-normal text-gray-300">
                  This controls who is responsible for training and nutrition
                  support. Staff will see these names in Client Management.
                </p>
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-2xl border border-purple-400/20 bg-black/40 px-4 py-3">
                  <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                    Current PT
                  </p>
                  <p className="mt-1 text-sm font-semibold text-purple-300">
                    {selectedTrainer?.full_name || "Not assigned"}
                  </p>
                </div>

                <div className="rounded-2xl border border-green-400/20 bg-black/40 px-4 py-3">
                  <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                    Current NC
                  </p>
                  <p className="mt-1 text-sm font-semibold text-green-300">
                    {selectedNutritionCoach?.full_name || "Not assigned"}
                  </p>
                </div>
              </div>
            </div>

            <form
              onSubmit={saveStaffAssignment}
              className="mt-5 grid gap-4 md:grid-cols-2"
            >
              <label>
                <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-purple-300">
                  Personal Trainer
                </span>

                <select
                  value={selectedTrainerId}
                  onChange={(event) => setSelectedTrainerId(event.target.value)}
                  disabled={!allowBasicInfoEdit}
                  className="w-full rounded-2xl border border-purple-400 bg-white px-4 py-3 text-sm font-normal text-black outline-none focus:border-purple-300 disabled:opacity-70"
                >
                  <option value="">No personal trainer</option>

                  {trainerOptions.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.full_name || "Unnamed Trainer"}{person.role === "nutrition_coach" ? " · Nutrition Coach" : ""}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-green-300">
                  Nutrition Coach
                </span>

                <select
                  value={selectedNutritionCoachId}
                  onChange={(event) =>
                    setSelectedNutritionCoachId(event.target.value)
                  }
                  disabled={!allowBasicInfoEdit}
                  className="w-full rounded-2xl border border-green-400 bg-white px-4 py-3 text-sm font-normal text-black outline-none focus:border-green-300 disabled:opacity-70"
                >
                  <option value="">No nutrition coach</option>

                  {nutritionCoachOptions.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.full_name || "Unnamed Nutrition Coach"}
                    </option>
                  ))}
                </select>
              </label>

              {allowBasicInfoEdit && (
                <div className="md:col-span-2">
                  <button
                    type="submit"
                    disabled={savingStaffAssignment}
                    className="rounded-2xl bg-purple-400 px-5 py-3 text-sm font-semibold uppercase text-black transition hover:bg-purple-300 disabled:opacity-60"
                  >
                    {savingStaffAssignment
                      ? "Saving..."
                      : "Save PT / NC Assignment"}
                  </button>
                </div>
              )}
            </form>

            <ClientSessionMode
              key={client.session_mode || "none"}
              value={client.session_mode}
              canEdit={userRole === "admin" || userRole === "manager"}
              onSave={(mode) => checkedClientUpdate({ session_mode: mode })}
              onSaved={fetchClientDetail}
            />
          </section>

          </div>

        </div>
      </div>
    </main>
  );
}

export default function AdminClientDetailPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-black p-6 text-white">
          <div className="min-h-screen rounded-[2rem] bg-[radial-gradient(circle_at_top_left,_rgba(250,180,20,0.18),_transparent_35%),linear-gradient(135deg,_#050505,_#111111_45%,_#050505)] p-6">
            <p className="text-sm font-semibold text-yellow-400">
              Loading client detail...
            </p>
          </div>
        </main>
      }
    >
      <AdminClientDetailPageContent />
    </Suspense>
  );
}