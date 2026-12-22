// Shared definitions for the periodic 5-question client survey.
// Option keys must match the allowed lists in submit_client_survey().

export type SurveyLanguage = "vi" | "en";
type Text = Record<SurveyLanguage, string>;

export type SurveyOption = { key: string; label: Text };

export const SURVEY_INTRO: Text = {
  vi: "Chào bạn 💛 Chỉ 90 giây thôi. Câu 1 và 3 bạn có thể gửi ẩn danh.",
  en: "Hi there 💛 It only takes 90 seconds. You can answer questions 1 and 3 anonymously.",
};

export const SURVEY_THANK_YOU: Text = {
  vi: "Cảm ơn bạn! +1 điểm FxA đã vào ví 💛 Chị Tươi sẽ đọc kỹ góp ý của bạn.",
  en: "Thank you! +1 FxA point has been added to your wallet 💛 Tươi will read your feedback carefully.",
};

export const Q1 = {
  title: { vi: "Buổi tập tuần qua với HLV", en: "Your training this week" } as Text,
  question: { vi: "Tuần qua, HLV hướng dẫn bạn như thế nào?", en: "How did your coach guide you this past week?" } as Text,
  low: [
    { key: "form_not_careful", label: { vi: "Chỉnh form chưa kỹ", en: "Form corrections were not thorough" } },
    { key: "no_progression", label: { vi: "Buổi tập chưa tăng tiến", en: "Sessions did not progress" } },
    { key: "trainer_not_focused", label: { vi: "HLV thiếu tập trung vào mình", en: "Coach was not focused on me" } },
    { key: "other", label: { vi: "Khác", en: "Other" } },
  ] as SurveyOption[],
  high: [
    { key: "clear_goals", label: { vi: "Giải thích rõ mục tiêu", en: "Explained the goals clearly" } },
    { key: "precise_form", label: { vi: "Chỉnh form rất sát", en: "Very precise form corrections" } },
    { key: "progressive", label: { vi: "Buổi tập có tăng tiến", en: "Sessions progressed well" } },
  ] as SurveyOption[],
};

export const Q2 = {
  title: { vi: "Tiến bộ dinh dưỡng", en: "Nutrition progress" } as Text,
  question: { vi: "Tuần qua bạn thấy mình tiến bộ về ăn uống đến đâu?", en: "How much progress did you make with your eating this week?" } as Text,
  low: [
    { key: "no_feedback", label: { vi: "Mình chưa được góp ý gì tuần này", en: "I got no feedback this week" } },
    { key: "hard_to_apply", label: { vi: "Hiểu nhưng khó áp dụng", en: "I understand but it is hard to apply" } },
    { key: "unclear_what_to_eat", label: { vi: "Chưa hiểu rõ mình cần ăn gì", en: "I am not sure what I should eat" } },
  ] as SurveyOption[],
  high: [
    { key: "clear_change", label: { vi: "Thấy rõ thay đổi", en: "I can see a clear change" } },
    { key: "easy_to_apply", label: { vi: "Dễ áp dụng vào đời sống", en: "Easy to apply in daily life" } },
  ] as SurveyOption[],
};

export const Q3 = {
  title: { vi: "Sự chuyên nghiệp của HLV", en: "Your coach's professionalism" } as Text,
  question: { vi: "HLV của bạn chuyên nghiệp đến đâu: đúng giờ, tác phong, tập trung?", en: "How professional is your coach: on time, presentation, focus?" } as Text,
  low: [
    { key: "late", label: { vi: "Trễ giờ", en: "Late" } },
    { key: "untidy_attire", label: { vi: "Trang phục chưa gọn", en: "Untidy attire" } },
    { key: "personal_phone", label: { vi: "Dùng điện thoại việc riêng", en: "Used the phone for personal matters" } },
    { key: "no_plan", label: { vi: "Chưa chuẩn bị giáo án", en: "No session plan prepared" } },
    { key: "impolite", label: { vi: "Giao tiếp chưa lịch sự", en: "Communication was not polite" } },
  ] as SurveyOption[],
};

export const Q4 = {
  title: { vi: "Kết quả và mức sẵn lòng giới thiệu", en: "Results and recommendation" } as Text,
  question: { vi: "Với kết quả đến hôm nay, bạn hài lòng và sẵn lòng giới thiệu FxA đến mức nào?", en: "Given your results so far, how satisfied are you and how likely are you to recommend FxA?" } as Text,
  low: [
    { key: "slower_results", label: { vi: "Kết quả chậm hơn mình nghĩ", en: "Results are slower than I expected" } },
    { key: "no_clear_results", label: { vi: "Chưa thấy kết quả rõ", en: "No clear results yet" } },
    { key: "other", label: { vi: "Khác", en: "Other" } },
  ] as SurveyOption[],
};

export const Q5 = {
  title: { vi: "Một điều duy nhất", en: "Just one thing" } as Text,
  question: { vi: "Nếu FxA cải thiện MỘT điều cho bạn tuần tới, đó là gì?", en: "If FxA could improve ONE thing for you next week, what would it be?" } as Text,
};

/** Options shown for a 1–5 star rating (Q1, Q2): low = 1–3, high = 4–5. */
export function starOptions(question: { low: SurveyOption[]; high: SurveyOption[] }, rating: number | null) {
  if (!rating) return [];
  return rating <= 3 ? question.low : question.high;
}

/** Q3 asks what went wrong for 1–4 stars and nothing for 5. */
export function q3Options(rating: number | null) {
  if (!rating || rating >= 5) return [];
  return Q3.low;
}

/** Q4 asks why for 0–6. */
export function q4Options(score: number | null) {
  if (score === null || score > 6) return [];
  return Q4.low;
}

const ALL_LABELS = new Map<string, Text>(
  [...Q1.low, ...Q1.high, ...Q2.low, ...Q2.high, ...Q3.low, ...Q4.low].map((option) => [option.key, option.label]),
);

export function optionLabel(key: string, language: SurveyLanguage = "vi") {
  return ALL_LABELS.get(key)?.[language] || key;
}

export const RED_FLAG_LABELS: Record<string, string> = {
  q1_low: "Câu 1 ≤ 2 sao (buổi tập với HLV)",
  q2_low: "Câu 2 ≤ 2 sao (dinh dưỡng)",
  q3_low: "Câu 3 ≤ 2 sao (chuyên nghiệp)",
  q4_low: "Câu 4 ≤ 6 điểm (kết quả / giới thiệu)",
  trainer_not_focused: "HLV thiếu tập trung",
  personal_phone: "HLV dùng điện thoại việc riêng",
  impolite: "Giao tiếp chưa lịch sự",
  q5_keyword: "Câu 5 có từ khóa rời bỏ (không thoải mái / bỏ buổi / hủy gói)",
  q5_safety_keyword: "Câu 5 có từ khóa an toàn (đau / chấn thương / nguy hiểm)",
  contact_request: "Khách muốn quản lý liên hệ",
  safety_concern: "Khách báo vấn đề an toàn",
  repeated_low: "HLV bị chấm thấp lặp lại (2+ lần trong 30 ngày)",
};
