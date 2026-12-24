/** Hộp Lavi hỏi từng câu trước khi soạn kế hoạch: phần tính toán, tách riêng để kiểm thử được. */
import type { PlanQuestion } from './types';

export interface PlanAnswer {
  label: string;
  value: string;
}
export type PlanAnswers = Record<string, PlanAnswer>;

interface FormMessage {
  role: string;
  isStreaming?: boolean;
  receivedFinal?: boolean;
  plan_questions?: unknown;
}

/** Chỉ câu mới nhất, đã trả lời xong mới hiện hộp. Dữ liệu lạ thì coi như không có, người dùng vẫn gõ trả lời được. */
export function openPlanQuestions(message: FormMessage, isLatest: boolean): PlanQuestion[] {
  if (!isLatest || message.role !== 'assistant' || message.isStreaming || message.receivedFinal === false) return [];
  if (!Array.isArray(message.plan_questions)) return [];
  const list = message.plan_questions as PlanQuestion[];
  return list.every(q => q && q.key && q.question && Array.isArray(q.options) && q.options.length > 0) ? list : [];
}

/** Lời dẫn trên hộp hỏi. Giữ dòng Lavi nói đang xem mưa ở tỉnh nào, để người dùng kịp sửa trước khi soạn. */
export function planQuestionIntro(answer: string | undefined): string {
  const place = (answer || '').split('\n').find(line => line.startsWith('Lavi xem mưa ở '));
  const intro = 'Lavi hỏi vài câu rồi mới soạn kế hoạch nhé. Bạn chọn bên dưới, hoặc gõ trả lời cũng được.';
  return place ? `${intro}\n\n${place.trim()}` : intro;
}

/**
 * Câu "Bạn trồng cây gì?": nút bấm là cây người dùng đã chọn trong Hồ sơ vườn, chưa chọn cây nào thì giữ nút mặc định.
 * Chữ gửi đi bỏ phần tên phụ ("Ngô (Bắp)" -> "trồng ngô") để Lavi đọc ra đúng cây.
 */
export function withGardenCrops(questions: PlanQuestion[], crops: readonly string[] | undefined): PlanQuestion[] {
  const options = (crops || []).flatMap(label => {
    const name = label.split(/[(/]/)[0].trim().toLowerCase();
    return name ? [{ label, value: `trồng ${name}`, note: '' }] : [];
  });
  return options.length === 0 ? questions : questions.map(q => (q.key === 'crop' ? { ...q, options } : q));
}

/** Chữ người dùng tự gõ ở câu "cây khác" / "nơi khác", viết thành lời để Lavi đọc ra đúng ý. */
export function typedAnswer(key: string, typed: string): PlanAnswer | null {
  const label = typed.trim();
  if (!label) return null;
  // Dấu phẩy, dấu chấm ngắt câu trả lời thành ý khác nên đổi thành khoảng trắng
  if (key === 'place') return { label, value: `ở ${label.replace(/^ở\s+/i, '').replace(/[,.]+/g, ' ').replace(/\s+/g, ' ').trim()}` };
  return { label, value: `trồng ${label}` };
}

/** Bước kế: câu đầu tiên chưa trả lời; đủ rồi thì là số câu (màn xem lại). */
export function nextStep(questions: PlanQuestion[], answers: PlanAnswers): number {
  const index = questions.findIndex(q => !answers[q.key]);
  return index === -1 ? questions.length : index;
}

/** "2027-01-20" -> câu trả lời ngày hái. Ngày đã qua hoặc sai thì null. */
export function harvestDateAnswer(iso: string, todayIso: string): PlanAnswer | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match || iso < todayIso) return null;
  const text = `${match[3]}/${match[2]}/${match[1]}`;
  return { label: text, value: `hái ngày ${text}` };
}

export interface MedicineHabit {
  bioFirst: boolean;
  question: string;
}

/**
 * Lựa chọn thuốc vừa rồi khác hồ sơ vườn thì hỏi có giữ cho lần sau không. Chỉ xét đúng câu do hộp chọn gửi đi,
 * và không tự đổi: người dùng bấm mới lưu.
 */
export function medicineHabitOffer(asked: string | undefined, bioFirst: boolean): MedicineHabit | null {
  const text = (asked || '').toLowerCase();
  if (bioFirst && text.includes('có phun thuốc hóa học')) {
    return { bioFirst: false, question: 'Lần sau khi cần, Lavi chọn luôn thuốc hóa học cho bạn nhé?' };
  }
  if (!bioFirst && text.includes('chỉ dùng thuốc sinh học')) {
    return { bioFirst: true, question: 'Lần sau Lavi cũng chọn thuốc sinh học trước cho bạn nhé?' };
  }
  return null;
}

/** Tin nhắn gửi đi: đúng thứ tự câu hỏi, đọc như lời người dùng. */
export function planReply(questions: PlanQuestion[], answers: PlanAnswers): string {
  const text = questions.map(q => answers[q.key]?.value).filter(Boolean).join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
