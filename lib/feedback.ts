import type { AdminRefreshKey } from "@/lib/i18n/adminRefresh";
import type { Language } from "@/lib/i18n";

/** Quick picks after a session. Keys must match the check on session_feedback.tags. */
export const GOOD_TAGS = ["guidance", "progress", "energy", "plan"] as const;
export const BAD_TAGS = ["pain", "late", "not_focused", "too_hard", "too_easy"] as const;
export const tagsFor = (rating: number): readonly string[] => (rating >= 4 ? GOOD_TAGS : BAD_TAGS);
export const tagKey = (tag: string) => `fb.tag.${tag}` as AdminRefreshKey;

export type QuestionType = "stars" | "score" | "choice" | "text";
export const QUESTION_TYPES: QuestionType[] = ["stars", "score", "choice", "text"];
export type Question = { type: QuestionType; text: string; text_en?: string; required?: boolean; options?: string[]; options_en?: string[] };
export type Answer = number | string | null;

export type FeedbackSession = {
  id: string;
  at: string;
  coach: string | null;
  type: string | null;
  topic: string | null;
  rating: number | null;
  tags: string[];
  comment: string | null;
  wants_contact: boolean;
};
export type OpenSurvey = {
  id: string;
  title: string;
  title_en: string | null;
  message: string | null;
  message_en: string | null;
  anonymous: boolean;
  questions: Question[];
  closes_on: string | null;
};
export type MyFeedback = { points: number; sessions: FeedbackSession[]; surveys: OpenSurvey[] };

/** Text in the reader's language; Vietnamese when there is no English version. */
export const pick = (lang: Language, vi: string | null | undefined, en: string | null | undefined) => (lang === "en" ? en || vi : vi) || "";
export const questionOptions = (question: Question, lang: Language) => (lang === "en" && question.options_en?.length ? question.options_en : question.options) || [];

export const CASE_REASONS = ["feedback_low", "safety_concern", "contact_request", "survey_low"] as const;
export const reasonKey = (reason: string) => ((CASE_REASONS as readonly string[]).includes(reason) ? (`fbAdmin.reason.${reason}` as AdminRefreshKey) : null);

/** The database does not have the feedback tables or functions yet. */
export const isMissingFeedback = (error: { code?: string; message?: string } | null | undefined) =>
  Boolean(error && ["42P01", "42703", "PGRST202", "PGRST204", "PGRST205"].includes(error.code || ""));

/** Each question on its own line of options; blank lines are ignored. */
export const splitLines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

export function questionsAreReady(questions: Question[]) {
  return (
    questions.length > 0 &&
    questions.every(
      (q) => q.text.trim() && (q.type !== "choice" || ((q.options?.length || 0) >= 2 && (!q.options_en?.length || q.options_en.length === q.options?.length))),
    )
  );
}

/** Average of number answers, or how often each option was chosen. */
export function summarizeAnswers(question: Question, answers: Answer[]) {
  const numbers = answers.filter((a): a is number => typeof a === "number");
  if (question.type === "choice") return { count: numbers.length, average: null, options: (question.options || []).map((_, index) => numbers.filter((n) => n === index).length) };
  return { count: question.type === "text" ? answers.filter(Boolean).length : numbers.length, average: numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : null, options: null };
}

type Template = { id: "general" | "nutrition" | "renewal" | "blank"; title: string; title_en: string; questions: Question[] };
export const SURVEY_TEMPLATES: Template[] = [
  {
    id: "general",
    title: "Bạn thấy FxA thế nào?",
    title_en: "How is FxA doing?",
    questions: [
      { type: "stars", required: true, text: "Các buổi tập với coach gần đây thế nào?", text_en: "How have your recent sessions with your coach been?" },
      { type: "stars", required: true, text: "Coach đúng giờ, chuẩn bị bài và tập trung vào bạn?", text_en: "Is your coach on time, prepared and focused on you?" },
      { type: "stars", text: "Hỗ trợ dinh dưỡng giúp bạn đến đâu?", text_en: "How much does the nutrition support help you?" },
      { type: "score", required: true, text: "Bạn sẵn lòng giới thiệu FxA cho bạn bè đến mức nào?", text_en: "How likely are you to recommend FxA to a friend?" },
      { type: "text", text: "Nếu FxA cải thiện một điều, đó nên là gì?", text_en: "If FxA improved one thing, what should it be?" },
    ],
  },
  {
    id: "nutrition",
    title: "Hỗ trợ dinh dưỡng của bạn",
    title_en: "Your nutrition support",
    questions: [
      { type: "stars", required: true, text: "Hướng dẫn ăn uống có dễ làm theo không?", text_en: "Is the eating guidance easy to follow?" },
      { type: "choice", required: true, text: "Điều gì khó nhất với bạn?", text_en: "What is hardest for you?", options: ["Biết nên ăn gì", "Có thời gian chuẩn bị", "Ăn đủ đạm", "Ăn ngoài, đi tiệc", "Ghi lại bữa ăn"], options_en: ["Knowing what to eat", "Time to prepare", "Enough protein", "Eating out", "Logging meals"] },
      { type: "text", text: "Bạn muốn coach dinh dưỡng giúp thêm điều gì?", text_en: "What else would you like your nutrition coach to help with?" },
    ],
  },
  {
    id: "renewal",
    title: "Kết quả của bạn đến hôm nay",
    title_en: "Your results so far",
    questions: [
      { type: "stars", required: true, text: "Bạn hài lòng với kết quả đến hôm nay chứ?", text_en: "Are you happy with your results so far?" },
      { type: "choice", required: true, text: "Mục tiêu tiếp theo của bạn là gì?", text_en: "What is your next goal?", options: ["Giảm mỡ", "Tăng cơ", "Khỏe hơn", "Giữ thói quen"], options_en: ["Lose fat", "Build muscle", "Get fitter", "Keep the habit"] },
      { type: "choice", required: true, text: "Bạn có dự định tập tiếp sau gói này không?", text_en: "Do you plan to continue after this package?", options: ["Có", "Đang cân nhắc", "Chưa"], options_en: ["Yes", "Still deciding", "Not now"] },
      { type: "text", text: "Điều gì sẽ giúp bạn quyết định dễ hơn?", text_en: "What would make the decision easier?" },
    ],
  },
  { id: "blank", title: "", title_en: "", questions: [{ type: "stars", required: true, text: "" }] },
];
