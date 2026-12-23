"use client";
import { currentPackage as selectCurrentPackage } from "@/lib/businessTime";

import { FormEvent, useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { useRouter } from "next/navigation";
import Link from "next/link";
import FXABrandLogo from "@/components/FXABrandLogo";
import QRCode from "qrcode";
import { getCurrentUserRole } from "../../lib/checkUserRole";
import { useI18n, type MessageKey } from "@/lib/i18n";

type ClientData = {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  qr_token: string | null;
  status: string | null;
  session_packages: {
    total_sessions: number | null;
    used_sessions: number | null;
    remaining_sessions: number | null;
    status: string | null;
    created_at?: string | null;
    expires_at?: string | null;
  }[];
};

type HomeHistoryRow = {
  id: string;
  session_type: string | null;
  status: string;
  session_topic: string | null;
  created_at: string;
  trainer_name: string;
};

const CHECKIN_SNOOZE_KEY = "fxa-checkin-snooze";
const CHECKIN_SNOOZE_DAYS = 3;
const CHECKIN_MAX_SNOOZES = 2;

type CheckinSnooze = { until: number; count: number };

function readCheckinSnooze(): CheckinSnooze {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(CHECKIN_SNOOZE_KEY) || "null") as CheckinSnooze | null;
    if (parsed && typeof parsed.until === "number" && typeof parsed.count === "number") return parsed;
  } catch {
    /* Ignore broken or blocked storage. */
  }
  return { until: 0, count: 0 };
}

const STATUS_KEYS: Record<string, MessageKey> = {
  active: "status.active",
  inactive: "status.inactive",
  pending: "status.pending",
  booked: "status.booked",
  completed: "status.completed",
  cancelled: "status.cancelled",
  success: "status.success",
  no_show: "status.no_show",
  late_cancel: "status.late_cancel",
};

type UpcomingBooking = {
  id: string;
  trainer_id: string | null;
  starts_at: string;
  ends_at: string;
  status: string;
  notes: string | null;
  trainer_name: string;
};

type TrainerProfile = {
  id: string;
  full_name: string | null;
};

function getFirstName(fullName: string) {
  return fullName.trim().split(" ")[0] || "Client";
}

function getInitials(fullName: string) {
  return fullName
    .trim()
    .split(" ")
    .map((name) => name[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

function getSessionBarWidth(used: number | null, total: number | null) {
  if (!total || total === 0) return 0;

  return Math.min(100, Math.round(((used ?? 0) / total) * 100));
}

function getSessionTextClass(value: number | null | undefined) {
  const cleanValue = Number(value ?? 0);

  if (cleanValue <= 0) return "text-rose-400";
  if (cleanValue <= 3) return "text-amber-400";

  return "text-emerald-400";
}

function getPackageCompliment(usedPct: number) {
  if (usedPct >= 100) {
    return {
      title: "Package completed!",
      message: "Amazing work. You showed up and finished strong.",
      emoji: "🏆",
    };
  }

  if (usedPct >= 90) {
    return {
      title: "Almost there!",
      message: "You are close to finishing this package. Finish strong.",
      emoji: "🔥",
    };
  }

  if (usedPct >= 70) {
    return {
      title: "Strong progress!",
      message: "You are deep in the process now. Keep the discipline going.",
      emoji: "💪",
    };
  }

  if (usedPct >= 50) {
    return {
      title: "Halfway there!",
      message: "Great job. You have completed half of your package.",
      emoji: "⭐",
    };
  }

  if (usedPct >= 30) {
    return {
      title: "Nice consistency!",
      message: "You are building a real routine. Keep showing up.",
      emoji: "👏",
    };
  }

  if (usedPct >= 20) {
    return {
      title: "Great start!",
      message: "Momentum is building. Small progress becomes big results.",
      emoji: "🚀",
    };
  }

  if (usedPct > 0) {
    return {
      title: "You started!",
      message: "The hardest part is starting. Keep going.",
      emoji: "✅",
    };
  }

  return {
    title: "Ready to begin",
    message: "Book your next session and start building momentum.",
    emoji: "⚡",
  };
}

function getStatusBadge(status: string | null) {
  if (status === "active" || status === "success" || status === "booked") {
    return {
      dot: "bg-emerald-400",
      pill: "border-emerald-400/25 bg-emerald-400/10 text-emerald-300",
    };
  }

  if (status === "inactive" || status === "failed" || status === "cancelled") {
    return {
      dot: "bg-rose-400",
      pill: "border-rose-400/25 bg-rose-400/10 text-rose-300",
    };
  }

  return {
    dot: "bg-amber-400",
    pill: "border-amber-400/25 bg-amber-400/10 text-amber-300",
  };
}

function StatusPill({ status }: { status: string | null }) {
  const { dot, pill } = getStatusBadge(status);
  const { t } = useI18n();
  const labelKey = STATUS_KEYS[String(status || "")];

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.15em] ${pill}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {labelKey ? t(labelKey) : status || t("status.unknown")}
    </span>
  );
}


function HomeIcon({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={className} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 10.5 12 3.75l8.25 6.75v8.25a1.5 1.5 0 0 1-1.5 1.5h-13.5a1.5 1.5 0 0 1-1.5-1.5V10.5Z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 20.25v-6h6v6" />
    </svg>
  );
}

function QrIcon({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={className} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 4h6v6H4V4Zm10 0h6v6h-6V4ZM4 14h6v6H4v-6Z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M14 14h2v2h-2v-2Zm4 0h2v2h-2v-2Zm-4 4h2v2h-2v-2Zm4 0h2v2h-2v-2Z" />
    </svg>
  );
}

function CalendarIcon({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={className} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3.75v3M17.25 3.75v3M4.5 8.25h15M5.25 5.25h13.5A1.5 1.5 0 0 1 20.25 6.75v12a1.5 1.5 0 0 1-1.5 1.5H5.25a1.5 1.5 0 0 1-1.5-1.5v-12a1.5 1.5 0 0 1 1.5-1.5Z" />
    </svg>
  );
}

function UserIcon({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={className} aria-hidden="true">
      <circle cx="12" cy="8.25" r="3.25" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 20c.7-4.1 3.1-6.15 7-6.15S18.3 15.9 19 20" />
    </svg>
  );
}

function HistoryIcon({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={className} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 4.5V9H9M12 7.5V12l3 2" />
    </svg>
  );
}

function CardIcon({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={className} aria-hidden="true">
      <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
      <path strokeLinecap="round" d="M3.5 10h17" />
    </svg>
  );
}

function ChevronRightIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="m9 5 7 7-7 7" />
    </svg>
  );
}


function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;

  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof (error as { message?: unknown }).message === "string"
  ) {
    return (error as { message: string }).message;
  }

  return String(error || "Unknown error");
}

async function compressProfilePhoto(file: File): Promise<Blob> {
  const maxDimension = 1200;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");

  if (!context) {
    throw new Error("Could not prepare your profile photo.");
  }

  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(
      1,
      maxDimension / Math.max(bitmap.width, bitmap.height),
    );
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
  } else {
    const objectUrl = URL.createObjectURL(file);

    try {
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const nextImage = new Image();
        nextImage.onload = () => resolve(nextImage);
        nextImage.onerror = () => reject(new Error("Could not read this image file."));
        nextImage.src = objectUrl;
      });

      const scale = Math.min(
        1,
        maxDimension / Math.max(image.naturalWidth, image.naturalHeight),
      );
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Could not compress your profile photo."));
      },
      "image/jpeg",
      0.82,
    );
  });
}

export default function ClientPortalPage() {
  const router = useRouter();
  const { t, date: formatDay, time: formatClock } = useI18n();
  const [homeSegment, setHomeSegment] = useState<"upcoming" | "history">("upcoming");
  const [homeHistory, setHomeHistory] = useState<HomeHistoryRow[]>([]);
  const [homeHistoryState, setHomeHistoryState] = useState<"idle" | "loading" | "error" | "ready">("idle");
  const [checkinSnooze, setCheckinSnooze] = useState<CheckinSnooze>({ until: 0, count: 0 });
  const [checkinHidden, setCheckinHidden] = useState(false);

  const [client, setClient] = useState<ClientData | null>(null);
  const [surveyStatus, setSurveyStatus] = useState<{
    eligible: boolean;
    points_balance: number;
  } | null>(null);
  const [upcomingBookings, setUpcomingBookings] = useState<UpcomingBooking[]>(
    []
  );
  const [qrCode, setQrCode] = useState("");
  const [showQrFullscreen, setShowQrFullscreen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [checkingRole, setCheckingRole] = useState(true);
  const [activeTab, setActiveTab] = useState<"home" | "qr" | "schedule" | "account">("home");

  const [clientPhotoPath, setClientPhotoPath] = useState("");
  const [clientPhotoUrl, setClientPhotoUrl] = useState("");
  const [profilePhotoFile, setProfilePhotoFile] = useState<File | null>(null);
  const [profilePhotoPreview, setProfilePhotoPreview] = useState("");
  const [uploadingProfilePhoto, setUploadingProfilePhoto] = useState(false);
  const [profilePhotoMessage, setProfilePhotoMessage] = useState("");

  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState("");
  const [passwordMessageType, setPasswordMessageType] = useState<
    "success" | "error" | ""
  >("");

  async function handleLogout() {
    await supabase.auth.signOut();
    router.push("/client/login");
  }

  function selectTab(tab: "home" | "qr" | "schedule" | "account") {
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function loadClientProfilePhoto(path: string | null | undefined) {
    const cleanPath = String(path || "").trim();
    setClientPhotoPath(cleanPath);

    if (!cleanPath) {
      setClientPhotoUrl("");
      return;
    }

    const { data, error } = await supabase.storage
      .from("profile-photos")
      .createSignedUrl(cleanPath, 60 * 60 * 24 * 7);

    if (error || !data?.signedUrl) {
      console.error("Could not load client profile photo:", error?.message);
      setClientPhotoUrl("");
      return;
    }

    const separator = data.signedUrl.includes("?") ? "&" : "?";
    setClientPhotoUrl(`${data.signedUrl}${separator}v=${Date.now()}`);
  }

  function clearProfilePhotoSelection() {
    if (profilePhotoPreview) {
      URL.revokeObjectURL(profilePhotoPreview);
    }

    setProfilePhotoFile(null);
    setProfilePhotoPreview("");
  }

  function handleProfilePhotoChange(file: File | null) {
    clearProfilePhotoSelection();
    setProfilePhotoMessage("");

    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setProfilePhotoMessage(t("client.photoNotImage"));
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      setProfilePhotoMessage(t("client.photoTooLarge"));
      return;
    }

    setProfilePhotoFile(file);
    setProfilePhotoPreview(URL.createObjectURL(file));
  }

  async function saveProfilePhoto() {
    if (!profilePhotoFile) return;

    setUploadingProfilePhoto(true);
    setProfilePhotoMessage("");

    try {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError || !user) {
        throw new Error(t("client.sessionExpired"));
      }

      const compressedPhoto = await compressProfilePhoto(profilePhotoFile);
      const photoPath = `${user.id}/avatar.jpg`;

      const { error: uploadError } = await supabase.storage
        .from("profile-photos")
        .upload(photoPath, compressedPhoto, {
          contentType: "image/jpeg",
          cacheControl: "3600",
          upsert: true,
        });

      if (uploadError) throw uploadError;

      const { error: pathError } = await supabase.rpc("set_own_profile_photo", {
        p_photo_path: photoPath,
      });

      if (pathError) {
        throw new Error(
          `${pathError.message}. Run the Client Profile Photo SQL migration in Supabase first.`,
        );
      }

      await loadClientProfilePhoto(photoPath);
      clearProfilePhotoSelection();
      setProfilePhotoMessage(t("client.photoSaved"));
    } catch (error) {
      setProfilePhotoMessage(getErrorMessage(error));
    } finally {
      setUploadingProfilePhoto(false);
    }
  }

  async function removeProfilePhoto() {
    if (!clientPhotoPath) return;

    setUploadingProfilePhoto(true);
    setProfilePhotoMessage("");

    try {
      const oldPath = clientPhotoPath;
      const { error: pathError } = await supabase.rpc("set_own_profile_photo", {
        p_photo_path: null,
      });

      if (pathError) throw pathError;

      const { error: removeError } = await supabase.storage
        .from("profile-photos")
        .remove([oldPath]);

      if (removeError) {
        console.warn("Profile photo path cleared but Storage cleanup failed:", removeError.message);
      }

      clearProfilePhotoSelection();
      setClientPhotoPath("");
      setClientPhotoUrl("");
      setProfilePhotoMessage(t("client.photoRemoved"));
    } catch (error) {
      setProfilePhotoMessage(getErrorMessage(error));
    } finally {
      setUploadingProfilePhoto(false);
    }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setPasswordMessage("");
    setPasswordMessageType("");

    const cleanPassword = newPassword.trim();
    const cleanConfirmPassword = confirmPassword.trim();

    if (cleanPassword.length < 8) {
      setPasswordMessage(t("client.passwordMin"));
      setPasswordMessageType("error");
      return;
    }

    if (cleanPassword !== cleanConfirmPassword) {
      setPasswordMessage(t("client.passwordMismatch"));
      setPasswordMessageType("error");
      return;
    }

    setSavingPassword(true);

    const { error } = await supabase.auth.updateUser({
      password: cleanPassword,
    });

    if (error) {
      setPasswordMessage(error.message);
      setPasswordMessageType("error");
      setSavingPassword(false);
      return;
    }

    setNewPassword("");
    setConfirmPassword("");
    setPasswordMessage(t("client.passwordSaved"));
    setPasswordMessageType("success");
    setSavingPassword(false);
  }

  async function fetchUpcomingBookings(clientId: string) {
    const { data: bookingData, error: bookingError } = await supabase
      .from("bookings")
      .select("id, trainer_id, starts_at, ends_at, status, notes")
      .eq("client_id", clientId)
      .eq("status", "booked")
      .gte("starts_at", new Date().toISOString())
      .order("starts_at", { ascending: true })
      .limit(3);

    if (bookingError) {
      console.log("Upcoming bookings error:", bookingError.message);
      setUpcomingBookings([]);
      return;
    }

    const rawBookings = (bookingData || []) as Omit<
      UpcomingBooking,
      "trainer_name"
    >[];

    const trainerIds = Array.from(
      new Set(
        rawBookings
          .map((booking) => booking.trainer_id)
          .filter((trainerId): trainerId is string => Boolean(trainerId))
      )
    );

    if (trainerIds.length === 0) {
      setUpcomingBookings(
        rawBookings.map((booking) => ({
          ...booking,
          trainer_name: "",
        }))
      );
      return;
    }

    const { data: trainerProfiles } = await supabase
      .from("profiles")
      .select("id, full_name")
      .in("id", trainerIds);

    const trainerMap = new Map(
      ((trainerProfiles || []) as TrainerProfile[]).map((profile) => [
        profile.id,
        profile.full_name || "",
      ])
    );

    setUpcomingBookings(
      rawBookings.map((booking) => ({
        ...booking,
        trainer_name:
          booking.trainer_id && trainerMap.get(booking.trainer_id)
            ? trainerMap.get(booking.trainer_id)!
            : "",
      }))
    );
  }

  async function loadHomeHistory() {
    setHomeHistoryState("loading");
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("No session");
      const response = await fetch("/api/client/training-records?limit=5", {
        headers: { Authorization: `Bearer ${session.access_token}` },
        cache: "no-store",
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || "Request failed");
      setHomeHistory(((result?.logs || []) as HomeHistoryRow[]).slice(0, 5));
      setHomeHistoryState("ready");
    } catch {
      setHomeHistoryState("error");
    }
  }

  function chooseHomeSegment(next: "upcoming" | "history") {
    setHomeSegment(next);
    if (next === "history" && homeHistoryState === "idle") void loadHomeHistory();
  }

  function snoozeCheckin() {
    const next = { until: Date.now() + CHECKIN_SNOOZE_DAYS * 86400000, count: checkinSnooze.count + 1 };
    setCheckinSnooze(next);
    setCheckinHidden(true);
    try {
      window.localStorage.setItem(CHECKIN_SNOOZE_KEY, JSON.stringify(next));
    } catch {
      /* Storage blocked: the card hides for this visit only. */
    }
  }

  async function fetchClientPortal() {
    setLoading(true);

    const { data: userData } = await supabase.auth.getUser();

    if (!userData.user) {
      router.push("/client/login");
      return;
    }

    const loginEmail = userData.user.email?.trim().toLowerCase() || "";

    const { data: clientData, error: clientError } = await supabase
      .from("clients")
      .select(
        `id, full_name, email, phone, qr_token, status,
        session_packages (total_sessions, used_sessions, remaining_sessions, status, created_at, expires_at)`
      )
      .or(`profile_id.eq.${userData.user.id},email.eq.${loginEmail}`)
      .limit(1)
      .maybeSingle();

    if (clientError || !clientData) {
      alert(t("client.noAccount"));
      await supabase.auth.signOut();
      router.push("/client/login");
      return;
    }

    const cleanClient = clientData as ClientData;
    setClient(cleanClient);

    if (cleanClient.qr_token) {
      const qrImage = await QRCode.toDataURL(cleanClient.qr_token, {
        errorCorrectionLevel: "H",
        margin: 2,
        width: 700,
      });

      setQrCode(qrImage);
    } else {
      setQrCode("");
    }

    const { data: profileData, error: profileError } = await supabase
      .from("profiles")
      .select("profile_photo_path")
      .eq("id", userData.user.id)
      .maybeSingle();

    if (profileError) {
      console.warn(
        "Could not load client profile photo. Run the Client Profile Photo SQL migration if the column is missing:",
        profileError.message,
      );
      setClientPhotoPath("");
      setClientPhotoUrl("");
    } else {
      await loadClientProfilePhoto(
        (profileData as { profile_photo_path?: string | null } | null)?.profile_photo_path,
      );
    }

    await fetchUpcomingBookings(cleanClient.id);

    // Survey invite + FxA points; stays hidden if the survey is unavailable.
    const { data: surveyData, error: surveyError } = await supabase.rpc("get_client_survey_status");
    const storedSnooze = readCheckinSnooze();
    setCheckinSnooze(storedSnooze);
    setCheckinHidden(storedSnooze.count <= CHECKIN_MAX_SNOOZES && Date.now() < storedSnooze.until);
    setSurveyStatus(
      surveyError || !surveyData
        ? null
        : (surveyData as { eligible: boolean; points_balance: number }),
    );

    setLoading(false);
  }

  useEffect(() => {
    async function protectClientPortal() {
      const { user, role } = await getCurrentUserRole();

      if (!user) {
        router.push("/client/login");
        return;
      }

      if (role !== "client") {
        if (role === "admin" || role === "manager") {
          router.push("/admin");
          return;
        }

        if (role === "trainer" || role === "nutrition_coach") {
          router.push("/trainer/scan");
          return;
        }

        await supabase.auth.signOut();
        router.push("/client/login");
        return;
      }

      setCheckingRole(false);
      await fetchClientPortal();
    }

    protectClientPortal();
  }, [router]);

  if (checkingRole || loading || !client) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#080808]">
        <style jsx global>{`
          @keyframes spin-slow {
            to {
              transform: rotate(360deg);
            }
          }

          .spin-slow {
            animation: spin-slow 2s linear infinite;
          }
        `}</style>

        <div className="flex flex-col items-center gap-5 text-center">
          <div className="relative h-14 w-14">
            <div className="absolute inset-0 rounded-full border-2 border-yellow-400/20" />
            <div className="spin-slow absolute inset-0 rounded-full border-t-2 border-yellow-400" />
          </div>

          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.3em] text-yellow-400">
              FXA FITNESS
            </p>

            <p className="mt-1.5 text-sm text-gray-400">
              {checkingRole ? t("client.verifying") : t("client.loadingPortal")}
            </p>
          </div>
        </div>
      </main>
    );
  }

  const activePackage = selectCurrentPackage(client.session_packages || []);

  const usedPct = getSessionBarWidth(
    activePackage?.used_sessions ?? 0,
    activePackage?.total_sessions ?? 0
  );

  const packageCompliment = getPackageCompliment(usedPct);
  const showCheckin = Boolean(surveyStatus?.eligible) && !checkinHidden;
  const canSnoozeCheckin = checkinSnooze.count < CHECKIN_MAX_SNOOZES;

  return (
    <main className="min-h-screen bg-[#050505] text-white">
      <style jsx global>{`
        html,
        body {
          background: #050505;
          overscroll-behavior-y: none;
        }

        * {
          -webkit-tap-highlight-color: transparent;
        }

        .fxa-safe-top {
          padding-top: max(10px, env(safe-area-inset-top));
        }

        .fxa-bottom-space {
          padding-bottom: calc(104px + env(safe-area-inset-bottom));
        }

        .fxa-bottom-safe {
          padding-bottom: max(10px, env(safe-area-inset-bottom));
        }

        @keyframes fade-up {
          from {
            opacity: 0;
            transform: translateY(10px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }

        .fade-up {
          animation: fade-up 0.32s ease both;
        }

        @keyframes glow-pulse {
          0%,
          100% {
            box-shadow: 0 0 24px rgba(250, 204, 21, 0.12);
          }
          50% {
            box-shadow: 0 0 44px rgba(250, 204, 21, 0.24);
          }
        }

        .glow-pulse {
          animation: glow-pulse 3s ease-in-out infinite;
        }
      `}</style>

      <header className="fxa-safe-top sticky top-0 z-30 border-b border-white/[0.06] bg-black/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-xl items-center justify-between px-4 pb-3 pt-2">
          <button
            type="button"
            onClick={() => selectTab("home")}
            className="flex items-center gap-2 rounded-xl py-2 text-left"
            aria-label="Go to home"
          >
            <div>
              <FXABrandLogo
                priority
                className="h-8 w-[150px]"
              />
              <p className="mt-0.5 text-xs text-zinc-500">{t("client.portal")}</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => selectTab("account")}
            className={`flex h-10 w-10 items-center justify-center overflow-hidden rounded-full border text-xs font-black transition active:scale-95 ${
              activeTab === "account"
                ? "border-yellow-400 bg-yellow-400 text-black"
                : "border-white/10 bg-white/[0.05] text-white"
            }`}
            aria-label="Open account"
          >
            {clientPhotoUrl ? (
              <img
                src={clientPhotoUrl}
                alt={`${client.full_name} profile`}
                className="h-full w-full object-cover"
              />
            ) : (
              getInitials(client.full_name) || "FX"
            )}
          </button>
        </div>
      </header>

      <div className="fxa-bottom-space mx-auto max-w-xl px-4 pt-5 sm:px-5">
        {activeTab === "home" ? (
          <div className="fade-up space-y-4">
            <section className="overflow-hidden rounded-[28px] border border-yellow-400/25 bg-[radial-gradient(circle_at_top_right,_rgba(250,204,21,0.17),_transparent_40%),linear-gradient(145deg,_#151208,_#0a0a0a_55%,_#050505)] p-5 shadow-2xl">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-zinc-400">{t("client.welcome")}</p>
                  <h1 className="mt-1 truncate text-2xl font-semibold tracking-tight text-white">
                    {getFirstName(client.full_name)} <span aria-hidden="true">👋</span>
                  </h1>
                </div>
                <StatusPill status={client.status} />
              </div>

              <button
                type="button"
                onClick={() => qrCode && setShowQrFullscreen(true)}
                disabled={!qrCode}
                className="mt-4 flex w-full flex-col items-center gap-3 rounded-3xl text-center disabled:cursor-default"
                aria-label={`${t("client.qrTitle")} · ${t("client.qrTapFull")}`}
              >
                <span className="glow-pulse block rounded-[26px] bg-white p-3">
                  {qrCode ? (
                    <img
                      src={qrCode}
                      alt={t("client.qrTitle")}
                      className="h-[min(62vw,240px)] w-[min(62vw,240px)] rounded-2xl object-contain"
                    />
                  ) : (
                    <span className="flex h-[min(62vw,240px)] w-[min(62vw,240px)] items-center justify-center rounded-2xl bg-zinc-100 p-6 text-sm text-zinc-500">
                      {t("client.qrMissing")}
                    </span>
                  )}
                </span>
                <span className="text-sm font-bold text-yellow-300">{t("client.qrTitle")}</span>
                <span className="max-w-xs text-xs leading-5 text-zinc-400">
                  {t("client.qrHint")}
                  {qrCode ? ` · ${t("client.qrTapFull")}` : ""}
                </span>
              </button>

              <div className="mt-4 flex items-center justify-between gap-4 border-t border-white/[0.08] pt-4">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">{t("client.remaining")}</p>
                  <p className="mt-1 flex items-baseline gap-1.5">
                    <span className={`text-4xl font-semibold tabular-nums leading-none ${getSessionTextClass(activePackage?.remaining_sessions)}`}>
                      {activePackage?.remaining_sessions ?? 0}
                    </span>
                    <span className="text-sm text-zinc-500">{t("client.ofTotal", { total: activePackage?.total_sessions ?? 0 })}</span>
                  </p>
                  {activePackage?.expires_at ? (
                    <p className="mt-1 text-[11px] text-zinc-500">
                      {t("client.expires", { date: formatDay(activePackage.expires_at, { day: "numeric", month: "short", year: "numeric" }) })}
                    </p>
                  ) : null}
                </div>
                <Link
                  href="/client/book"
                  className="flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-2xl border border-white/10 bg-white/[0.05] px-4 text-sm font-semibold text-white transition active:scale-[0.98]"
                >
                  <CalendarIcon className="h-5 w-5" />
                  {t("client.book")}
                </Link>
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[0.07]" aria-hidden="true">
                <div className="h-full rounded-full bg-yellow-400 transition-all duration-700" style={{ width: `${usedPct}%` }} />
              </div>
            </section>

            {showCheckin ? (
              <section className="rounded-[24px] border border-sky-400/35 bg-sky-400/[0.07] p-4">
                <p className="text-base font-semibold text-white">{t("client.checkinTitle")}</p>
                <p className="mt-1 text-xs text-zinc-400">{t("client.checkinBody")}</p>
                <div className="mt-3 flex gap-2">
                  <Link
                    href="/client/survey"
                    className="flex min-h-12 flex-1 items-center justify-center rounded-2xl bg-yellow-400 px-4 text-sm font-bold text-black transition active:scale-[0.98]"
                  >
                    {t("client.checkinStart")}
                  </Link>
                  {canSnoozeCheckin ? (
                    <button
                      type="button"
                      onClick={snoozeCheckin}
                      className="min-h-12 rounded-2xl border border-white/10 px-4 text-sm font-medium text-zinc-300"
                    >
                      {t("common.later")}
                    </button>
                  ) : null}
                </div>
              </section>
            ) : null}

            <section className="rounded-[28px] border border-white/[0.08] bg-[#0d0d0d] p-4">
              <div role="tablist" aria-label={t("client.scheduleTitle")} className="grid grid-cols-2 gap-1 rounded-2xl bg-white/[0.05] p-1">
                {(["upcoming", "history"] as const).map((segment) => (
                  <button
                    key={segment}
                    type="button"
                    role="tab"
                    aria-selected={homeSegment === segment}
                    onClick={() => chooseHomeSegment(segment)}
                    className={`min-h-11 rounded-xl text-sm font-semibold transition ${
                      homeSegment === segment ? "bg-yellow-400 text-black" : "text-zinc-300"
                    }`}
                  >
                    {segment === "upcoming" ? t("client.segUpcoming") : t("client.segHistory")}
                  </button>
                ))}
              </div>

              {homeSegment === "upcoming" ? (
                upcomingBookings.length === 0 ? (
                  <Link
                    href="/client/book"
                    className="mt-3 flex min-h-14 items-center justify-center rounded-2xl border border-dashed border-yellow-400/30 bg-yellow-400/[0.04] px-4 text-sm font-semibold text-yellow-300"
                  >
                    {t("client.bookNext")}
                  </Link>
                ) : (
                  <ul className="mt-3 space-y-2">
                    {upcomingBookings.map((booking) => (
                      <li key={booking.id} className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-black/30 p-3">
                        <div className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl bg-yellow-400 text-black">
                          <span className="text-[9px] font-bold uppercase">{formatDay(booking.starts_at, { month: "short" })}</span>
                          <span className="text-lg font-black leading-none">{formatDay(booking.starts_at, { day: "numeric" })}</span>
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-white">
                            {formatClock(booking.starts_at)} – {formatClock(booking.ends_at)}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-zinc-400">
                            {formatDay(booking.starts_at, { weekday: "long" })} ·{" "}
                            {booking.trainer_name ? t("client.with", { name: booking.trainer_name }) : t("client.trainerUnassigned")}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )
              ) : homeHistoryState === "loading" || homeHistoryState === "idle" ? (
                <p className="mt-4 text-center text-sm text-zinc-500">{t("common.loading")}</p>
              ) : homeHistoryState === "error" ? (
                <div className="mt-4 text-center text-sm text-rose-300">
                  {t("client.historyError")}{" "}
                  <button type="button" onClick={() => void loadHomeHistory()} className="underline">
                    {t("common.retry")}
                  </button>
                </div>
              ) : homeHistory.length === 0 ? (
                <p className="mt-4 text-center text-sm text-zinc-500">{t("client.noHistory")}</p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {homeHistory.map((row) => (
                    <li key={row.id} className="rounded-2xl border border-white/[0.06] bg-black/30 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-white">
                          {formatDay(row.created_at, { weekday: "short", day: "numeric", month: "short" })} · {formatClock(row.created_at)}
                        </p>
                        <StatusPill status={row.status} />
                      </div>
                      <p className="mt-1 truncate text-xs text-zinc-400">
                        {row.session_type === "nutrition_follow_up" ? t("client.sessionNutrition") : t("client.sessionTraining")}
                        {row.trainer_name ? ` · ${row.trainer_name}` : ""}
                        {row.session_topic ? ` · ${row.session_topic}` : ""}
                      </p>
                    </li>
                  ))}
                </ul>
              )}

              {homeSegment === "history" ? (
                <Link href="/client/history" className="mt-3 flex min-h-11 items-center justify-center gap-1 text-sm font-semibold text-yellow-300">
                  {t("client.allHistory")} <ChevronRightIcon className="h-4 w-4" />
                </Link>
              ) : null}
            </section>

            <Link
              href="/client/workouts"
              className="flex min-h-16 items-center justify-between gap-3 rounded-3xl border border-yellow-400/25 bg-yellow-400/[0.06] px-5 py-4 transition active:scale-[0.98]"
            >
              <div>
                <p className="text-base font-semibold text-white">{t("workout.myWorkouts")}</p>
                <p className="mt-0.5 text-xs text-zinc-400">{t("workout.myWorkoutsHint")}</p>
              </div>
              <ChevronRightIcon className="h-5 w-5 shrink-0 text-yellow-300" />
            </Link>

            <section className="grid grid-cols-2 gap-3">
              <Link
                href="/client/membership"
                className="flex min-h-[88px] flex-col justify-between rounded-3xl border border-white/[0.08] bg-[#101010] p-4 transition active:scale-[0.98]"
              >
                <CardIcon className="h-5 w-5 text-purple-300" />
                <div className="mt-3">
                  <p className="text-sm font-semibold text-white">{t("client.membership")}</p>
                  <p className="mt-0.5 text-[11px] text-zinc-500">{t("client.membershipSub")}</p>
                </div>
              </Link>
              <div className="flex min-h-[88px] flex-col justify-between rounded-3xl border border-white/[0.08] bg-[#101010] p-4">
                <span className="text-lg" aria-hidden="true">{packageCompliment.emoji}</span>
                <div className="mt-3">
                  <p className="text-sm font-semibold text-white">{t("client.points")}</p>
                  <p className="mt-0.5 text-lg font-semibold tabular-nums text-yellow-300">{surveyStatus?.points_balance ?? 0}</p>
                </div>
              </div>
            </section>
          </div>
        ) : null}

        {activeTab === "qr" ? (
          <div className="fade-up">
            <section className="text-center">
              <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-yellow-400">
                {t("client.qrPageEyebrow")}
              </p>
              <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white">{t("client.qrPageTitle")}</h1>
              <p className="mx-auto mt-2 max-w-xs text-sm leading-6 text-zinc-500">
                {t("client.qrPageBody")}
              </p>
            </section>

            <section className="mt-5 rounded-[32px] border border-yellow-400/20 bg-[radial-gradient(circle_at_top,_rgba(250,204,21,0.13),_transparent_40%),#0c0c0c] p-5 shadow-2xl">
              <div className="flex items-center justify-center">
                <div className="glow-pulse rounded-[28px] border border-yellow-400/30 bg-white p-4">
                  {qrCode ? (
                    <img
                      src={qrCode}
                      alt={t("client.qrTitle")}
                      className="h-[min(72vw,320px)] w-[min(72vw,320px)] rounded-2xl object-contain"
                    />
                  ) : (
                    <div className="flex h-[min(72vw,320px)] w-[min(72vw,320px)] items-center justify-center rounded-2xl bg-zinc-100 text-sm text-zinc-400">
                      {t("client.qrMissing")}
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-5 text-center">
                <h2 className="text-xl font-semibold text-white">{client.full_name}</h2>
                <div className="mt-2 flex justify-center">
                  <StatusPill status={client.status} />
                </div>
              </div>

              {qrCode ? (
                <button
                  type="button"
                  onClick={() => setShowQrFullscreen(true)}
                  className="mt-5 flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-yellow-400 px-5 text-sm font-bold text-black transition active:scale-[0.98]"
                >
                  <QrIcon className="h-5 w-5" />
                  {t("client.openFull")}
                </button>
              ) : null}
            </section>

            <div className="mt-4 rounded-3xl border border-white/[0.08] bg-white/[0.03] p-4 text-center text-xs leading-5 text-zinc-500">
              {t("client.brightness")}
            </div>
          </div>
        ) : null}

        {activeTab === "schedule" ? (
          <div className="fade-up">
            <div className="flex items-end justify-between gap-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-yellow-400">{t("workout.trainingTab")}</p>
                <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white">{t("client.scheduleTitle")}</h1>
                <p className="mt-2 text-sm text-zinc-500">{t("client.scheduleBody")}</p>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-3 gap-2">
              {([
                ["/client/workouts", "workout.myWorkouts"],
                ["/client/history", "workout.trainingHistory"],
                ["/client/book", "workout.bookPt"],
              ] as const).map(([href, key], index) => (
                <Link
                  key={href}
                  href={href}
                  className={`flex min-h-16 items-center justify-center rounded-2xl px-2 text-center text-sm font-bold transition active:scale-[0.98] ${
                    index === 0 ? "bg-yellow-400 text-black" : "border border-white/10 bg-white/[0.05] text-white"
                  }`}
                >
                  {t(key)}
                </Link>
              ))}
            </div>

            {upcomingBookings.length === 0 ? (
              <div className="mt-5 rounded-[28px] border border-dashed border-white/10 bg-white/[0.03] p-8 text-center">
                <CalendarIcon className="mx-auto h-10 w-10 text-zinc-600" />
                <p className="mt-4 text-base font-semibold text-white">{t("client.noUpcoming")}</p>
                <p className="mx-auto mt-2 max-w-xs text-sm leading-6 text-zinc-500">
                  {t("client.noUpcomingBody")}
                </p>
              </div>
            ) : (
              <div className="mt-5 space-y-3">
                {upcomingBookings.map((booking) => (
                  <article key={booking.id} className="rounded-[26px] border border-white/[0.08] bg-[#0e0e0e] p-4">
                    <div className="flex gap-4">
                      <div className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl bg-yellow-400 text-black">
                        <span className="text-[10px] font-bold uppercase">
                          {formatDay(booking.starts_at, { month: "short" })}
                        </span>
                        <span className="text-xl font-black leading-none">{formatDay(booking.starts_at, { day: "numeric" })}</span>
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-semibold text-white">
                              {formatClock(booking.starts_at)} – {formatClock(booking.ends_at)}
                            </p>
                            <p className="mt-1 text-xs text-zinc-500">{formatDay(booking.starts_at, { weekday: "long", day: "numeric", month: "short" })}</p>
                          </div>
                          <StatusPill status={booking.status} />
                        </div>

                        <p className="mt-3 text-sm text-zinc-400">
                          {t("client.trainerLabel")}: <span className="text-white">{booking.trainer_name || t("client.trainerUnassigned")}</span>
                        </p>

                        {booking.notes ? (
                          <p className="mt-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3 text-xs leading-5 text-zinc-400">
                            {booking.notes}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {activeTab === "account" ? (
          <div className="fade-up space-y-4">
            <section>
              <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-yellow-400">{t("client.accountEyebrow")}</p>
              <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white">{t("client.accountTitle")}</h1>
            </section>

            <section className="rounded-[28px] border border-white/[0.08] bg-[#0e0e0e] p-5">
              <div className="flex flex-col items-center text-center">
                <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-yellow-400 bg-yellow-400 text-2xl font-black text-black shadow-[0_0_32px_rgba(250,204,21,0.12)]">
                  {profilePhotoPreview || clientPhotoUrl ? (
                    <img
                      src={profilePhotoPreview || clientPhotoUrl}
                      alt={`${client.full_name} profile preview`}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    getInitials(client.full_name) || "FX"
                  )}
                </div>

                <h2 className="mt-4 max-w-full truncate text-xl font-semibold text-white">
                  {client.full_name}
                </h2>
                <div className="mt-2"><StatusPill status={client.status} /></div>

                <label className="mt-5 flex min-h-12 w-full cursor-pointer items-center justify-center rounded-2xl border border-yellow-400/40 bg-yellow-400/[0.08] px-4 text-sm font-semibold text-yellow-300 transition active:scale-[0.98]">
                  {profilePhotoFile
                    ? t("client.photoChooseOther")
                    : clientPhotoUrl
                      ? t("client.photoChange")
                      : t("client.photoAdd")}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(event) =>
                      handleProfilePhotoChange(event.target.files?.[0] || null)
                    }
                  />
                </label>

                {profilePhotoFile ? (
                  <div className="mt-3 grid w-full grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={saveProfilePhoto}
                      disabled={uploadingProfilePhoto}
                      className="min-h-12 rounded-2xl bg-yellow-400 px-3 text-sm font-bold text-black disabled:opacity-50"
                    >
                      {uploadingProfilePhoto ? t("client.photoUploading") : t("client.photoSave")}
                    </button>
                    <button
                      type="button"
                      onClick={clearProfilePhotoSelection}
                      disabled={uploadingProfilePhoto}
                      className="min-h-12 rounded-2xl border border-white/10 bg-black px-3 text-sm font-semibold text-zinc-300 disabled:opacity-50"
                    >
                      {t("common.cancel")}
                    </button>
                  </div>
                ) : clientPhotoUrl ? (
                  <button
                    type="button"
                    onClick={removeProfilePhoto}
                    disabled={uploadingProfilePhoto}
                    className="mt-3 min-h-11 w-full rounded-2xl border border-rose-400/20 bg-rose-400/[0.05] px-4 text-xs font-semibold text-rose-300 disabled:opacity-50"
                  >
                    {uploadingProfilePhoto ? t("common.loading") : t("client.photoRemove")}
                  </button>
                ) : null}


                {profilePhotoMessage ? (
                  <p className="mt-3 w-full rounded-2xl border border-yellow-400/20 bg-yellow-400/[0.06] p-3 text-left text-xs leading-5 text-yellow-200">
                    {profilePhotoMessage}
                  </p>
                ) : null}
              </div>

              <div className="mt-5 divide-y divide-white/[0.07] border-t border-white/[0.07]">
                <div className="flex items-center justify-between gap-4 py-4">
                  <span className="text-sm text-zinc-500">{t("client.email")}</span>
                  <span className="truncate text-right text-sm text-white">{client.email || "-"}</span>
                </div>
                <div className="flex items-center justify-between gap-4 py-4">
                  <span className="text-sm text-zinc-500">{t("client.phone")}</span>
                  <span className="text-right text-sm text-white">{client.phone || "-"}</span>
                </div>
              </div>
            </section>

            <section className="grid grid-cols-2 gap-3">
              <Link href="/client/history" className="rounded-3xl border border-white/[0.08] bg-[#0e0e0e] p-4 transition active:scale-[0.98]">
                <HistoryIcon className="h-6 w-6 text-cyan-300" />
                <p className="mt-4 text-sm font-semibold text-white">{t("client.segHistory")}</p>
                <p className="mt-1 text-[11px] leading-5 text-zinc-500">{t("client.allHistory")}</p>
              </Link>
              <Link href="/client/membership" className="rounded-3xl border border-white/[0.08] bg-[#0e0e0e] p-4 transition active:scale-[0.98]">
                <CardIcon className="h-6 w-6 text-purple-300" />
                <p className="mt-4 text-sm font-semibold text-white">{t("client.membership")}</p>
                <p className="mt-1 text-[11px] leading-5 text-zinc-500">{t("client.membershipSub")}</p>
              </Link>
            </section>

            <section className="overflow-hidden rounded-[28px] border border-white/[0.08] bg-[#0e0e0e]">
              <button
                type="button"
                onClick={() => {
                  setShowPasswordForm((current) => !current);
                  setPasswordMessage("");
                  setPasswordMessageType("");
                  setNewPassword("");
                  setConfirmPassword("");
                }}
                className="flex min-h-16 w-full items-center justify-between gap-4 p-5 text-left"
              >
                <div>
                  <p className="text-sm font-semibold text-white">{t("client.changePassword")}</p>
                </div>
                <ChevronRightIcon className={`h-5 w-5 text-zinc-500 transition ${showPasswordForm ? "rotate-90" : ""}`} />
              </button>

              {showPasswordForm ? (
                <form onSubmit={changePassword} className="border-t border-white/[0.08] p-5">
                  <div className="space-y-3">
                    <input
                      value={newPassword}
                      onChange={(event) => setNewPassword(event.target.value)}
                      type="password"
                      minLength={8}
                      autoComplete="new-password"
                      placeholder={t("client.newPassword")}
                      className="min-h-14 w-full rounded-2xl border border-white/10 bg-black/50 px-4 text-base text-white outline-none placeholder:text-zinc-600 focus:border-yellow-400"
                    />
                    <input
                      value={confirmPassword}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                      type="password"
                      minLength={8}
                      autoComplete="new-password"
                      placeholder={t("client.confirmPassword")}
                      className="min-h-14 w-full rounded-2xl border border-white/10 bg-black/50 px-4 text-base text-white outline-none placeholder:text-zinc-600 focus:border-yellow-400"
                    />
                  </div>

                  {passwordMessage ? (
                    <p
                      className={`mt-4 rounded-2xl border p-4 text-sm ${
                        passwordMessageType === "success"
                          ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300"
                          : "border-rose-400/30 bg-rose-400/10 text-rose-300"
                      }`}
                    >
                      {passwordMessage}
                    </p>
                  ) : null}

                  <button
                    type="submit"
                    disabled={savingPassword}
                    className="mt-4 min-h-14 w-full rounded-2xl bg-yellow-400 px-5 text-sm font-bold text-black disabled:opacity-60"
                  >
                    {savingPassword ? t("client.passwordSaving") : t("client.passwordUpdate")}
                  </button>
                </form>
              ) : null}
            </section>

            <button
              type="button"
              onClick={handleLogout}
              className="min-h-14 w-full rounded-2xl border border-rose-400/25 bg-rose-400/[0.07] px-5 text-sm font-semibold text-rose-300 transition active:scale-[0.98]"
            >
              {t("common.logout")}
            </button>
          </div>
        ) : null}
      </div>

      <nav className="fxa-bottom-safe fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.07] bg-black/95 backdrop-blur-xl">
        <div className="mx-auto grid max-w-xl grid-cols-4 gap-1 px-2 pt-2">
          <button
            type="button"
            onClick={() => selectTab("home")}
            className={`flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-2xl text-[11px] font-medium transition ${
              activeTab === "home" ? "bg-yellow-400/[0.10] text-yellow-400" : "text-zinc-500"
            }`}
          >
            <HomeIcon className="h-6 w-6" />
            {t("client.tabHome")}
          </button>

          <button
            type="button"
            onClick={() => selectTab("qr")}
            className={`flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-2xl text-[11px] font-medium transition ${
              activeTab === "qr" ? "bg-yellow-400/[0.10] text-yellow-400" : "text-zinc-500"
            }`}
          >
            <QrIcon className="h-6 w-6" />
            {t("client.tabQr")}
          </button>

          <button
            type="button"
            onClick={() => selectTab("schedule")}
            className={`flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-2xl text-[11px] font-medium transition ${
              activeTab === "schedule" ? "bg-yellow-400/[0.10] text-yellow-400" : "text-zinc-500"
            }`}
          >
            <CalendarIcon className="h-6 w-6" />
            {t("workout.trainingTab")}
          </button>

          <button
            type="button"
            onClick={() => selectTab("account")}
            className={`flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-2xl text-[11px] font-medium transition ${
              activeTab === "account" ? "bg-yellow-400/[0.10] text-yellow-400" : "text-zinc-500"
            }`}
          >
            <UserIcon className="h-6 w-6" />
            {t("client.tabAccount")}
          </button>
        </div>
      </nav>

      {showQrFullscreen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black p-4">
          <div className="fxa-safe-top relative flex h-full w-full max-w-sm flex-col items-center justify-center">
            <button
              type="button"
              onClick={() => setShowQrFullscreen(false)}
              className="absolute right-0 top-4 flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-xl text-white"
              aria-label={t("client.closeFull")}
            >
              ×
            </button>

            <p className="text-[11px] font-bold uppercase tracking-[0.32em] text-yellow-400">FXA FITNESS</p>
            <h2 className="mt-2 text-2xl font-semibold text-white">{t("client.qrTitle")}</h2>
            <p className="mt-2 text-center text-sm text-zinc-500">{t("client.qrHint")}</p>

            <div className="glow-pulse mt-7 rounded-[30px] bg-white p-4">
              {qrCode ? (
                <img
                  src={qrCode}
                  alt={t("client.qrTitle")}
                  className="h-[min(78vw,340px)] w-[min(78vw,340px)] rounded-2xl object-contain"
                />
              ) : null}
            </div>

            <p className="mt-5 text-center text-sm font-medium text-white">{client.full_name}</p>
          </div>
        </div>
      ) : null}
    </main>
  );
}
