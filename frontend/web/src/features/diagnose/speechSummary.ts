/**
 * Nút "Đọc cho tôi nghe" ở trang kết quả khám (góp ý người dùng thử 17/12: bác nông dân lớn tuổi đọc chữ chậm).
 * Chỉ đọc bản tóm tắt ngắn: bệnh gì, máy chắc tới đâu, việc làm ngay, và thời gian cách ly nếu có thuốc gợi ý.
 * File thuần (chỉ import kiểu) để chạy được bằng node --test.
 */
import type { DiagnoseResponse } from './types';
import { isPlantDoubt } from './confidence.ts';
import { limitedPlantText } from './plants.ts';
import { effectiveUncertain, expertConfirmed, expertCorrected } from './expertVerdict.ts';

/** UAT 21/12: bệnh chưa có bài Sổ tay (hoặc bài chưa có mục xử lý) thì nói thật, không đọc việc chung không có nguồn. */
export const NO_GUIDE_SPEECH = 'Sổ tay chưa có cách xử lý cho bệnh này. Bà con nên nhờ chuyên gia xem trước khi dùng thuốc.';
/** Chuyên gia đã kết luận rồi thì không khuyên đi hỏi chuyên gia nữa. */
export const NO_GUIDE_AFTER_EXPERT_SPEECH = 'Sổ tay chưa có cách xử lý cho bệnh này. Bà con làm theo lời dặn của chuyên gia.';

export const UNSURE_SPEECH = 'Chưa chắc bệnh nên bà con khoan phun thuốc.';

/** Bỏ ký hiệu markdown để giọng đọc không đọc dấu sao, thăng. */
function plainMd(text: string): string {
  return text.replace(/^\s*[*+-]\s+/gm, '').replace(/[*_#`>|]/g, '').replace(/\s+/g, ' ').trim();
}

/** Tên các việc in đậm đầu mỗi gạch đầu dòng ("**Nhổ bỏ cây bệnh:** ...") của bước Sổ tay. */
function boldLabels(md: string): string[] {
  return [...md.matchAll(/^\s*[*+-]\s+\*\*(.+?)\*\*/gm)].map(m => m[1].replace(/[:：]\s*$/, '').trim()).filter(Boolean);
}

export type SpeechBanner = 'healthy' | 'maybe_healthy' | null;

/** Số độ tin cậy đọc thành lời, làm tròn số nguyên; trên 99% thì không nói 100. Nhận cả 0–1 lẫn 0–100. */
export function spokenConfidence(value: number | null | undefined): string | null {
  if (value == null || Number.isNaN(value)) return null;
  const pct = value <= 1 ? value * 100 : value;
  if (pct > 99) return 'trên 99 phần trăm';
  return `khoảng ${Math.max(0, Math.round(pct))} phần trăm`;
}

/** Câu đầu của một đoạn hướng dẫn, đủ ngắn để nghe một lần là nhớ. */
function firstSentence(text: string | null | undefined, max = 160): string {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const match = clean.match(/^.+?[.!?](\s|$)/);
  let s = (match ? match[0] : clean).trim();
  if (s.length > max) s = s.slice(0, s.lastIndexOf(' ', max)).trim();
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

/** Bỏ tên tiếng Anh trong ngoặc, ví dụ "Bệnh mốc sương (Late blight)": giọng tiếng Việt đọc tên này rất khó nghe. */
export function stripEnglishAside(text: string): string {
  return text.replace(/\s*\([A-Za-z][A-Za-z0-9 .,'/-]*\)/g, '').trim();
}

function endSentence(text: string): string {
  const t = text.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

function isolationLines(data: DiagnoseResponse): string[] {
  const lines: string[] = [];
  const products = (data.recommended_products ?? []).filter(p => (p.phi_days ?? 0) > 0).slice(0, 2);
  for (const p of products) {
    lines.push(`Nếu dùng ${p.name}: phun xong phải chờ đủ ${p.phi_days} ngày mới được hái.`);
  }
  return lines;
}

/**
 * Dựng bài đọc ngắn từ kết quả khám. banner lấy từ getHealthyBanner để nói giống hệt phần chữ trên trang.
 * Trả về chuỗi rỗng nếu không có gì để đọc.
 */
export function buildDiagnosisSpeech(data: DiagnoseResponse | null | undefined, banner: SpeechBanner): string {
  if (!data) return '';
  if (data.is_ood) {
    return 'Lavi chưa nhìn rõ lá cây trong ảnh này. Bà con chụp lại gần một chiếc lá, cách khoảng một gang tay, chỗ đủ sáng, rồi gửi lại nhé.';
  }
  const r = data.result;
  if (!r) return '';
  const plant = r.plant_name?.trim();
  const lines: string[] = [];
  // Chuyên gia đã kết luận thì đọc theo chuyên gia, không đọc % của máy
  const byExpert = expertCorrected(data) || expertConfirmed(data);
  const uncertain = effectiveUncertain(data);
  const limited = byExpert ? null : limitedPlantText(r.class_code);

  // Máy chưa học bệnh nào của cây này thì không được khen lá khỏe
  if (banner && limited) return `${limited.title}. ${limited.body}`;
  if (banner === 'healthy') {
    lines.push(byExpert
      ? `Chuyên gia kết luận lá ${plant || 'cây'} này khỏe.`
      : `Lá ${plant || 'cây'} trong ảnh khỏe, Lavi không thấy dấu hiệu bệnh.`);
    lines.push('Bà con cứ chăm sóc và tưới như bình thường nhé.');
    return lines.join('\n');
  }
  if (banner === 'maybe_healthy') {
    lines.push(`Lá ${plant || 'cây'} có thể khỏe, nhưng Lavi chưa chắc.`);
    lines.push('Bà con chụp lại gần một chiếc lá, chỗ đủ sáng. Nếu lá có đốm, vàng hay héo thì nên nhờ chuyên gia xem.');
    return lines.join('\n');
  }

  const disease = stripEnglishAside(r.disease_name ?? '') || 'một bệnh chưa rõ tên';
  const says = byExpert ? 'chuyên gia kết luận là' : 'Lavi đoán là';
  lines.push(plant ? `Cây ${plant}: ${says} ${disease}.` : `${says[0].toUpperCase()}${says.slice(1)} ${disease}.`);
  const conf = spokenConfidence(r.confidence);
  if (byExpert) {
    if (data.expert_notes) lines.push('Bà con xem thêm lời dặn của chuyên gia trong hồ sơ này.');
  } else if (isPlantDoubt(r.confidence, uncertain)) {
    lines.push('Nhưng ảnh trông giống lá của cây khác hơn, nên Lavi chưa chắc. Bà con xem lại đã chọn đúng cây chưa, so với ảnh mẫu, hoặc chụp lại gần một chiếc lá.');
  } else if (uncertain) {
    lines.push(`Máy chưa chắc chắn${conf && !limited ? `, chỉ ${conf}` : ''}. Bà con nên chụp lại gần một chiếc lá, đủ sáng, hoặc nhờ chuyên gia xem.`);
  } else if (limited) {
    lines.push(`${limited.title}. ${limited.body}`);
  } else if (conf) {
    lines.push(`Máy chắc ${conf}, nhưng máy vẫn có thể nhầm.`);
  }

  const step = [...(data.treatment_guidelines ?? [])].sort((a, b) => a.step_order - b.step_order)[0];
  if (uncertain) {
    lines.push(UNSURE_SPEECH);
  } else if (!step) {
    lines.push(byExpert && data.expert_notes ? NO_GUIDE_AFTER_EXPERT_SPEECH : NO_GUIDE_SPEECH);
  } else {
    const title = step.action_title?.replace(/^\s*\d+[.)]\s*/, '').replace(/\s*&\s*/g, ' và ').trim();
    const labels = boldLabels(step.instructions ?? '').slice(0, 3);
    const detail = labels.length ? endSentence(labels.join('; ')) : firstSentence(plainMd(step.instructions ?? ''));
    if (title || detail) {
      lines.push(`Việc cần làm ngay: ${title ? endSentence(title) : ''}${title && detail ? ' ' : ''}${detail}`.trim());
    }
  }

  if (!uncertain) lines.push(...isolationLines(data));
  return lines.join('\n');
}
