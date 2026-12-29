"use client";

import ChatLink from "@/components/chat/ChatLink";
import ClientPicker from "@/components/ClientPicker";
import ClientAvatar from "@/components/ClientAvatar";
import ClientEmail from "@/components/ClientEmail";
import { splitSessionText } from "@/lib/sessionRecord";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import FXABrandLogo from "@/components/FXABrandLogo";
import { businessDate, torontoInstant } from "../../../lib/businessTime";
import { Html5Qrcode } from "html5-qrcode";
import { useRouter } from "next/navigation";
import { supabase } from "../../../lib/supabaseClient";
import { fetchClientNames } from "@/lib/staffNames";
import { getCurrentUserRole } from "../../../lib/checkUserRole";
import { useI18n } from "@/lib/i18n";
import ExpiredHint from "@/components/checkin/ExpiredHint";
import OnlineClients from "@/components/checkin/OnlineClients";
import AbsencePicker from "@/components/checkin/AbsencePicker";
import SessionsToScan from "@/components/checkin/SessionsToScan";
import OpenCheckins from "@/components/checkin/OpenCheckins";
import NutritionAlerts from "@/components/goals/NutritionAlerts";
import SessionEvaluations from "@/components/checkin/SessionEvaluations";
import StaffCode from "@/components/checkin/StaffCode";
import { FollowTypePicker, SessionModePicker, SessionTypeBadge } from "@/components/checkin/SessionMode";
import { createQrReader, startQrReader } from "@/lib/qrCamera";
import { defaultMode, sessionTypeKey, startMode, type ClientMode, type SessionMode } from "@/lib/sessionMode";
import { checkinError, CLIENT_CODE, reopenCheckin, startCheckin, timeLeft, type Checkin, type DbError } from "@/lib/checkin";
import { HOME_READY, playBadge, prepareCelebrations } from "@/lib/celebrate";
import StaffBottomNav from "@/components/StaffBottomNav";

type ScanResult = {
  type: "success" | "error" | "";
  message: string;
};

type SessionType = "training" | "nutrition_follow_up";

type SessionStatus = "success" | "no_show" | "late_cancel";
/** What the client's code did: finished the workout saved before, found it finished already, or found nothing saved. */
type SavedSession = { state: "done"; client_id: string; client_name: string; title: string; remaining: number | null } | { state: "already"; client_id: string; client_name: string; at: string } | { state: "none"; qr: string };
type MobileTab = "home" | "scan" | "client" | "profile";

type LeadStatus =
  | "new"
  | "contacted"
  | "demo_booked"
  | "demo_completed"
  | "no_show"
  | "interested"
  | "follow_up"
  | "converted"
  | "lost";

type AssignedDemo = {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  source_type: string | null;
  source_detail: string | null;
  status: LeadStatus;
  demo_at: string | null;
  notes: string | null;
  demo_result_note: string | null;
};

type TrainerHistoryLog = {
  id: string;
  client_id: string;
  session_type: SessionType | null;
  session_mode: SessionMode | null;
  status: string;
  message: string | null;
  session_topic: string | null;
  session_content: string | null;
  trainer_note: string | null;
  photo_path: string | null;
  remaining_after: number | null;
  created_at: string;
};

type ClientInfo = {
  id: string;
  profile_id: string | null;
  full_name: string;
  email: string | null;
};

type TrainerProfile = {
  full_name: string | null;
  email: string | null;
  phone: string | null;
  profile_photo_path: string | null;
};

type RecordSessionRpcRow = {
  history_id: string;
  client_id: string;
  client_name: string;
  session_type: SessionType;
  session_status: SessionStatus;
  remaining_after: number | null;
  nutrition_allowed: number;
  nutrition_used: number;
  nutrition_remaining: number;
};

const MOTIVATION_QUOTES = [
  "Every scan is proof that your coaching creates momentum.",
  "Strong coaches do not just count reps. They build standards.",
  "Your energy sets the room. Lead the session before it starts.",
  "One great session can change a client's whole week.",
  "Coach with purpose. Track with discipline. Win with consistency.",
  "Great PTs create results, trust, and reasons to come back.",
];


function isValidUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value.trim(),
    )
  );
}

function normalizeScannerRole(role: string | null | undefined) {
  const cleanRole = String(role || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

  if (cleanRole === "nutritioncoach") return "nutrition_coach";
  return cleanRole;
}

function canScanClients(role: string | null | undefined) {
  const cleanRole = normalizeScannerRole(role);

  return (
    cleanRole === "trainer" ||
    cleanRole === "nutrition_coach" ||
    cleanRole === "admin"
  );
}

function getRoleLabel(role: string) {
  const cleanRole = normalizeScannerRole(role);

  if (cleanRole === "nutrition_coach") return "Nutrition Coach";
  if (cleanRole === "trainer") return "Trainer";
  if (cleanRole === "admin") return "Admin";
  return "Staff";
}

function getSessionStatusLabel(status: SessionStatus | string) {
  if (status === "success") return "Success";
  if (status === "no_show") return "No-show";
  if (status === "late_cancel") return "Late cancel";

  const cleanStatus = String(status || "").trim();
  if (!cleanStatus) return "Unknown";
  return cleanStatus.replaceAll("_", " ");
}

function getSessionStatusClass(status: SessionStatus | string) {
  if (status === "no_show") {
    return "border-orange-400/40 bg-orange-400/10 text-orange-300";
  }

  if (status === "late_cancel") {
    return "border-red-400/40 bg-red-400/10 text-red-300";
  }

  return "border-emerald-400/40 bg-emerald-400/10 text-emerald-300";
}

function getInitials(name: string) {
  return (
    name
      .trim()
      .split(" ")
      .filter(Boolean)
      .map((part) => part[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "FX"
  );
}

function getFirstName(name: string) {
  return name.trim().split(" ")[0] || "Coach";
}

function getDailyMotivation() {
  const today = new Date();
  const index =
    (today.getFullYear() + today.getMonth() + today.getDate()) %
    MOTIVATION_QUOTES.length;

  return MOTIVATION_QUOTES[index];
}

function getGreeting() {
  const hour = new Date().getHours();

  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function getPerformanceLabel(sessionsToday: number) {
  if (sessionsToday >= 8) return "Elite day";
  if (sessionsToday >= 5) return "Strong day";
  if (sessionsToday >= 3) return "Momentum building";
  if (sessionsToday >= 1) return "Started strong";
  return "Ready to win";
}

function getPerformanceMessage(sessionsToday: number) {
  if (sessionsToday >= 8) return "You are setting the floor high today.";
  if (sessionsToday >= 5) return "Great pace. Keep client care sharp.";
  if (sessionsToday >= 3) return "Solid rhythm. Turn sessions into renewals.";
  if (sessionsToday >= 1) return "First win logged. Keep the streak going.";
  return "Scan your first client and start the day with energy.";
}

function formatDateTime(value: string | null) {
  if (!value) return "-";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";

  return date.toLocaleString("en-CA", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatTime(value: string | null) {
  if (!value) return "-";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";

  return date.toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

function getErrorMessage(error: unknown) {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;

  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof (error as { message?: unknown }).message === "string"
  ) {
    return (error as { message: string }).message;
  }

  try {
    return JSON.stringify(error);
  } catch {
    return String(error || "Unknown error");
  }
}

async function waitForDomElement(
  elementId: string,
  timeoutMs = 2000,
): Promise<HTMLElement> {
  if (typeof document === "undefined") {
    throw new Error("Camera scanner can only start in the browser.");
  }

  const existing = document.getElementById(elementId);
  if (existing) return existing;

  return new Promise<HTMLElement>((resolve, reject) => {
    const startedAt = Date.now();

    const check = () => {
      const element = document.getElementById(elementId);
      if (element) {
        resolve(element);
        return;
      }

      if (Date.now() - startedAt >= timeoutMs) {
        reject(
          new Error(
            `Scanner container #${elementId} was not mounted in time. Please try again.`,
          ),
        );
        return;
      }

      window.requestAnimationFrame(check);
    };

    window.requestAnimationFrame(check);
  });
}

function getResultClass(type: ScanResult["type"]) {
  if (type === "success") {
    return "border-emerald-400/40 bg-emerald-400/10 text-emerald-200";
  }

  if (type === "error") {
    return "border-red-400/40 bg-red-400/10 text-red-200";
  }

  return "border-yellow-400/25 bg-yellow-400/10 text-yellow-100";
}

function formatDemoDateTime(value: string | null) {
  if (!value) return "Not scheduled";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Invalid date";
  return date.toLocaleString("en-CA", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function getLeadSourceLabel(source: string | null, detail: string | null) {
  const labels: Record<string, string> = {
    walk_in: "Walk-in",
    referral: "Referral",
    facebook: "Facebook",
    instagram: "Instagram",
    google: "Google",
    other_marketing: "Other Marketing",
    other: "Other",
  };
  const base = labels[source || ""] || source || "Unknown source";
  return detail ? `${base} — ${detail}` : base;
}

export default function TrainerScanPage() {
  const { t, date, time } = useI18n();
  // Staff may pick the follow type first. Untouched, the client's setting decides, then the role.
  const [scanType, setScanType] = useState<SessionType>("training");
  // Online is a list to tap, offline is a scan. This device remembers the last one used.
  const [pickedMode, setPickedMode] = useState<SessionMode | null>(null);
  const [onlineRecord, setOnlineRecord] = useState(false);
  const [showExtras, setShowExtras] = useState(false);
  const [copiedFrom, setCopiedFrom] = useState<string | null>(null);
  const [recordMode, setRecordMode] = useState<SessionMode>("offline");
  const [clientMode, setClientMode] = useState<ClientMode | null>(null);
  const router = useRouter();
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const scanningLockRef = useRef(false);
  const cameraStartRef = useRef(false);
  const cameraGenerationRef = useRef(0);
  const saveLockRef = useRef(false);
  const pendingScanRef = useRef<{qr:string;requestId:string;photoPath:string|null;bookingId:string|null;checkinId?:string;online?:boolean}|null>(null);
  // Two-way check-in: waiting for the client to scan, or writing the record of a verified one.
  const [waiting, setWaiting] = useState<Checkin | null>(null);
  const [recordDue, setRecordDue] = useState<{ id: string; at: string } | null>(null);
  const [laterMessage, setLaterMessage] = useState("");
  const [checkinTick, setCheckinTick] = useState(0);

  const [result, setResult] = useState<ScanResult>({ type: "", message: "" });
  const [scannerStarted, setScannerStarted] = useState(false);
  const [cameraOpening, setCameraOpening] = useState(false);
  // ?tab=scan opens the scanner directly (used after a workout is recorded).
  const [activeMobileTab, setActiveMobileTab] = useState<MobileTab>(() =>
    {
      if (typeof window === "undefined") return "home";
      const tab = new URLSearchParams(window.location.search).get("tab");
      return tab === "scan" || tab === "client" || tab === "profile" ? tab : "home";
    },
  );

  const [trainerId, setTrainerId] = useState<string | null>(null);
  const [trainerName, setTrainerName] = useState("");
  const [trainerEmail, setTrainerEmail] = useState("");
  const [trainerPhone, setTrainerPhone] = useState("");
  const [trainerRole, setTrainerRole] = useState("");

  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editPassword, setEditPassword] = useState("");

  const [sessionsToday, setSessionsToday] = useState(0);
  const [trainingSessionsToday, setTrainingSessionsToday] = useState(0);
  const [nutritionFollowsToday, setNutritionFollowsToday] = useState(0);
  const [clientsToday, setClientsToday] = useState(0);
  const [lastScan, setLastScan] = useState<string | null>(null);
  const [scanMode, setScanMode] = useState<SessionType>("training");
  const [selectedSessionStatus, setSelectedSessionStatus] =
    useState<SessionStatus>("success");
  const [activeScanStatus, setActiveScanStatus] =
    useState<SessionStatus>("success");
  const [lastScannedType, setLastScannedType] =
    useState<SessionType>("training");
  const [lastScannedStatus, setLastScannedStatus] =
    useState<SessionStatus>("success");
  const [lastScannedClientId, setLastScannedClientId] = useState("");
  const [lastScannedClientName, setLastScannedClientName] = useState("");
  const [lastScannedRemaining, setLastScannedRemaining] = useState<number | null>(null);
  const [lastScannedAt, setLastScannedAt] = useState<string | null>(null);

  const [historyLogs, setHistoryLogs] = useState<TrainerHistoryLog[]>([]);
  const [clientMap, setClientMap] = useState<Map<string, ClientInfo>>(new Map());
  const [historyPhotoUrls, setHistoryPhotoUrls] = useState<Map<string, string>>(
    new Map(),
  );

  const [checkingRole, setCheckingRole] = useState(true);
  const [checkingMessage, setCheckingMessage] = useState(
    "Checking scanner access..."
  );
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMessage, setProfileMessage] = useState("");
  const [trainerPhotoUrl, setTrainerPhotoUrl] = useState("");
  const [profilePhotoFile, setProfilePhotoFile] = useState<File | null>(null);
  const [profilePhotoPreview, setProfilePhotoPreview] = useState("");
  const [uploadingProfilePhoto, setUploadingProfilePhoto] = useState(false);

  const [lastScannedHistoryId, setLastScannedHistoryId] = useState<
    string | null
  >(null);
  const [sessionTopic, setSessionTopic] = useState("");
  const [sessionContent, setSessionContent] = useState("");
  const [trainerNote, setTrainerNote] = useState("");
  const [showNoteBox, setShowNoteBox] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [noteMessage, setNoteMessage] = useState("");
  const [sessionPhoto, setSessionPhoto] = useState<File | null>(null);
  const [sessionPhotoPreview, setSessionPhotoPreview] = useState("");

  const [upcomingDemos, setUpcomingDemos] = useState<AssignedDemo[]>([]);
  const [loadingDemos, setLoadingDemos] = useState(false);
  const [updatingDemoId, setUpdatingDemoId] = useState<string | null>(null);

  const [noteClients, setNoteClients] = useState<ClientInfo[]>([]);
  const [selectedNoteClientId, setSelectedNoteClientId] = useState("");
  const [selectedClientHistory, setSelectedClientHistory] = useState<
    TrainerHistoryLog[]
  >([]);
  const [loadingClientHistory, setLoadingClientHistory] = useState(false);
  const [clientHistoryMessage, setClientHistoryMessage] = useState("");

  const motivationQuote = useMemo(() => getDailyMotivation(), []);
  const greeting = useMemo(() => getGreeting(), []);
  const performanceLabel = getPerformanceLabel(sessionsToday);
  const performanceMessage = getPerformanceMessage(sessionsToday);


  async function openMobileTab(tab: MobileTab) {
    if (tab !== "scan" && showNoteBox && lastScannedHistoryId) {
      setActiveMobileTab("scan");
      setNoteMessage(
        "Complete the required session record before opening another tab.",
      );
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    if (tab !== "scan" && scannerStarted) {
      await stopScanner();
    }

    setActiveMobileTab(tab);

    window.requestAnimationFrame(() => {
      if (window.innerWidth < 768) {
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }

      const targetId = tab === "client" ? "client" : tab;
      document.getElementById(targetId)?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });
  }

  function getCameraEnvironmentIssue() {
    if (typeof window === "undefined") return null;

    if (!window.isSecureContext) {
      const currentOrigin = window.location.origin;
      return `Camera access is blocked because this page is not a secure context (${currentOrigin}). Open the app over HTTPS. For local development, localhost on the same device is allowed; a phone opening http://192.168.x.x:3000 is not.`;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      return "This browser does not expose the camera API. Try Safari or Chrome with camera permission enabled.";
    }

    return null;
  }

  function getCameraStartErrorMessage(error: unknown) {
    const environmentIssue = getCameraEnvironmentIssue();
    if (environmentIssue) return environmentIssue;

    const rawMessage = getErrorMessage(error);
    const cleanMessage = rawMessage.toLowerCase();
    const errorName =
      typeof error === "object" && error !== null && "name" in error
        ? String((error as { name?: unknown }).name || "").toLowerCase()
        : "";

    if (
      errorName.includes("notallowed") ||
      cleanMessage.includes("notallowed") ||
      cleanMessage.includes("permission") ||
      cleanMessage.includes("denied")
    ) {
      return "Camera permission was denied. Allow camera access for this site in your browser settings, then tap Start Scan again.";
    }

    if (
      errorName.includes("notfound") ||
      cleanMessage.includes("notfound") ||
      cleanMessage.includes("no camera") ||
      cleanMessage.includes("requested device not found")
    ) {
      return "No available camera was found on this device. Check that the camera is enabled and available to the browser.";
    }

    if (
      errorName.includes("notreadable") ||
      cleanMessage.includes("notreadable") ||
      cleanMessage.includes("could not start video") ||
      cleanMessage.includes("in use")
    ) {
      return "The camera exists but could not be opened. Close other apps using the camera, then try again.";
    }

    if (
      errorName.includes("overconstrained") ||
      cleanMessage.includes("overconstrained") ||
      cleanMessage.includes("facingmode")
    ) {
      return "The preferred rear camera could not be selected. The app also tried the available camera list, but none could start.";
    }

    if (
      cleanMessage.includes("html element with id=qr-reader not found") ||
      cleanMessage.includes("scanner container #qr-reader")
    ) {
      return "The scanner screen was not ready yet. Tap Start Scan again. If this repeats, refresh the page once.";
    }

    if (
      cleanMessage.includes("aborterror") ||
      cleanMessage.includes("aborted")
    ) {
      return "The camera start was interrupted. Tap Start Scan again.";
    }

    return `Camera could not start: ${rawMessage}. Check camera permission and try again.`;
  }

  async function loadTrainerPhoto(path: string | null | undefined) {
    const cleanPath = String(path || "").trim();
    if (!cleanPath) {
      setTrainerPhotoUrl("");
      return;
    }

    const { data, error } = await supabase.storage
      .from("profile-photos")
      .createSignedUrl(cleanPath, 60 * 60 * 24 * 7);

    if (error || !data?.signedUrl) {
      console.error("Could not load trainer profile photo:", error?.message);
      setTrainerPhotoUrl("");
      return;
    }

    const versionSeparator = data.signedUrl.includes("?") ? "&" : "?";
    setTrainerPhotoUrl(`${data.signedUrl}${versionSeparator}v=${Date.now()}`);
  }

  function clearProfilePhotoPreview() {
    if (profilePhotoPreview) URL.revokeObjectURL(profilePhotoPreview);
    setProfilePhotoFile(null);
    setProfilePhotoPreview("");
  }

  function handleProfilePhotoChange(file: File | null) {
    clearProfilePhotoPreview();
    setProfileMessage("");

    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setProfileMessage("Please choose an image file.");
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      setProfileMessage("Profile photo is too large. Please choose an image under 15 MB.");
      return;
    }

    setProfilePhotoFile(file);
    setProfilePhotoPreview(URL.createObjectURL(file));
  }

  async function saveProfilePhoto() {
    if (!profilePhotoFile || !isValidUuid(trainerId)) return;

    setUploadingProfilePhoto(true);
    setProfileMessage("");

    try {
      const compressedPhoto = await compressSessionPhoto(profilePhotoFile);
      const photoPath = `${trainerId}/avatar.jpg`;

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
          `${pathError.message}. Run the profile-photo SQL migration if the RPC or bucket has not been installed yet.`,
        );
      }

      await loadTrainerPhoto(photoPath);
      clearProfilePhotoPreview();
      setProfileMessage("Profile photo updated. It now appears at the top of your trainer home screen.");
    } catch (error) {
      setProfileMessage(getErrorMessage(error));
    } finally {
      setUploadingProfilePhoto(false);
    }
  }

  async function fetchUpcomingDemos(userId: string) {
    if (!isValidUuid(userId)) return;

    setLoadingDemos(true);
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    end.setHours(23, 59, 59, 999);

    const { data, error } = await supabase
      .from("leads")
      .select(
        "id, full_name, email, phone, source_type, source_detail, status, demo_at, notes, demo_result_note",
      )
      .eq("assigned_trainer_id", userId)
      .gte("demo_at", start.toISOString())
      .lte("demo_at", end.toISOString())
      .in("status", ["demo_booked", "contacted", "interested", "follow_up"])
      .order("demo_at", { ascending: true });

    if (error) {
      console.error("Could not load upcoming demos:", error.message);
      setUpcomingDemos([]);
    } else {
      setUpcomingDemos((data || []) as AssignedDemo[]);
    }
    setLoadingDemos(false);
  }

  async function updateDemoStatus(
    lead: AssignedDemo,
    nextStatus: LeadStatus,
  ) {
    if (!trainerId) return;

    const note = window.prompt(
      nextStatus === "demo_completed"
        ? "Add a short demo result note (optional):"
        : nextStatus === "no_show"
          ? "Add a no-show note (optional):"
          : "Add a follow-up note (optional):",
      lead.demo_result_note || "",
    );

    if (note === null) return;

    setUpdatingDemoId(lead.id);
    const { error } = await supabase
      .from("leads")
      .update({
        status: nextStatus,
        demo_result_note: note.trim() || null,
      })
      .eq("id", lead.id)
      .eq("assigned_trainer_id", trainerId);

    if (error) {
      alert(error.message);
      setUpdatingDemoId(null);
      return;
    }

    await fetchUpcomingDemos(trainerId);
    setUpdatingDemoId(null);
  }

  function blockPendingSessionNavigation(event?: { preventDefault: () => void }) {
    if (!showNoteBox || !lastScannedHistoryId) return false;

    event?.preventDefault();
    setNoteMessage(
      "Complete the required session record before leaving this page.",
    );
    return true;
  }

  async function handleLogout() {
    if (blockPendingSessionNavigation()) return;

    await stopScanner();
    await supabase.auth.signOut();
    router.push("/login");
  }

  function extractQrToken(decodedText: string) {
    const cleanText = decodedText.trim();
    const match = cleanText.match(/FXA-[a-zA-Z0-9-]+/);
    return match ? match[0] : cleanText;
  }

  async function stopScanner() {
    cameraGenerationRef.current += 1;
    const scanner = scannerRef.current;

    try {
      if (scanner?.isScanning) {
        await scanner.stop();
      }

      if (scanner) {
        await scanner.clear();
      }
    } catch (error) {
      console.log("Scanner stop error:", error);
    } finally {
      scannerRef.current = null;
      // Keep the scan lock active until the current scan has fully finished.
      // startScanner() resets it before a new camera session begins.
      setCameraOpening(false);
      setScannerStarted(false);
    }
  }

  async function fetchClientsForHistory(logClientIds: string[]) {
    const nextClientMap = new Map<string, ClientInfo>();

    if (logClientIds.length === 0) {
      setClientMap(nextClientMap);
      return;
    }

    const names = await fetchClientNames(logClientIds);
    names.forEach((full_name, id) => nextClientMap.set(id, { id, profile_id: null, full_name, email: null }));

    setClientMap(nextClientMap);
  }

  async function loadHistoryPhotoUrls(logs: TrainerHistoryLog[]) {
    const photoLogs = logs.filter((log) => Boolean(log.photo_path));

    if (photoLogs.length === 0) {
      setHistoryPhotoUrls(new Map());
      return;
    }

    const nextMap = new Map<string, string>();

    await Promise.all(
      photoLogs.map(async (log) => {
        if (!log.photo_path) return;

        const { data, error } = await supabase.storage
          .from("session-photos")
          .createSignedUrl(log.photo_path, 60 * 60);

        if (error) {
          console.error(
            `Could not create signed photo URL for history ${log.id}:`,
            error.message,
          );
          return;
        }

        if (data?.signedUrl) {
          nextMap.set(log.id, data.signedUrl);
        }
      }),
    );

    setHistoryPhotoUrls(nextMap);
  }

  function getRequiredTopicLabel() {
    if (lastScannedType === "nutrition_follow_up") return "Follow-up topic";
    if (lastScannedStatus === "no_show") return "No-show topic / reason";
    if (lastScannedStatus === "late_cancel") return "Late-cancel topic / reason";
    return "Session topic";
  }

  function getRequiredContentLabel() {
    if (lastScannedType === "nutrition_follow_up") return "Follow-up content";
    if (lastScannedStatus === "no_show") return "Contact / follow-up action";
    if (lastScannedStatus === "late_cancel") return "Cancellation details / next action";
    return t("record.note");
  }

  function getRequiredContentPlaceholder() {
    if (lastScannedType === "nutrition_follow_up") {
      return "Example: Reviewed protein target, meal timing, hydration and next-week action items.";
    }

    if (lastScannedStatus === "no_show") {
      return "Example: Client did not arrive. Called at 6:10 PM, left a message and requested a new booking.";
    }

    if (lastScannedStatus === "late_cancel") {
      return "Example: Client cancelled 45 minutes before the session due to work. Rebook for Thursday.";
    }

    return "Example: Goblet squat 4x10, RDL 4x8, split squat 3x10/side, sled push 6 rounds. Keep squat depth controlled next time.";
  }

  async function fetchNoteClients() {
    const { data, error } = await supabase
      .from("clients")
      .select("id, profile_id, full_name, email")
      .order("full_name", { ascending: true });

    if (error) {
      console.error("Could not load clients for note history:", error.message);
      setNoteClients([]);
      return;
    }

    setNoteClients((data || []) as ClientInfo[]);
  }

  async function fetchClientLessonHistory(clientId: string) {
    const client = noteClients.find((item) => item.id === clientId);

    if (!client) {
      setSelectedClientHistory([]);
      setClientHistoryMessage("");
      return;
    }

    setLoadingClientHistory(true);
    setClientHistoryMessage("");

    const clientKeys = [client.id, client.profile_id].filter(
      (value): value is string => Boolean(value),
    );

    const { data, error } = await supabase
      .from("session_history")
      .select(
        "id, client_id, session_type, session_mode, status, message, session_topic, session_content, trainer_note, photo_path, remaining_after, created_at",
      )
      .in("client_id", clientKeys)
      .order("created_at", { ascending: false })
      .limit(12);

    if (error) {
      console.error("Could not load client lesson history:", error.message);
      setSelectedClientHistory([]);
      setClientHistoryMessage(error.message);
      setLoadingClientHistory(false);
      return;
    }

    setSelectedClientHistory((data || []) as TrainerHistoryLog[]);
    setLoadingClientHistory(false);
  }

  async function fetchTrainerStats(userId: string) {
    if (!isValidUuid(userId)) {
      console.error("Invalid staff UUID passed to fetchTrainerStats:", userId);
      setResult({
        type: "error",
        message: "Your staff account ID is invalid. Please sign out and sign in again.",
      });
      return;
    }

    const today = new Date(torontoInstant(businessDate())!);

    const { data: todayLogs, error: todayLogsError } = await supabase
      .from("session_history")
      .select("id, client_id, created_at, status, session_type")
      .eq("trainer_id", userId)
      .gte("created_at", today.toISOString())
      .order("created_at", { ascending: false });

    if (todayLogsError) {
      console.error(todayLogsError);
      setResult({
        type: "error",
        message: `Could not load today's stats: ${todayLogsError.message}`,
      });
      return;
    }

    const logsToday = (todayLogs || []) as Array<{
      id: string;
      client_id: string;
      created_at: string;
      status: string;
      session_type: SessionType | null;
    }>;
    const uniqueClients = new Set(logsToday.map((log) => log.client_id));
    const trainingLogs = logsToday.filter(
      (log) => (log.session_type || "training") === "training",
    );
    const completedTrainingCount = trainingLogs.filter(
      (log) => log.status === "success",
    ).length;
    const chargedTrainingCount = trainingLogs.filter((log) =>
      ["success", "no_show", "late_cancel"].includes(log.status),
    ).length;
    const nutritionCount = logsToday.filter(
      (log) =>
        log.session_type === "nutrition_follow_up" && log.status === "success",
    ).length;

    setSessionsToday(chargedTrainingCount);
    setTrainingSessionsToday(completedTrainingCount);
    setNutritionFollowsToday(nutritionCount);
    setClientsToday(uniqueClients.size);
    setLastScan(logsToday[0]?.created_at || null);

    const { data: recentLogs, error: recentLogsError } = await supabase
      .from("session_history")
      .select(
        "id, client_id, session_type, session_mode, status, message, session_topic, session_content, trainer_note, photo_path, remaining_after, created_at"
      )
      .eq("trainer_id", userId)
      .order("created_at", { ascending: false })
      .limit(20);

    if (recentLogsError) {
      console.error(recentLogsError);
      setResult({
        type: "error",
        message: `Could not load recent history: ${recentLogsError.message}`,
      });
      return;
    }

    const cleanLogs = (recentLogs || []) as TrainerHistoryLog[];
    setHistoryLogs(cleanLogs);
    await loadHistoryPhotoUrls(cleanLogs);

    const clientIds = Array.from(
      new Set(
        cleanLogs
          .map((log) => log.client_id)
          .filter((clientId): clientId is string => Boolean(clientId))
      )
    );

    await fetchClientsForHistory(clientIds);
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!trainerId) {
      setProfileMessage("Staff account not loaded.");
      return;
    }

    setSavingProfile(true);
    setProfileMessage("");

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.access_token) {
        router.push("/login");
        return;
      }

      const response = await fetch("/api/trainer/profile", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          full_name: editName,
          email: editEmail,
          phone: editPhone,
          password: editPassword,
        }),
      });

      const resultData: { error?: string } = await response.json();

      if (!response.ok) {
        setProfileMessage(resultData.error || "Could not update profile.");
        return;
      }

      setTrainerName(editName);
      setTrainerEmail(editEmail);
      setTrainerPhone(editPhone);
      setEditPassword("");
      setProfileMessage("Profile updated successfully.");
    } catch (error) {
      setProfileMessage(getErrorMessage(error));
    } finally {
      setSavingProfile(false);
    }
  }

  function clearSessionPhoto() {
    if (sessionPhotoPreview) {
      URL.revokeObjectURL(sessionPhotoPreview);
    }

    setSessionPhoto(null);
    setSessionPhotoPreview("");
  }

  function handleSessionPhotoChange(file: File | null) {
    clearSessionPhoto();

    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setNoteMessage("Please choose an image file.");
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      setNoteMessage("Photo is too large. Please choose an image under 15 MB.");
      return;
    }

    setNoteMessage("");
    setSessionPhoto(file);
    setSessionPhotoPreview(URL.createObjectURL(file));
  }

  async function compressSessionPhoto(file: File) {
    const bitmap = await createImageBitmap(file);
    const maxDimension = 1600;
    const scale = Math.min(
      1,
      maxDimension / Math.max(bitmap.width, bitmap.height),
    );

    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext("2d");

    if (!context) {
      bitmap.close();
      throw new Error("Could not prepare the session photo.");
    }

    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error("Could not compress the session photo."));
        },
        "image/jpeg",
        0.78,
      );
    });

    return blob;
  }

  async function uploadSessionPhoto(historyId: string) {
    if (!sessionPhoto) return null;
    if (!isValidUuid(trainerId)) {
      throw new Error("Staff account ID is invalid.");
    }

    const compressedPhoto = await compressSessionPhoto(sessionPhoto);
    const photoPath = `${trainerId}/${historyId}/${Date.now()}.jpg`;

    const { error: uploadError } = await supabase.storage
      .from("session-photos")
      .upload(photoPath, compressedPhoto, {
        contentType: "image/jpeg",
        cacheControl: "3600",
        upsert: false,
      });

    if (uploadError) throw uploadError;

    return photoPath;
  }

  async function saveTrainerNote() {
    const pending = pendingScanRef.current;
    if (saveLockRef.current || !pending || !isValidUuid(lastScannedHistoryId)) return;
    const cleanTopic=sessionTopic.trim()||t(lastScannedType==="nutrition_follow_up"?"record.defaultFollow":lastScannedStatus==="no_show"?"scan.noShow":lastScannedStatus==="late_cancel"?"scan.lateCancel":"record.defaultTopic"), cleanContent=sessionContent.trim();
    if(!cleanContent){setNoteMessage(t("workout.needNote"));return;}
    saveLockRef.current=true;setSavingNote(true);setNoteMessage("");
    try {
      if(sessionPhoto && !pending.photoPath) {
        pending.photoPath=await uploadSessionPhoto(pending.requestId);
        try { const key=`fxa-session-draft:${trainerId}`;const stored=JSON.parse(window.sessionStorage.getItem(key)||"{}");window.sessionStorage.setItem(key,JSON.stringify({...stored,pending})); } catch { /* The current in-memory draft is retained. */ }
      }
      // A checked-in session goes through its check-in; the server then calls the same function.
      if(pending.checkinId){
        const {error:modeError}=await supabase.rpc("set_checkin_mode",{p_id:pending.checkinId,p_mode:recordMode});
        if(modeError)throw modeError;
      }
      const {data,error}=pending.checkinId?await supabase.rpc("finalize_checkin",{p_id:pending.checkinId,p_topic:cleanTopic,p_content:cleanContent,p_note:trainerNote.trim()||null,p_photo_path:pending.photoPath}):await supabase.rpc("finalize_session",{
        p_request_id:pending.requestId,p_qr_token:pending.qr,p_session_type:lastScannedType,
        p_session_status:lastScannedStatus,p_topic:cleanTopic,p_content:cleanContent,
        p_note:trainerNote.trim()||null,p_photo_path:pending.photoPath,p_booking_id:pending.bookingId,
        p_session_mode:lastScannedType==="training"?recordMode:null
      });
      if(error)throw error;
      // Saved earlier but the answer was lost: the server returns that session, maybe with older words.
      if(!isValidUuid(data?.history_id)||(!pending.checkinId&&(data.session_topic!==cleanTopic||data.session_content!==cleanContent)))throw new Error("Could not verify the saved session. Retry this form; do not scan again.");
      setLastScannedRemaining(data.remaining_after ?? null);
      setResult({type:"success",message:`SESSION COMPLETE - ${lastScannedClientName}. Content saved; session balance verified.`});
      // The new number comes from the saved result, the old one from the scan before it.
      const left=lastScannedType==="training"&&typeof data.remaining_after==="number"?data.remaining_after:null;
      void prepareCelebrations().then(()=>playBadge({value:t("celebrate.sessionSaved"),label:left===null?lastScannedClientName:t("celebrate.sessionLeft",{name:lastScannedClientName,count:left}),roll:left!==null&&lastScannedRemaining!==null&&lastScannedRemaining!==left?{from:lastScannedRemaining,to:left}:null}));
      pendingScanRef.current=null;
      window.sessionStorage.removeItem(`fxa-session-draft:${trainerId}`);
      closeRecord();
      if(isValidUuid(trainerId))await fetchTrainerStats(trainerId);
      if(selectedNoteClientId)await fetchClientLessonHistory(selectedNoteClientId);
    } catch(error){
      const hint=(error as DbError)?.hint;
      if(pending.checkinId&&(hint==="record_late"||hint==="closed")){
        // Too late, or no longer open: nothing was charged and there is nothing left to retry.
        closeRecord();setLastScannedClientName("");setResult({type:"error",message:checkinError(error as DbError,t)});toScanTop();
      }else setNoteMessage(pending.checkinId?`${getErrorMessage(error)} ${t("checkin.retryKept")}`:hint?checkinError(error as DbError,t):`${getErrorMessage(error)} Your form is retained. Retry Save & Finish with the same details.`);
    }
    finally{saveLockRef.current=false;setSavingNote(false);}
  }

  function closeRecord(){
    pendingScanRef.current=null;
    window.sessionStorage.removeItem(`fxa-session-draft:${trainerId}`);
    setShowNoteBox(false);setSessionTopic("");setSessionContent("");setTrainerNote("");clearSessionPhoto();setLastScannedHistoryId(null);setNoteMessage("");
    setRecordDue(null);setCheckinTick((n)=>n+1);
    setScanType("training");setOnlineRecord(false);setCopiedFrom(null);setShowExtras(false);
  }

  // The next step replaces a long form: bring its start into view.
  const toScanTop=()=>window.setTimeout(()=>document.getElementById("scan")?.scrollIntoView({block:"start"}),80);

  /** The staff choice, then the client's setting, then the role. Staff can still switch in the form. */
  function showMode(picked:SessionMode|null|undefined,ofClient:ClientMode|null|undefined){
    setClientMode(ofClient??null);setRecordMode(startMode(picked,ofClient,trainerRole));
  }

  /** Verified: opens the session record, with what was typed before or the workout recorded today. */
  function openRecord(checkin:Checkin){
    setWaiting(null);setActiveMobileTab("scan");setResult({type:"",message:""});setNoteMessage("");
    pendingScanRef.current={qr:"",requestId:checkin.id,photoPath:null,bookingId:null,checkinId:checkin.id};
    showMode(checkin.session_mode,checkin.client_mode);
    setLastScannedHistoryId(checkin.id);setLastScannedType("training");setLastScannedStatus("success");
    setLastScannedClientId(checkin.client_id);setLastScannedClientName(checkin.client_name);setLastScannedRemaining(checkin.remaining);setLastScannedAt(checkin.verified_at);
    setSessionTopic(checkin.draft?.topic||"");setSessionContent(checkin.draft?.content||"");setTrainerNote(checkin.draft?.note||"");
    setRecordDue(checkin.record_due_at?{id:checkin.id,at:checkin.record_due_at}:null);setShowNoteBox(true);toScanTop();
    if(!checkin.draft?.content)void todaysWorkoutRecord(checkin.client_id).then((prefill)=>{
      if(!prefill||pendingScanRef.current?.checkinId!==checkin.id)return;
      setSessionTopic((current)=>current||prefill.topic);setSessionContent((current)=>current||prefill.content);
    });
  }

  async function showCheckin(id:string){
    if(pendingScanRef.current)return;
    const {data,error}=await reopenCheckin(id);
    setCheckinTick((n)=>n+1);
    if(error)return setResult({type:"error",message:checkinError(error,t)});
    const checkin=data as Checkin;
    setActiveMobileTab("scan");
    if(checkin.status==="verified")openRecord(checkin);
    else{setResult({type:"",message:""});setWaiting(checkin);toScanTop();}
  }

  async function finishLater(){
    const id=pendingScanRef.current?.checkinId;
    if(!id||savingNote)return;
    setSavingNote(true);
    const {error:modeError}=await supabase.rpc("set_checkin_mode",{p_id:id,p_mode:recordMode});
    if(modeError){setSavingNote(false);return setNoteMessage(checkinError(modeError,t));}
    const {data,error}=await supabase.rpc("save_checkin_draft",{p_id:id,p_topic:sessionTopic,p_content:sessionContent,p_note:trainerNote});
    setSavingNote(false);
    if(error&&(error as DbError).hint!=="record_late")return setNoteMessage(checkinError(error,t));
    const name=lastScannedClientName;
    closeRecord();setLastScannedClientName("");
    setResult(error?{type:"error",message:checkinError(error,t)}:{type:"",message:""});
    if(!error)setLaterMessage(t("checkin.savedForLater",{name,time:time(data as string)}));
    toScanTop();
  }

  async function startScanner(
    requestedMode: SessionType = "training",
    requestedStatus: SessionStatus = selectedSessionStatus,
  ) {
    if (showNoteBox || lastScannedHistoryId) {
      setResult({
        type: "error",
        message:
          "Complete the required session record before scanning another client.",
      });
      setActiveMobileTab("scan");
      return;
    }

    if (scannerStarted || scannerRef.current || cameraStartRef.current) return;

    const environmentIssue = getCameraEnvironmentIssue();
    if (environmentIssue) {
      setActiveMobileTab("scan");
      setResult({ type: "error", message: environmentIssue });
      return;
    }

    const nextMode: SessionType = requestedMode;

    const nextStatus: SessionStatus =
      nextMode === "nutrition_follow_up" ? "success" : requestedStatus;

    setActiveMobileTab("scan");
    setScanMode(nextMode);
    setActiveScanStatus(nextStatus);
    setResult({ type: "", message: "" });
    setWaiting(null);
    setLaterMessage("");
    setNoteMessage("");
    setShowNoteBox(false);
    setSessionTopic("");
    setSessionContent("");
    setTrainerNote("");
    clearSessionPhoto();
    setLastScannedHistoryId(null);
    setLastScannedClientId("");
    setLastScannedClientName("");
    setLastScannedRemaining(null);
    setLastScannedAt(null);
    scanningLockRef.current = false;

    cameraStartRef.current=true;
    const cameraGeneration=++cameraGenerationRef.current;
    const qrSize = Math.min(
      320,
      Math.max(
        220,
        Math.floor(
          (typeof window !== "undefined" ? Math.min(window.innerWidth, 430) : 360) *
            0.72,
        ),
      ),
    );

    const qrbox = { width: qrSize, height: qrSize };

    const onScanSuccess = async (decodedText: string) => {
      if (scanningLockRef.current || cameraGeneration !== cameraGenerationRef.current) return;
      scanningLockRef.current = true;

      const qrToken = extractQrToken(decodedText);

      try {
        await stopScanner();
        await markSession(qrToken, nextMode, nextStatus, false, true);
      } catch (error) {
        console.error("Scan processing error:", error);
        setResult({
          type: "error",
          message: getErrorMessage(error) || "Unable to process this scan.",
        });
      }
    };

    try {
      // The camera UI is rendered only after scannerStarted becomes true.
      // html5-qrcode checks for #qr-reader inside its constructor and throws
      // a STRING (not an Error) when the element is missing. Waiting for the
      // next React paint prevents the mobile-only mount race that previously
      // surfaced as "Unknown error" immediately after tapping Start Scan.
      setCameraOpening(true);
      setScannerStarted(true);
      await waitForDomElement("qr-reader");

      const scanner = await createQrReader("qr-reader");
      scannerRef.current = scanner;

      try {
        await startQrReader(scanner, qrbox, onScanSuccess);
        if(cameraGeneration !== cameraGenerationRef.current){if(scanner.isScanning)await scanner.stop();scanner.clear();return;}
        setCameraOpening(false);
      } catch (firstError) {
        const firstMessage = getCameraStartErrorMessage(firstError).toLowerCase();
        const shouldNotRetry =
          firstMessage.includes("permission was denied") ||
          firstMessage.includes("not a secure context") ||
          firstMessage.includes("no available camera was found");

        if (shouldNotRetry) throw firstError;

        const cameras = await Html5Qrcode.getCameras();
        if (!cameras.length) throw firstError;

        const preferredCamera =
          cameras.find((camera) =>
            /(back|rear|environment)/i.test(camera.label || ""),
          ) || cameras[cameras.length - 1];

        await startQrReader(scanner, qrbox, onScanSuccess, preferredCamera.id);
        if(cameraGeneration !== cameraGenerationRef.current){if(scanner.isScanning)await scanner.stop();scanner.clear();return;}
        setCameraOpening(false);
      }
    } catch (error) {
      console.error("Camera start error:", error);
      const scanner = scannerRef.current;

      try {
        if (scanner?.isScanning) await scanner.stop();
        if (scanner) await scanner.clear();
      } catch (cleanupError) {
        console.log("Scanner cleanup error:", cleanupError);
      }

      scannerRef.current = null;
      scanningLockRef.current = false;
      setCameraOpening(false);
      setScannerStarted(false);
      setResult({
        type: "error",
        message: getCameraStartErrorMessage(error),
      });
    } finally { cameraStartRef.current=false; }
  }

  async function todaysWorkoutRecord(clientId:string):Promise<{topic:string;content:string}|null>{
    try{
      const start=torontoInstant(businessDate());
      if(!start)return null;
      const {data,error}=await supabase.from("workout_sessions")
        .select("performed_at, notes, client_workouts(title), workout_set_logs(exercise_name, set_no, weight_kg, reps)")
        .eq("client_id",clientId).eq("mode","pt").gte("performed_at",start)
        .order("performed_at",{ascending:false}).limit(1).maybeSingle();
      if(error||!data)return null;
      const row=data as unknown as {notes:string|null;client_workouts:{title:string}|null;workout_set_logs:{exercise_name:string;set_no:number;weight_kg:number|null;reps:number|null}[]};
      const groups=new Map<string,string[]>();
      for(const log of [...row.workout_set_logs].sort((a,b)=>a.set_no-b.set_no)){
        groups.set(log.exercise_name,[...(groups.get(log.exercise_name)||[]),`${log.weight_kg??"-"}kg x ${log.reps??"-"}`]);
      }
      const content=[...[...groups.entries()].map(([name,sets])=>`${name}: ${sets.join(", ")}`),row.notes?.trim()||""].filter(Boolean).join("\n");
      return content?{topic:row.client_workouts?.title||"Workout",content}:null;
    }catch{return null;}
  }

  // Opened by "Save and scan": the camera starts by itself, once.
  const startOnOpen=useRef(false);
  useEffect(()=>{
    if(!trainerId||startOnOpen.current||new URLSearchParams(window.location.search).get("start")!=="1")return;
    startOnOpen.current=true;
    const url=new URL(window.location.href);url.searchParams.delete("start");window.history.replaceState(null,"",url);
    void Promise.resolve().then(()=>startScanner("training","success"));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the coach is known
  },[trainerId]);

  function showFinished(saved:Exclude<SavedSession,{state:"none"}>){
    toScanTop();setCheckinTick((n)=>n+1);
    if(saved.state==="already"){setLastScannedClientName("");setLaterMessage(t("scan.already",{name:saved.client_name,time:time(saved.at)}));return;}
    setLastScannedType("training");setLastScannedStatus("success");setRecordMode("offline");
    setLastScannedClientId(saved.client_id);setLastScannedClientName(saved.client_name);setLastScannedRemaining(saved.remaining);setLastScannedAt(new Date().toISOString());
    setResult({type:"success",message:t("scan.finished",{name:saved.client_name,title:saved.title,count:saved.remaining??0})});
    void prepareCelebrations().then(()=>playBadge({value:t("celebrate.sessionSaved"),label:t("celebrate.sessionLeft",{name:saved.client_name,count:saved.remaining??0}),roll:saved.remaining===null?null:{from:saved.remaining+1,to:saved.remaining}}));
    if(isValidUuid(trainerId))void fetchTrainerStats(trainerId);
  }

  async function markSession(qrToken:string,sessionType:SessionType,sessionStatus:SessionStatus,online=false,scanned=false) {
    if(pendingScanRef.current)return;
    try {
      if(qrToken.startsWith(CLIENT_CODE)){
        if(sessionType==="training"){
          if(sessionStatus!=="success")throw new Error(t("checkin.absentHint"));
          const {data,error}=await startCheckin(qrToken,new URLSearchParams(window.location.search).get("bookingId"));
          if(error)throw new Error(checkinError(error,t));
          const checkin=data as Checkin;
          // A scan means the client is here. The form can still correct it.
          if(!checkin.session_mode){
            const {error:modeError}=await supabase.rpc("set_checkin_mode",{p_id:checkin.id,p_mode:"offline"});
            if(modeError)throw modeError;
            checkin.session_mode="offline";
          }
          setCheckinTick((n)=>n+1);
          if(checkin.status==="verified")openRecord(checkin);else{setWaiting(checkin);toScanTop();}
          return;
        }
        // Nutrition follow-ups keep their own flow, with the code it expects.
        const {data,error}=await supabase.rpc("resolve_client_code",{p_token:qrToken});
        if(error)throw new Error(checkinError(error,t));
        qrToken=String(data);
      }else if(scanned){
        // Only today's code counts; a photo of an earlier one is refused.
        if(sessionType==="training"&&sessionStatus==="success"){
          // The workout was saved before: this scan records and charges it, no form.
          const {data,error}=await supabase.rpc("finish_saved_session",{p_code:qrToken,p_booking_id:new URLSearchParams(window.location.search).get("bookingId")});
          if(error)throw new Error(checkinError(error,t));
          const saved=data as SavedSession;
          if(saved.state!=="none")return showFinished(saved);
          qrToken=saved.qr;
        }else{
          const {data,error}=await supabase.rpc("scan_client_code",{p_code:qrToken});
          if(error)throw new Error(checkinError(error,t));
          qrToken=String(data);
        }
      }
      const {data,error}=await supabase.rpc("fxa_preview_session",{p_qr_token:qrToken.trim(),p_session_type:sessionType,p_session_status:sessionType==="nutrition_follow_up"?"success":sessionStatus});
      if(error)throw new Error(checkinError(error,t));
      if(!isValidUuid(data?.client_id))throw new Error("Invalid scan response.");
      if(sessionType==="training"&&sessionStatus==="success"){
        if(online){
          const {data:allowed}=await supabase.rpc("online_session_allowed",{p_client_id:data.client_id});
          if(allowed!==true)throw new Error(t("checkin.err.online_not_allowed"));
        }else{
          // An old code of a client who now checks in with the app: say so before anything is typed.
          const {data:required}=await supabase.rpc("checkin_required",{p_client_id:data.client_id});
          if(required===true)throw new Error(t("checkin.err.needs_checkin"));
        }
      }
      showMode(online?"online":"offline",data.client_mode);
      const id=crypto.randomUUID();
      const bookingId=new URLSearchParams(window.location.search).get("bookingId");
      pendingScanRef.current={qr:qrToken.trim(),requestId:id,photoPath:null,bookingId,online};setOnlineRecord(online);setCopiedFrom(null);
      setLastScannedHistoryId(id);setLastScannedType(sessionType);setLastScannedStatus(sessionType==="nutrition_follow_up"?"success":sessionStatus);
      setLastScannedClientId(data.client_id);setLastScannedClientName(data.client_name);setLastScannedRemaining(data.remaining_after);setLastScannedAt(new Date().toISOString());
      setSessionTopic("");setSessionContent("");setTrainerNote("");setNoteMessage("");setShowNoteBox(true);if(online)toScanTop();
      setResult(online?{type:"",message:""}:{type:"success",message:`QR VERIFIED - ${data.client_name}. No session has been deducted. Add Topic and Content, then tap Save & Finish.`});
      if(sessionType==="training"){
        // The PT recorded the workout before scanning: reuse it as the session record.
        let prefill=await todaysWorkoutRecord(data.client_id);
        if(online&&sessionStatus!=="success"){
          const text=t(sessionStatus==="no_show"?"scan.noShow":"scan.lateCancel");
          prefill={topic:text,content:text};
        }else if(online&&!prefill){
          const {data:last}=await supabase.rpc("online_prefill",{p_client_id:data.client_id});
          const row=(last as {topic:string;content:string;at:string}[]|null)?.[0];
          if(row&&pendingScanRef.current?.requestId===id){prefill=row;setCopiedFrom(row.at);}
        }
        if(prefill){setSessionTopic(current=>current||prefill.topic);setSessionContent(current=>current||prefill.content);}
      }
    }catch(error){setResult({type:"error",message:`${getErrorMessage(error)} No session was deducted.`});}
  }

  useEffect(()=>{
    if(!trainerId || pendingScanRef.current)return;
    let alive=true;Promise.resolve().then(()=>{if(!alive)return;try{const raw=window.sessionStorage.getItem(`fxa-session-draft:${trainerId}`);if(!raw)return;const d=JSON.parse(raw);
      if(!isValidUuid(d.pending?.requestId)||!isValidUuid(d.clientId))return;
      pendingScanRef.current=d.pending;setLastScannedHistoryId(d.pending.requestId);setLastScannedClientId(d.clientId);setLastScannedClientName(d.name);setLastScannedType(d.type);setLastScannedStatus(d.status);if(d.mode)setRecordMode(d.mode);setOnlineRecord(Boolean(d.pending.online));setClientMode(d.clientMode||null);setSessionTopic(d.topic||"");setSessionContent(d.content||"");setTrainerNote(d.note||"");setLastScannedRemaining(d.remaining);setLastScannedAt(d.at||null);if(d.pending.checkinId&&d.due)setRecordDue({id:d.pending.checkinId,at:d.due});setShowNoteBox(true);setActiveMobileTab("scan");
    }catch{window.sessionStorage.removeItem(`fxa-session-draft:${trainerId}`);}});return()=>{alive=false;};
  },[trainerId]);
  useEffect(()=>{
    if(!trainerId||!pendingScanRef.current||!showNoteBox)return;
    const draft={pending:pendingScanRef.current,clientId:lastScannedClientId,name:lastScannedClientName,type:lastScannedType,status:lastScannedStatus,mode:recordMode,clientMode,topic:sessionTopic,content:sessionContent,note:trainerNote,remaining:lastScannedRemaining,at:lastScannedAt,due:recordDue?.at||null};
    try { window.sessionStorage.setItem(`fxa-session-draft:${trainerId}`,JSON.stringify(draft)); } catch { /* Restricted storage must not crash the scanner. */ }
  },[trainerId,showNoteBox,lastScannedClientId,lastScannedClientName,lastScannedType,lastScannedStatus,recordMode,clientMode,sessionTopic,sessionContent,trainerNote,lastScannedRemaining,lastScannedAt,recordDue]);
  useEffect(()=>{
    if(!trainerId)return;
    let alive=true;
    void Promise.resolve().then(()=>{
      if(!alive)return;
      try{const last=window.localStorage.getItem(`fxa-follow-mode:${trainerId}`);if(last==="online"||last==="offline")setPickedMode((now)=>now??last);}catch{ /* Only a convenience. */ }
    });
    return()=>{alive=false;};
  },[trainerId]);
  // Opened from the list of open check-ins on another screen.
  const openFromLink=useRef(showCheckin);
  useEffect(()=>{openFromLink.current=showCheckin;});
  useEffect(()=>{
    if(!trainerId)return;
    const id=new URLSearchParams(window.location.search).get("checkin");
    if(!id||!isValidUuid(id))return;
    window.history.replaceState(null,"","/trainer/scan?tab=scan");
    const timer=window.setTimeout(()=>void openFromLink.current(id),0);
    return()=>window.clearTimeout(timer);
  },[trainerId]);


  useEffect(() => {
    let alive = true;

    async function protectTrainerScanPage() {
      const { user, role } = await getCurrentUserRole();

      if (!alive) return;

      if (!user) {
        setCheckingMessage("Redirecting to login...");
        router.push("/login");
        return;
      }

      if (role === "client") {
        setCheckingMessage("Redirecting to client portal...");
        router.push("/client");
        return;
      }

      const cleanRole = normalizeScannerRole(role);

      if (!canScanClients(cleanRole)) {
        setCheckingMessage("Redirecting to login...");
        await supabase.auth.signOut();
        router.push("/login");
        return;
      }

      if (!isValidUuid(user.id)) {
        setCheckingMessage("Invalid account ID. Redirecting to login...");
        await supabase.auth.signOut();
        router.push("/login");
        return;
      }

      setTrainerId(user.id);
      setTrainerRole(cleanRole);

      let trainerProfile: TrainerProfile | null = null;

      const profileWithPhoto = await supabase
        .from("profiles")
        .select("full_name, email, phone, profile_photo_path")
        .eq("id", user.id)
        .maybeSingle();

      if (!profileWithPhoto.error) {
        trainerProfile = profileWithPhoto.data as TrainerProfile | null;
      } else {
        console.warn(
          "Profile photo column is not available yet. Falling back to the existing profile fields:",
          profileWithPhoto.error.message,
        );

        const fallbackProfile = await supabase
          .from("profiles")
          .select("full_name, email, phone")
          .eq("id", user.id)
          .maybeSingle();

        if (fallbackProfile.error) console.error(fallbackProfile.error);
        trainerProfile = fallbackProfile.data
          ? {
              ...fallbackProfile.data,
              profile_photo_path: null,
            }
          : null;
      }

      const name = trainerProfile?.full_name || user.email || "Staff";
      const email = trainerProfile?.email || user.email || "";
      const phone = trainerProfile?.phone || "";

      setTrainerName(name);
      setTrainerEmail(email);
      setTrainerPhone(phone);
      setEditName(name);
      setEditEmail(email);
      setEditPhone(phone);
      await loadTrainerPhoto(trainerProfile?.profile_photo_path);

      await Promise.all([
        fetchTrainerStats(user.id),
        fetchUpcomingDemos(user.id),
        fetchNoteClients(),
      ]);

      if (alive) setCheckingRole(false);
    }

    protectTrainerScanPage();

    return () => {
      alive = false;
      void stopScanner();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  useEffect(() => {
    if (!showNoteBox || !lastScannedHistoryId) return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [showNoteBox, lastScannedHistoryId]);

  // Lets the welcome after signing in open onto a finished page.
  useEffect(() => {
    if (!checkingRole) window.dispatchEvent(new Event(HOME_READY));
  }, [checkingRole]);

  if (checkingRole) {
    return (
      <main className="min-h-screen bg-black px-4 py-6 text-white">
        <div className="mx-auto flex min-h-[75vh] max-w-md items-center justify-center">
          <div className="text-center">
            <div className="mx-auto h-12 w-12 animate-spin rounded-full border-2 border-white/10 border-t-yellow-400" />
            <p className="mt-4 text-sm font-semibold text-yellow-400">
              {checkingMessage}
            </p>
          </div>
        </div>
      </main>
    );
  }


  const onlineList = scanType === "training" && (pickedMode ?? defaultMode(trainerRole)) === "online";

  return (
    <main className="min-h-screen bg-black pb-24 text-white md:pb-8">
      <style jsx global>{`
        html,
        body {
          background: #000;
        }

        * {
          -webkit-tap-highlight-color: transparent;
        }

        #qr-reader {
          border: 0 !important;
        }

        #qr-reader video {
          object-fit: cover;
          border-radius: 22px !important;
          object-fit: cover !important;
        }

        #qr-reader img {
          display: none !important;
        }

        #qr-reader__scan_region {
          background: #080808 !important;
        }

        #qr-reader__dashboard {
          border: 0 !important;
          background: #080808 !important;
          color: #fff !important;
          padding: 12px !important;
        }

        #qr-reader__dashboard button,
        #qr-reader__dashboard select {
          border-radius: 12px !important;
        }

        ::-webkit-scrollbar {
          width: 6px;
          height: 6px;
        }

        ::-webkit-scrollbar-track {
          background: #090909;
        }

        ::-webkit-scrollbar-thumb {
          background: #fcb426;
          border-radius: 999px;
        }
      `}</style>

      <div className="mx-auto max-w-6xl px-4 pb-8 pt-4 md:px-6 md:pt-6">
        <header id="home" className={`${activeMobileTab === "home" ? "block" : "hidden"} mb-5 md:mb-7 md:block`}>
          <div className="flex items-center justify-between gap-4">
            <FXABrandLogo className="h-8 sm:h-9" />

            <div className="flex items-center gap-2">
              <span className="hidden rounded-full border border-white/10 bg-[#101010] px-3 py-2 text-[11px] font-bold uppercase tracking-[0.16em] text-zinc-400 sm:inline-flex">
                {getRoleLabel(trainerRole)}
              </span>
              <button
                type="button"
                onClick={handleLogout}
                className="rounded-xl border border-white/10 bg-[#101010] px-3 py-2 text-xs font-bold text-zinc-300 transition hover:border-red-400/50 hover:text-red-300"
              >
                Log out
              </button>
            </div>
          </div>

          <div className="mt-5"><ChatLink href="/coaching/chat" look="row" /><NutritionAlerts compact /></div>
          <div className="mt-7 grid gap-5 lg:grid-cols-[1fr_230px] lg:items-end">
            <div>
              <p className="text-xl font-medium text-zinc-400 md:text-2xl">
                {greeting},
              </p>
              <h1 className="mt-1 text-4xl font-black tracking-tight text-yellow-400 md:text-5xl">
                {getFirstName(trainerName || "Coach")} 👋
              </h1>
              <p className="mt-3 max-w-xl text-sm leading-6 text-zinc-300 md:text-base">
                {motivationQuote}
              </p>
              <p className="mt-2 text-xs font-semibold uppercase tracking-[0.14em] text-zinc-600">
                {performanceLabel} · {performanceMessage}
              </p>
              <div className="mt-4 grid max-w-md grid-cols-2 gap-2">
                <Link href="/coaching/session" className="col-span-2 flex min-h-14 items-center justify-center rounded-2xl bg-yellow-400 px-3 text-base font-black text-black">
                  {t("session.start")}
                </Link>
                <Link href="/trainer/today" className="flex min-h-12 items-center justify-center rounded-2xl border border-white/15 bg-[#111] px-3 text-sm font-bold text-white">
                  {t("trainer.today")}
                </Link>
                <Link href="/coaching/library" className="flex min-h-12 items-center justify-center rounded-2xl border border-white/15 bg-[#111] px-3 text-sm font-bold text-white">
                  {t("workout.library")}
                </Link>
                <Link href="/coaching/meals" className="flex min-h-12 items-center justify-center rounded-2xl border border-white/15 bg-[#111] px-3 text-sm font-bold text-white">
                  {t("nav.mealReview")}
                </Link>
                <button type="button" onClick={() => void openMobileTab("client")} className="flex min-h-12 items-center justify-center rounded-2xl border border-white/15 bg-[#111] px-3 text-sm font-bold text-white md:hidden">
                  {t("scan.clientsTab")}
                </button>
                <button type="button" onClick={() => void openMobileTab("profile")} className="flex min-h-12 items-center justify-center rounded-2xl border border-white/15 bg-[#111] px-3 text-sm font-bold text-white md:hidden">
                  {t("scan.profileTab")}
                </button>
                <Link href="/staff" className="flex min-h-12 items-center justify-center rounded-2xl border border-white/15 bg-[#111] px-3 text-sm font-bold text-white">
                  {t("nav.staffTools")}
                </Link>
              </div>
            </div>

            <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-[#111] p-3 lg:flex-col lg:items-stretch lg:text-center">
              <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-full border-2 border-yellow-400 bg-yellow-400 text-black lg:mx-auto">
                {trainerPhotoUrl ? (
                  <img
                    src={trainerPhotoUrl}
                    alt={`${trainerName || "Trainer"} profile`}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-lg font-black">
                    {getInitials(trainerName || trainerEmail || "FX")}
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-white">
                  {trainerName || "Staff"}
                </p>
                <p className="mt-1 text-[10px] font-black uppercase tracking-[0.12em] text-yellow-400">
                  {getRoleLabel(trainerRole)}
                </p>
              </div>
            </div>
          </div>

          <section className="mt-8">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-xs font-black uppercase tracking-[0.14em] text-zinc-300">
                Today Overview
              </p>
              <Link
                href="/history"
                onClick={(event) => blockPendingSessionNavigation(event)}
                className="text-xs font-bold text-yellow-400 hover:text-yellow-300"
              >
                See all
              </Link>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:gap-3">
              <div className="rounded-2xl border border-yellow-400/35 bg-[#10100c] p-4 text-center">
                <div className="mx-auto flex h-8 w-8 items-center justify-center rounded-lg bg-yellow-400/10 text-lg text-yellow-400">
                  ◫
                </div>
                <p className="mt-2 text-2xl font-black text-yellow-400">
                  {sessionsToday}
                </p>
                <p className="mt-1 text-[10px] font-semibold text-zinc-300">
                  Charged Sessions
                </p>
              </div>

              <div className="rounded-2xl border border-emerald-400/25 bg-[#0b110d] p-4 text-center">
                <div className="mx-auto flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-400/10 text-lg text-emerald-300">
                  ✓
                </div>
                <p className="mt-2 text-2xl font-black text-emerald-300">
                  {trainingSessionsToday}
                </p>
                <p className="mt-1 text-[10px] font-semibold text-zinc-300">
                  Training Sessions
                </p>
              </div>

              <div className="rounded-2xl border border-cyan-400/25 bg-[#091011] p-4 text-center">
                <div className="mx-auto flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-400/10 text-lg text-cyan-300">
                  ◌
                </div>
                <p className="mt-2 text-2xl font-black text-cyan-300">
                  {nutritionFollowsToday}
                </p>
                <p className="mt-1 text-[10px] font-semibold text-zinc-300">
                  Nutrition Follow-ups
                </p>
              </div>

              <div className="rounded-2xl border border-purple-400/25 bg-[#100b12] p-4 text-center">
                <div className="mx-auto flex h-8 w-8 items-center justify-center rounded-lg bg-purple-400/10 text-lg text-purple-300">
                  ●
                </div>
                <p className="mt-2 text-2xl font-black text-purple-300">
                  {clientsToday}
                </p>
                <p className="mt-1 text-[10px] font-semibold text-zinc-300">
                  Clients Today
                </p>
              </div>
            </div>
          </section>

          <section className="mt-7">
            <p className="mb-3 text-xs font-black uppercase tracking-[0.14em] text-zinc-300">
              Quick Actions
            </p>
            <div className="grid grid-cols-4 gap-2 md:max-w-2xl md:gap-3">
              <button
                type="button"
                onClick={() => openMobileTab("scan")}
                className="min-h-[78px] rounded-2xl border border-yellow-400/35 bg-[#121212] px-2 py-3 text-center transition hover:border-yellow-400 hover:bg-yellow-400/10 active:scale-[0.98]"
              >
                <div className="text-xl text-yellow-400">⌗</div>
                <p className="mt-2 text-[10px] font-bold text-white sm:text-xs">
                  Scan QR
                </p>
              </button>
              <button
                type="button"
                onClick={() => openMobileTab("client")}
                className="min-h-[78px] rounded-2xl border border-white/10 bg-[#121212] px-2 py-3 text-center transition hover:border-yellow-400/50 active:scale-[0.98]"
              >
                <div className="text-xl text-yellow-400">▤</div>
                <p className="mt-2 text-[10px] font-bold leading-4 text-white sm:text-xs">
                  Client History
                </p>
              </button>
              <Link
                href="/trainer/calendar"
                onClick={(event) => blockPendingSessionNavigation(event)}
                className="flex min-h-[78px] flex-col items-center justify-center rounded-2xl border border-white/10 bg-[#121212] px-2 py-3 text-center transition hover:border-yellow-400/50 active:scale-[0.98]"
              >
                <div className="text-xl text-yellow-400">□</div>
                <p className="mt-2 text-[10px] font-bold text-white sm:text-xs">
                  Calendar
                </p>
              </Link>
              <button
                type="button"
                onClick={() => openMobileTab("profile")}
                className="min-h-[78px] rounded-2xl border border-white/10 bg-[#121212] px-2 py-3 text-center transition hover:border-yellow-400/50 active:scale-[0.98]"
              >
                <div className="text-xl text-yellow-400">●</div>
                <p className="mt-2 text-[10px] font-bold text-white sm:text-xs">
                  Profile
                </p>
              </button>
            </div>

            <Link
              href="/work"
              onClick={(event) => blockPendingSessionNavigation(event)}
              className="mt-3 flex min-h-[64px] items-center justify-between gap-4 rounded-2xl border border-yellow-400/30 bg-yellow-400/[0.06] px-4 py-3 transition hover:border-yellow-400/60 hover:bg-yellow-400/[0.10] active:scale-[0.99]"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-yellow-400 text-lg font-black text-black">✓</div>
                <div className="min-w-0">
                  <p className="text-sm font-black text-white">Daily Work Check-in</p>
                  <p className="mt-0.5 truncate text-[11px] text-zinc-500">Scan staff QR, view assigned tasks, submit daily report</p>
                </div>
              </div>
              <span className="shrink-0 text-xl text-yellow-400">›</span>
            </Link>
          </section>

          <section className="mt-5 rounded-2xl border border-cyan-400/20 bg-[#0d1010] p-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-[11px] font-black uppercase tracking-[0.13em] text-cyan-300">
                  Upcoming Demos
                </p>
                <p className="mt-1 text-xs font-semibold text-emerald-300">
                  Next 7 days
                </p>
              </div>
              <div className="text-right">
                <p className="text-3xl font-black text-emerald-300">
                  {upcomingDemos.length}
                </p>
                <p className="text-[10px] text-zinc-500">assigned</p>
              </div>
            </div>

            {loadingDemos ? (
              <p className="mt-3 text-xs text-zinc-500">Loading demos...</p>
            ) : upcomingDemos.length === 0 ? (
              <p className="mt-3 text-xs text-zinc-500">
                No demos assigned in the next seven days.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {upcomingDemos.slice(0, 3).map((demo) => (
                  <div
                    key={demo.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/40 p-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-white">
                        {demo.full_name}
                      </p>
                      <p className="mt-1 text-[11px] text-zinc-500">
                        {formatDemoDateTime(demo.demo_at)}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full border border-cyan-300/25 px-2 py-1 text-[9px] font-black uppercase text-cyan-300">
                      {demo.status.replaceAll("_", " ")}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </header>

        <section
          id="scan"
          className={`${activeMobileTab === "scan" ? "block" : "hidden"} scroll-mt-4 pt-12 md:block md:border-t md:border-white/10 md:pt-10`}
        >
          <div className="mx-auto max-w-2xl">
            {result.type === "error" && !showNoteBox && !waiting && !scannerStarted ? <p role="alert" className={`mb-4 rounded-2xl border p-4 text-sm leading-6 ${getResultClass("error")}`}>{result.message}</p> : null}
            {result.type === "success" && result.message && !showNoteBox && !waiting && !scannerStarted ? <p role="status" className={`mb-4 rounded-2xl border p-4 text-base font-semibold leading-7 ${getResultClass("success")}`}>{result.message}</p> : null}
            {laterMessage && !showNoteBox && !waiting && !scannerStarted ? <p role="status" className="mb-4 rounded-2xl border border-yellow-400/40 bg-yellow-400/10 p-4 text-sm text-yellow-100">{laterMessage}</p> : null}
            {trainerId && !scannerStarted && !showNoteBox && !waiting ? <SessionsToScan refresh={checkinTick} onScan={() => void startScanner("training", "success")} /> : null}
            {trainerId && !scannerStarted && !showNoteBox ? <OpenCheckins userId={trainerId} refresh={checkinTick} hideId={waiting?.id} onOpen={showCheckin} /> : null}
            {waiting && !scannerStarted ? (
              <StaffCode
                key={waiting.token}
                checkin={waiting}
                onVerified={() => void showCheckin(waiting.id)}
                onClose={() => { setWaiting(null); setCheckinTick((n) => n + 1); }}
                onCancel={() => void supabase.rpc("cancel_checkin", { p_id: waiting.id }).then(() => { setWaiting(null); setCheckinTick((n) => n + 1); })}
              />
            ) : null}
            {!scannerStarted && !showNoteBox && !waiting ? (
              <div>
                <div className="text-center">
                  <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl border border-yellow-400/15 bg-yellow-400/[0.05] text-5xl text-yellow-400">
                    ▣
                  </div>
                  <h2 className="mt-5 text-2xl font-black md:text-3xl">
                    {t("scan.title")}
                  </h2>
                </div>

                <FollowTypePicker
                  value={scanType === "nutrition_follow_up" ? "nutrition" : pickedMode ?? defaultMode(trainerRole)}
                  onChange={(next) => {
                    setScanType(next === "nutrition" ? "nutrition_follow_up" : "training");
                    if (next === "nutrition") return;
                    setPickedMode(next);
                    try { window.localStorage.setItem(`fxa-follow-mode:${trainerId}`, next); } catch { /* Only a convenience. */ }
                  }}
                />

                <p className="mx-auto mt-4 max-w-md text-center text-sm leading-6 text-zinc-400">
                  {scanType === "nutrition_follow_up" ? t("scan.nutritionBody") : onlineList ? null : t("scan.trainingBody")}
                </p>

                {scanType === "nutrition_follow_up" ? (
                  <button
                    type="button"
                    onClick={() => startScanner("nutrition_follow_up", "success")}
                    className="mt-6 flex w-full items-center justify-center gap-3 rounded-2xl bg-emerald-400 px-5 py-4 text-sm font-black uppercase tracking-[0.08em] text-black transition hover:bg-emerald-300 active:scale-[0.99]"
                  >
                    <span className="text-xl">⌗</span>
                    {t("scan.startNutrition")}
                  </button>
                ) : onlineList ? (
                  <>
                    <div role="radiogroup" aria-label={t("scan.resultLabel")} className="mt-2 grid grid-cols-3 gap-1 rounded-2xl bg-white/[0.08] p-1">
                      {([["success", "scan.success"], ["no_show", "scan.noShow"], ["late_cancel", "scan.lateCancel"]] as const).map(([status, label]) => (
                        <button key={status} type="button" role="radio" aria-checked={selectedSessionStatus === status} onClick={() => setSelectedSessionStatus(status)} className={`min-h-12 rounded-xl px-1 text-sm font-bold ${selectedSessionStatus === status ? "bg-white text-black" : "text-zinc-200"}`}>{t(label)}</button>
                      ))}
                    </div>
                    <OnlineClients refresh={checkinTick} onPick={(qr) => markSession(qr, "training", selectedSessionStatus, true)} />
                  </>
                ) : (
                <div className="mt-6">
                  <p className="mb-3 text-xs font-black uppercase tracking-[0.13em] text-zinc-400">
                    {t("scan.resultLabel")}
                  </p>

                  <div className="space-y-3">
                    <button
                      type="button"
                      onClick={() => setSelectedSessionStatus("success")}
                      className={`w-full rounded-2xl border p-4 text-left transition ${
                        selectedSessionStatus === "success"
                          ? "border-yellow-400 bg-yellow-400/[0.08] shadow-[0_0_0_1px_rgba(252,180,38,0.12)]"
                          : "border-white/15 bg-[#101010] hover:border-white/30"
                      }`}
                    >
                      <div className="flex items-center gap-4">
                        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${selectedSessionStatus === "success" ? "bg-yellow-400 text-black" : "border border-white/20 text-white"}`}>
                          ✓
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className={`text-base font-black ${selectedSessionStatus === "success" ? "text-yellow-400" : "text-white"}`}>
                              {t("scan.success")}
                            </p>
                            <span className="rounded-full bg-yellow-400/10 px-2 py-1 text-[9px] font-black uppercase text-yellow-400">
                              {t("scan.default")}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-zinc-400">
                            {t("scan.successSub")}
                          </p>
                        </div>
                        <span className={`h-5 w-5 shrink-0 rounded-full border-2 ${selectedSessionStatus === "success" ? "border-yellow-400 bg-yellow-400 shadow-[inset_0_0_0_4px_#000]" : "border-zinc-500"}`} />
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setSelectedSessionStatus("no_show")}
                      className={`w-full rounded-2xl border p-4 text-left transition ${
                        selectedSessionStatus === "no_show"
                          ? "border-orange-400 bg-orange-400/[0.08]"
                          : "border-white/15 bg-[#101010] hover:border-white/30"
                      }`}
                    >
                      <div className="flex items-center gap-4">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/20 text-lg text-white">
                          ✓
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-base font-black text-white">{t("scan.noShow")}</p>
                          <p className="mt-1 text-xs text-zinc-400">
                            {t("scan.noShowSub")}
                          </p>
                        </div>
                        <span className={`h-5 w-5 shrink-0 rounded-full border-2 ${selectedSessionStatus === "no_show" ? "border-orange-400 bg-orange-400 shadow-[inset_0_0_0_4px_#000]" : "border-zinc-500"}`} />
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setSelectedSessionStatus("late_cancel")}
                      className={`w-full rounded-2xl border p-4 text-left transition ${
                        selectedSessionStatus === "late_cancel"
                          ? "border-orange-500 bg-orange-500/[0.08]"
                          : "border-white/15 bg-[#101010] hover:border-white/30"
                      }`}
                    >
                      <div className="flex items-center gap-4">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-orange-500/60 text-lg text-orange-400">
                          ◷
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-base font-black text-white">{t("scan.lateCancel")}</p>
                          <p className="mt-1 text-xs text-zinc-400">
                            {t("scan.lateCancelSub")}
                          </p>
                        </div>
                        <span className={`h-5 w-5 shrink-0 rounded-full border-2 ${selectedSessionStatus === "late_cancel" ? "border-orange-500 bg-orange-500 shadow-[inset_0_0_0_4px_#000]" : "border-zinc-500"}`} />
                      </div>
                    </button>

                  </div>

                  <div className="mt-4 rounded-xl border border-white/10 bg-[#0c0c0c] p-3 text-xs leading-5 text-zinc-500">
                    {t("scan.selected")}: <span className="font-bold text-white">{selectedSessionStatus === "no_show" ? t("scan.noShow") : selectedSessionStatus === "late_cancel" ? t("scan.lateCancel") : t("scan.success")}</span> · {t("scan.deducts")}
                  </div>

                  <button
                    type="button"
                    onClick={() => startScanner("training", selectedSessionStatus)}
                    className="mt-5 flex w-full items-center justify-center gap-3 rounded-2xl bg-yellow-400 px-5 py-4 text-sm font-black uppercase tracking-[0.08em] text-black transition hover:bg-yellow-300 active:scale-[0.99]"
                  >
                    <span className="text-xl">⌗</span>
                    {t("scan.start")}
                  </button>
                  {selectedSessionStatus !== "success" ? <AbsencePicker onPick={(qr) => void markSession(qr, "training", selectedSessionStatus)} /> : null}
                </div>
                )}
              </div>
            ) : null}

            {scannerStarted ? (
              <div>
                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={stopScanner}
                    className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-[#111] text-xl text-white"
                    aria-label="Back"
                  >
                    ‹
                  </button>
                  <div className="text-center">
                    <h2 className="text-xl font-black">Scan QR Code</h2>
                    <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.12em] text-yellow-400">
                      {scanMode === "nutrition_follow_up"
                        ? "Nutrition Follow-Up"
                        : getSessionStatusLabel(activeScanStatus)}
                    </p>
                  </div>
                  <div className="h-10 w-10" />
                </div>

                <p className="mx-auto mt-5 max-w-sm text-center text-sm leading-6 text-zinc-400">
                  Position the client&apos;s QR code within the frame.
                </p>

                <div className="relative mt-7 rounded-[28px] border border-yellow-400/25 bg-[#0a0a0a] p-2 shadow-[0_0_50px_rgba(252,180,38,0.08)]">
                  <span className="absolute left-0 top-0 z-20 h-8 w-8 rounded-tl-[24px] border-l-4 border-t-4 border-yellow-400" />
                  <span className="absolute right-0 top-0 z-20 h-8 w-8 rounded-tr-[24px] border-r-4 border-t-4 border-yellow-400" />
                  <span className="absolute bottom-0 left-0 z-20 h-8 w-8 rounded-bl-[24px] border-b-4 border-l-4 border-yellow-400" />
                  <span className="absolute bottom-0 right-0 z-20 h-8 w-8 rounded-br-[24px] border-b-4 border-r-4 border-yellow-400" />
                  <div
                    id="qr-reader"
                    className="qr-camera aspect-[3/4] w-full overflow-hidden rounded-[22px] bg-[#080808] text-white"
                  />

                  {/* Fades instead of vanishing, so the picture does not jump in. */}
                  <div aria-hidden={!cameraOpening} className={`pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-[22px] bg-[#080808] transition-opacity duration-300 motion-reduce:transition-none ${cameraOpening ? "opacity-100" : "opacity-0"}`}>
                      <div className="text-center">
                        <div className={`mx-auto h-10 w-10 rounded-full border-2 border-yellow-400/20 border-t-yellow-400 ${cameraOpening ? "animate-spin" : ""}`} />
                        <p className="mt-4 text-sm font-bold text-white">Opening camera...</p>
                        <p className="mt-1 text-xs text-zinc-500">Allow camera access if your phone asks.</p>
                      </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={stopScanner}
                  className="mt-6 w-full rounded-2xl border border-yellow-400/50 bg-yellow-400/[0.05] px-5 py-3.5 text-sm font-bold text-yellow-400"
                >
                  Stop Scanner
                </button>
              </div>
            ) : null}

            {!scannerStarted && result.message && result.type !== "error" && result.type !== "success" ? (
              <div className="mt-7">
                <div
                  className={`rounded-2xl border p-4 text-sm leading-6 ${getResultClass(
                    result.type,
                  )}`}
                >
                  {result.message}
                </div>
              </div>
            ) : null}

            {/* No workout was saved before this scan: nothing is charged yet, so this must not look finished. */}
            {showNoteBox && !recordDue && !onlineRecord && lastScannedClientName ? (
              <section className="mt-6 rounded-2xl border border-yellow-400/40 bg-yellow-400/10 p-4">
                <div className="flex items-center gap-3">
                  <ClientAvatar id={lastScannedClientId} name={lastScannedClientName} />
                  <div className="min-w-0 flex-1">
                    <p className="text-lg font-semibold text-white">{lastScannedClientName}</p>
                    <ClientEmail id={lastScannedClientId} />
                  </div>
                </div>
                <p className="mt-3 text-base leading-7 text-yellow-100">{t(lastScannedType === "training" && lastScannedStatus === "success" ? "scan.nothingSaved" : "scan.notSavedYet")}</p>
                {lastScannedClientId && lastScannedType === "training" && lastScannedStatus === "success" ? (
                  <Link href={`/coaching/session?client=${lastScannedClientId}`} onClick={() => closeRecord()} className="mt-3 flex min-h-12 w-full items-center justify-center rounded-2xl border border-white/20 px-4 text-base font-bold text-white">
                    {t("scan.saveWorkoutFirst")}
                  </Link>
                ) : null}
              </section>
            ) : null}

            {!scannerStarted && !showNoteBox && result.type === "success" && lastScannedClientName ? (
              <section className="mt-6">
                <div className="text-center">
                  <div className="text-5xl">🎉</div>
                  <h2 className="mt-3 text-3xl font-black text-emerald-300">
                    {lastScannedType === "nutrition_follow_up"
                      ? "Recorded!"
                      : getSessionStatusLabel(lastScannedStatus)}
                  </h2>
                  <p className="mt-1 text-sm text-zinc-400">
                    {lastScannedType === "nutrition_follow_up"
                      ? "Nutrition follow-up recorded."
                      : "Training session recorded."}
                  </p>
                </div>

                <div className="mt-5 rounded-2xl border border-white/15 bg-[#111] p-4">
                  <div className="flex items-center gap-3 border-b border-white/10 pb-4">
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-yellow-400 text-sm font-black text-black">
                      {getInitials(lastScannedClientName)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-base font-black text-white">
                        {lastScannedClientName}
                      </p>
                      <ClientEmail id={lastScannedClientId} />
                      <p className="mt-1 text-xs text-zinc-500">
                        {lastScannedClientId
                          ? `Client ID: ${lastScannedClientId.slice(0, 8)}…`
                          : "Client"}
                      </p>
                    </div>
                    <span className="rounded-full bg-emerald-400/10 px-2 py-1 text-[10px] font-black uppercase text-emerald-300">
                      Recorded
                    </span>
                  </div>

                  <div className="mt-4 space-y-3 text-sm">
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-zinc-500">Result</span>
                      <span className="font-semibold text-white">
                        {lastScannedType === "nutrition_follow_up"
                          ? "Nutrition Follow-Up"
                          : getSessionStatusLabel(lastScannedStatus)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-zinc-500">{t("scan.typeLabel")}</span>
                      <span className="font-semibold text-white">{t(sessionTypeKey(lastScannedType, recordMode))}</span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-zinc-500">Deducted</span>
                      <span className="font-semibold text-white">
                        {lastScannedType === "nutrition_follow_up"
                          ? "0 training sessions"
                          : "1 training session"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-zinc-500">Remaining sessions</span>
                      <span className="text-lg font-black text-emerald-300">
                        {lastScannedRemaining === null
                          ? "—"
                          : lastScannedRemaining}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-zinc-500">Scanned at</span>
                      <span className="font-semibold text-white">
                        {formatDateTime(lastScannedAt)}
                      </span>
                    </div>
                  </div>

                  {lastScannedClientId ? (
                    <Link
                      href={`/trainer/clients/${lastScannedClientId}`}
                      onClick={(event) => blockPendingSessionNavigation(event)}
                      className="mt-4 block rounded-xl border border-yellow-400/40 px-4 py-3 text-center text-xs font-black uppercase tracking-[0.08em] text-yellow-400 transition hover:bg-yellow-400 hover:text-black"
                    >
                      View Client Profile
                    </Link>
                  ) : null}
                </div>
              </section>
            ) : null}

            {!scannerStarted && !showNoteBox && !waiting && trainerId ? <SessionEvaluations refresh={checkinTick} /> : null}

            {showNoteBox ? (
              <section className="mt-6">
                {recordDue ? (
                  <div className="mb-5 rounded-2xl border border-white/15 bg-[#141414] p-4">
                    <p className="text-lg font-semibold text-white">{lastScannedClientName}</p>
                    <ClientEmail id={lastScannedClientId} />
                    <p className="mt-0.5 text-sm text-emerald-200">{t("checkin.done")}{lastScannedAt ? ` · ${time(lastScannedAt)}` : ""}</p>
                  </div>
                ) : null}
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-black uppercase tracking-[0.12em] text-yellow-400">
                      Required Session Record
                    </p>
                    <h3 className="mt-1 text-xl font-black">Save & Finish</h3>
                  </div>
                  <span className="rounded-full border border-orange-400/30 bg-orange-400/10 px-2 py-1 text-[9px] font-black uppercase text-orange-300">
                    Incomplete
                  </span>
                </div>

                {lastScannedType === "training" ? <ExpiredHint clientId={lastScannedClientId} /> : null}
                {onlineRecord ? (
                  <div className="mb-4 rounded-2xl border border-sky-300/40 bg-sky-300/10 p-3">
                    <p className="text-base font-semibold text-white">{lastScannedClientName}</p>
                    <p className="text-sm text-sky-100">{t("mode.online")} · {t(lastScannedStatus === "no_show" ? "scan.noShow" : lastScannedStatus === "late_cancel" ? "scan.lateCancel" : "scan.success")} · {t("online.notYet")}</p>
                    {copiedFrom ? <p className="mt-2 text-sm font-semibold text-amber-200">{t("online.copied", { date: date(copiedFrom, { day: "numeric", month: "short" }) })}</p> : null}
                  </div>
                ) : lastScannedType === "training" ? (
                  <SessionModePicker value={recordMode} clientMode={clientMode} disabled={savingNote} onChange={setRecordMode} />
                ) : (
                  <p className="mb-4"><SessionTypeBadge type="nutrition_follow_up" /></p>
                )}

                <div className="space-y-4">
                  <div>
                    <label className="mb-2 block text-[11px] font-black uppercase tracking-[0.1em] text-yellow-400">
                      {getRequiredTopicLabel()} · {t("record.optional")}
                    </label>
                    <input
                      value={sessionTopic}
                      onChange={(event) => setSessionTopic(event.target.value)}
                      placeholder={
                        lastScannedType === "nutrition_follow_up"
                          ? "Protein & hydration review"
                          : lastScannedStatus === "no_show"
                            ? "No-show follow-up"
                            : lastScannedStatus === "late_cancel"
                              ? "Late cancellation follow-up"
                              : "Lower Body Strength — Squat Focus"
                      }
                      className="w-full rounded-2xl border border-white/15 bg-[#111] px-4 py-3.5 text-sm text-white outline-none placeholder:text-zinc-600 focus:border-yellow-400"
                    />
                  </div>

                  <div>
                    <label className="mb-2 block text-[11px] font-black uppercase tracking-[0.1em] text-yellow-400">
                      {getRequiredContentLabel()} · {t("record.required")}
                    </label>
                    <textarea
                      value={sessionContent}
                      onChange={(event) => setSessionContent(event.target.value)}
                      placeholder={getRequiredContentPlaceholder()}
                      className="min-h-36 w-full rounded-2xl border border-white/15 bg-[#111] px-4 py-3.5 text-sm leading-6 text-white outline-none placeholder:text-zinc-600 focus:border-yellow-400"
                    />
                  </div>

                  {onlineRecord && !showExtras ? (
                    <button type="button" onClick={() => setShowExtras(true)} className="min-h-11 text-sm font-semibold text-yellow-300">{t("online.extras")}</button>
                  ) : null}
                  <div className={onlineRecord && !showExtras ? "hidden" : ""}>
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <label className="text-[11px] font-black uppercase tracking-[0.1em] text-yellow-400">
                        {t("record.extraNote")}
                      </label>
                      <span className="text-[10px] font-semibold uppercase text-zinc-600">
                        Optional
                      </span>
                    </div>
                    <textarea
                      value={trainerNote}
                      onChange={(event) => setTrainerNote(event.target.value)}
                      placeholder="Add a quick note..."
                      className="min-h-24 w-full rounded-2xl border border-white/15 bg-[#111] px-4 py-3.5 text-sm leading-6 text-white outline-none placeholder:text-zinc-600 focus:border-yellow-400"
                    />
                  </div>

                  <div className={`rounded-2xl border border-white/10 bg-[#0e0e0e] p-4 ${onlineRecord && !showExtras ? "hidden" : ""}`}>
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-bold text-white">Session Photo</p>
                        <p className="mt-1 text-[11px] text-zinc-500">Optional</p>
                      </div>
                      <label className="cursor-pointer rounded-xl border border-yellow-400/40 px-3 py-2 text-xs font-bold text-yellow-400 transition hover:bg-yellow-400 hover:text-black">
                        {sessionPhoto ? "Change Photo" : "Add Photo"}
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          className="hidden"
                          onChange={(event) =>
                            handleSessionPhotoChange(
                              event.target.files?.[0] || null,
                            )
                          }
                        />
                      </label>
                    </div>

                    {sessionPhotoPreview ? (
                      <div className="mt-4">
                        <img
                          src={sessionPhotoPreview}
                          alt="Selected session preview"
                          className="max-h-72 w-full rounded-2xl border border-white/10 object-cover"
                        />
                        <button
                          type="button"
                          onClick={clearSessionPhoto}
                          disabled={savingNote}
                          className="mt-3 text-xs font-bold text-red-300 disabled:opacity-50"
                        >
                          Remove photo
                        </button>
                      </div>
                    ) : null}
                  </div>
                </div>

                {noteMessage ? (
                  <p className="mt-4 rounded-xl border border-yellow-400/20 bg-yellow-400/[0.06] p-3 text-xs leading-5 text-yellow-300">
                    {noteMessage}
                  </p>
                ) : null}

                <button
                  type="button"
                  onClick={saveTrainerNote}
                  disabled={
                    savingNote || !sessionContent.trim()
                  }
                  className="mt-5 w-full rounded-2xl bg-yellow-400 px-5 py-4 text-sm font-black uppercase tracking-[0.08em] text-black transition hover:bg-yellow-300 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {savingNote ? "Saving..." : "Save & Finish"}
                </button>
                {onlineRecord ? <button type="button" onClick={() => { closeRecord(); setLastScannedClientName(""); toScanTop(); }} disabled={savingNote} className="mt-3 min-h-12 w-full rounded-2xl border border-white/20 text-sm font-bold text-white disabled:opacity-40">{t("online.cancel")}</button> : null}
                {recordDue ? (
                  <>
                    <button type="button" onClick={finishLater} disabled={savingNote} className="mt-3 min-h-14 w-full rounded-2xl border border-white/20 text-sm font-bold text-white disabled:opacity-40">{t("checkin.finishLater")}</button>
                    <p className="mt-3 flex gap-2 text-sm leading-6 text-amber-200"><span aria-hidden="true">⚠</span>{t("checkin.warning", { time: time(recordDue.at), left: timeLeft(recordDue.at, t) })}</p>
                  </>
                ) : null}
              </section>
            ) : null}

            {!scannerStarted && !showNoteBox && result.type === "success" ? (
              <>
              <button
                type="button"
                onClick={() => {
                  setResult({ type: "", message: "" });
                  setLastScannedClientId("");
                  setLastScannedClientName("");
                  setLastScannedRemaining(null);
                  setLastScannedAt(null);
                  document.getElementById("scan")?.scrollIntoView({
                    behavior: "smooth",
                    block: "start",
                  });
                }}
                className="mt-4 w-full rounded-2xl border border-yellow-400/60 px-5 py-3.5 text-sm font-black uppercase tracking-[0.08em] text-white transition hover:bg-yellow-400 hover:text-black"
              >
                Scan Another
              </button>
              <Link href="/coaching/session" className="mt-3 flex min-h-12 items-center justify-center rounded-2xl border border-white/20 text-base font-bold text-white">{t("session.nextClient")}</Link>
              </>
            ) : null}
          </div>
        </section>

        <section
          id="client"
          className={`${activeMobileTab === "client" ? "block" : "hidden"} mt-2 scroll-mt-4 md:mt-10 md:block md:border-t md:border-white/10 md:pt-8`}
        >
          <div className="mx-auto max-w-2xl rounded-3xl border border-white/10 bg-[#0e0e0e] p-5">
            <p className="text-[11px] font-black uppercase tracking-[0.12em] text-yellow-400">
              Client History
            </p>
            <h2 className="mt-2 text-xl font-black">Check Client Training History</h2>
            <p className="mt-2 text-xs leading-5 text-zinc-500">
              Choose a client to review past training topics, session content, notes, and attendance before the next session.
            </p>

            <div className="mt-5 space-y-3">
              <ClientPicker label={t("common.client")} clients={noteClients} value={selectedNoteClientId} onChange={(clientId) => {
                setSelectedNoteClientId(clientId);
                setSelectedClientHistory([]);
                setClientHistoryMessage("");
                void fetchClientLessonHistory(clientId);
              }} />
            </div>

            {loadingClientHistory ? (
              <p className="mt-4 text-xs text-yellow-400">Loading history...</p>
            ) : clientHistoryMessage ? (
              <p className="mt-4 text-xs text-red-300">{clientHistoryMessage}</p>
            ) : selectedNoteClientId && selectedClientHistory.length === 0 ? (
              <p className="mt-4 text-xs text-zinc-600">
                No previous session notes found.
              </p>
            ) : null}

            {selectedClientHistory.length > 0 ? (
              <div className="mt-4 max-h-[560px] space-y-3 overflow-y-auto pr-1">
                {selectedClientHistory.map((log) => (
                  <article
                    key={log.id}
                    className="rounded-2xl border border-white/10 bg-black/50 p-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <SessionTypeBadge type={log.session_type} mode={log.session_mode} />
                        <span className={`rounded-full border px-2 py-1 text-[9px] font-black uppercase ${getSessionStatusClass(log.status)}`}>
                          {getSessionStatusLabel(log.status)}
                        </span>
                      </div>
                      <span className="text-[10px] text-zinc-600">
                        {formatDateTime(log.created_at)}
                      </span>
                    </div>

                    {log.session_topic ? (
                      <div className="mt-3">
                        <p className="text-[9px] font-black uppercase tracking-[0.12em] text-yellow-500/80">
                          Session Topic
                        </p>
                        <p className="mt-1 text-sm font-bold text-white">
                          {log.session_topic}
                        </p>
                      </div>
                    ) : null}
                    {splitSessionText(log).content ? (
                      <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                        <p className="text-[9px] font-black uppercase tracking-[0.12em] text-zinc-500">
                          Session Content
                        </p>
                        <p className="mt-1.5 whitespace-pre-wrap text-xs leading-5 text-zinc-300">
                          {splitSessionText(log).content}
                        </p>
                      </div>
                    ) : (
                      <p className="mt-3 rounded-xl border border-dashed border-white/10 px-3 py-2 text-[10px] text-zinc-600">
                        No session content was saved for this record.
                      </p>
                    )}
                    {splitSessionText(log).note ? (
                      <div className="mt-3 rounded-xl border border-yellow-400/15 bg-yellow-400/[0.05] p-3">
                        <p className="text-[9px] font-black uppercase tracking-[0.12em] text-yellow-500/80">
                          Trainer Note
                        </p>
                        <p className="mt-1.5 whitespace-pre-wrap text-xs leading-5 text-yellow-100">
                          {splitSessionText(log).note}
                        </p>
                      </div>
                    ) : null}
                  </article>
                ))}
              </div>
            ) : null}
          </div>

        </section>

        <section id="history" className={`${activeMobileTab === "client" ? "block" : "hidden"} mt-5 rounded-3xl border border-white/10 bg-[#0d0d0d] p-5 md:mt-8 md:block`}>
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-[11px] font-black uppercase tracking-[0.12em] text-yellow-400">
                Session History
              </p>
              <h2 className="mt-2 text-xl font-black">Recent Sessions</h2>
            </div>
            <Link
              href="/history"
              onClick={(event) => blockPendingSessionNavigation(event)}
              className="rounded-xl border border-yellow-400/40 px-3 py-2 text-[10px] font-black uppercase text-yellow-400"
            >
              View all
            </Link>
          </div>

          <div className="mt-5 space-y-3">
            {historyLogs.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-white/15 p-5 text-center text-xs text-zinc-500">
                No session history yet.
              </p>
            ) : (
              historyLogs.slice(0, 8).map((log) => {
                const client = clientMap.get(log.client_id);
                return (
                  <article
                    key={log.id}
                    className="rounded-2xl border border-white/10 bg-black/45 p-4"
                  >
                    <div className="flex items-center gap-3">
                      <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-sm font-black ${getSessionStatusClass(log.status)}`}>
                        {log.status === "success" ? "✓" : "!"}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-black text-white">
                            {getSessionStatusLabel(log.status)}
                          </p>
                          <SessionTypeBadge type={log.session_type} mode={log.session_mode} />
                        </div>
                        <p className="mt-1 truncate text-xs text-zinc-400">
                          {client?.full_name || "Unknown Client"}
                        </p>
                        <ClientEmail id={log.client_id} />
                        <p className="mt-1 text-[10px] text-zinc-600">
                          {log.session_type === "nutrition_follow_up"
                            ? "No training session deducted"
                            : "1 session deducted"}
                          {log.session_type !== "nutrition_follow_up" &&
                          log.remaining_after !== null
                            ? ` · ${log.remaining_after} sessions remaining`
                            : ""}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-zinc-400">
                          {formatTime(log.created_at)}
                        </p>
                        <p className="mt-1 text-lg text-zinc-500">›</p>
                      </div>
                    </div>

                    {log.session_topic ? (
                      <div className="mt-3 border-t border-white/10 pt-3">
                        <p className="text-[9px] font-black uppercase tracking-[0.12em] text-yellow-500/80">
                          Session Topic
                        </p>
                        <p className="mt-1 text-xs font-semibold text-yellow-100">
                          {log.session_topic}
                        </p>
                      </div>
                    ) : null}

                    {splitSessionText(log).content ? (
                      <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                        <p className="text-[9px] font-black uppercase tracking-[0.12em] text-zinc-500">
                          Session Content
                        </p>
                        <p className="mt-1.5 whitespace-pre-wrap text-xs leading-5 text-zinc-300">
                          {splitSessionText(log).content}
                        </p>
                      </div>
                    ) : (
                      <p className="mt-3 rounded-xl border border-dashed border-white/10 px-3 py-2 text-[10px] text-zinc-600">
                        No session content was saved for this record.
                      </p>
                    )}

                    {splitSessionText(log).note ? (
                      <div className="mt-3 rounded-xl border border-yellow-400/15 bg-yellow-400/[0.05] p-3">
                        <p className="text-[9px] font-black uppercase tracking-[0.12em] text-yellow-500/80">
                          Trainer Note
                        </p>
                        <p className="mt-1.5 whitespace-pre-wrap text-xs leading-5 text-yellow-100">
                          {splitSessionText(log).note}
                        </p>
                      </div>
                    ) : null}

                    {log.photo_path && historyPhotoUrls.get(log.id) ? (
                      <a
                        href={historyPhotoUrls.get(log.id)}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-3 block overflow-hidden rounded-xl border border-white/10"
                      >
                        <img
                          src={historyPhotoUrls.get(log.id)}
                          alt={`Session for ${client?.full_name || "client"}`}
                          loading="lazy"
                          className="max-h-52 w-full object-cover"
                        />
                      </a>
                    ) : null}
                  </article>
                );
              })
            )}
          </div>
        </section>

        <section
          id="profile"
          className={`${activeMobileTab === "profile" ? "block" : "hidden"} mt-2 rounded-3xl border border-white/10 bg-[#0d0d0d] p-4 md:mt-8 md:block md:p-6`}
        >
          <div className="mx-auto max-w-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-black uppercase tracking-[0.16em] text-yellow-400">
                  Trainer Profile
                </p>
                <h2 className="mt-1 text-2xl font-black text-white">
                  Your Profile
                </h2>
                <p className="mt-1 text-sm leading-5 text-zinc-500">
                  Update your information and the photo shown on your trainer home screen.
                </p>
              </div>
              <span className="shrink-0 rounded-full border border-yellow-400/25 bg-yellow-400/10 px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-yellow-300">
                {getRoleLabel(trainerRole)}
              </span>
            </div>

            <div className="mt-6 rounded-3xl border border-yellow-400/20 bg-[#111] p-5">
              <div className="flex flex-col items-center text-center">
                <div className="relative h-24 w-24 overflow-hidden rounded-full border-2 border-yellow-400 bg-yellow-400 text-black shadow-[0_0_28px_rgba(252,180,38,0.12)]">
                  {profilePhotoPreview || trainerPhotoUrl ? (
                    <img
                      src={profilePhotoPreview || trainerPhotoUrl}
                      alt={`${trainerName || "Trainer"} profile preview`}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-2xl font-black">
                      {getInitials(trainerName || trainerEmail || "FX")}
                    </div>
                  )}
                </div>

                <p className="mt-4 text-lg font-black text-white">
                  {trainerName || "Staff"}
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  {trainerEmail || "No email saved"}
                </p>

                <label className="mt-4 inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-yellow-400/45 bg-yellow-400/10 px-4 py-2.5 text-xs font-black uppercase tracking-wide text-yellow-300 transition active:scale-[0.98]">
                  {profilePhotoFile ? "Choose Different Photo" : trainerPhotoUrl ? "Change Profile Photo" : "Add Profile Photo"}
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
                      className="min-h-11 rounded-xl bg-yellow-400 px-3 py-2.5 text-xs font-black uppercase text-black disabled:opacity-50"
                    >
                      {uploadingProfilePhoto ? "Uploading..." : "Save Photo"}
                    </button>
                    <button
                      type="button"
                      onClick={clearProfilePhotoPreview}
                      disabled={uploadingProfilePhoto}
                      className="min-h-11 rounded-xl border border-white/15 bg-black px-3 py-2.5 text-xs font-black uppercase text-zinc-300 disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  </div>
                ) : null}

                <p className="mt-3 text-[11px] leading-5 text-zinc-600">
                  Square or portrait photos work best. The image is compressed before upload.
                </p>
              </div>
            </div>

            <form onSubmit={saveProfile} className="mt-5 space-y-4">
              <div>
                <label className="mb-1.5 block text-[11px] font-black uppercase tracking-[0.12em] text-zinc-400">
                  Full Name
                </label>
                <input
                  value={editName}
                  onChange={(event) => setEditName(event.target.value)}
                  placeholder="Full name"
                  autoComplete="name"
                  className="min-h-12 w-full rounded-xl border border-white/15 bg-black px-4 py-3 text-base text-white outline-none placeholder:text-zinc-700 focus:border-yellow-400"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-black uppercase tracking-[0.12em] text-zinc-400">
                  Email
                </label>
                <input
                  value={editEmail}
                  onChange={(event) => setEditEmail(event.target.value)}
                  type="email"
                  placeholder="Email"
                  autoComplete="email"
                  className="min-h-12 w-full rounded-xl border border-white/15 bg-black px-4 py-3 text-base text-white outline-none placeholder:text-zinc-700 focus:border-yellow-400"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-black uppercase tracking-[0.12em] text-zinc-400">
                  Phone
                </label>
                <input
                  value={editPhone}
                  onChange={(event) => setEditPhone(event.target.value)}
                  type="tel"
                  placeholder="Phone number"
                  autoComplete="tel"
                  className="min-h-12 w-full rounded-xl border border-white/15 bg-black px-4 py-3 text-base text-white outline-none placeholder:text-zinc-700 focus:border-yellow-400"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-black uppercase tracking-[0.12em] text-zinc-400">
                  New Password <span className="normal-case tracking-normal text-zinc-600">(optional)</span>
                </label>
                <input
                  value={editPassword}
                  onChange={(event) => setEditPassword(event.target.value)}
                  type="password"
                  minLength={6}
                  placeholder="Leave blank to keep current password"
                  autoComplete="new-password"
                  className="min-h-12 w-full rounded-xl border border-white/15 bg-black px-4 py-3 text-base text-white outline-none placeholder:text-zinc-700 focus:border-yellow-400"
                />
              </div>

              <button
                disabled={savingProfile}
                className="min-h-12 w-full rounded-xl bg-yellow-400 px-5 py-3 text-sm font-black uppercase tracking-wide text-black transition active:scale-[0.99] disabled:opacity-50"
              >
                {savingProfile ? "Saving..." : "Save Profile Changes"}
              </button>
            </form>

            {profileMessage ? (
              <p className="mt-4 rounded-xl border border-yellow-400/20 bg-yellow-400/[0.06] p-3 text-sm leading-5 text-yellow-200">
                {profileMessage}
              </p>
            ) : null}

            <button
              type="button"
              onClick={handleLogout}
              className="mt-6 min-h-12 w-full rounded-xl border border-red-400/35 bg-red-400/[0.06] px-5 py-3 text-sm font-black uppercase tracking-wide text-red-300 transition active:scale-[0.99]"
            >
              Log Out
            </button>
          </div>
        </section>
      </div>

      <StaffBottomNav
        active={activeMobileTab === "scan" ? "scan" : activeMobileTab === "home" ? "home" : undefined}
        onSelect={(id) => {
          if (id === "home" || id === "scan") {
            void openMobileTab(id);
            return true;
          }
          return false;
        }}
      />
    </main>
  );
}
