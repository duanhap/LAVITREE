/** Soạn bài sổ tay với AI ngoài: tạo câu lệnh kèm đoạn trích đã duyệt, và đọc kết quả dán về. */
import { normalizeHandbookMarkdown } from './articleMarkdown.ts';
import type { ApprovedKnowledgeSnippet, FaqItem } from './types';

export function starterMarkdown(diseaseName: string, plantName: string): string {
  return `## 1. Giới thiệu chung và Tác nhân gây bệnh
Bệnh **${diseaseName}** là một trong những đối tượng dịch hại nguy hiểm thường gặp trên cây **${plantName}**, gây ảnh hưởng trực tiếp đến sinh trưởng và năng suất thu hoạch.

## 2. Triệu chứng nhận biết trên đồng ruộng
- **Giai đoạn đầu:** Xuất hiện các vết chấm nhỏ hoặc biến đổi màu sắc trên bề mặt lá/thân.
- **Giai đoạn phát triển:** Vết bệnh lan rộng nhanh, mô lá bị hoại tử, có thể xuất hiện lớp nấm mốc hoặc dịch vi khuẩn khi thời tiết ẩm ướt.
- **Hậu quả:** Cây còi cọc, lá rụng sớm, hoa và quả non bị thối hỏng.

## 3. Điều kiện phát sinh và lây lan
Nguồn bệnh lưu tồn chủ yếu trong tàn dư thực vật vụ trước hoặc trong đất. Bào tử nấm/khuẩn phát tán mạnh nhờ gió, nước mưa và dụng cụ tỉa cành.

## 4. Biện pháp quản lý và phòng trừ tổng hợp (IPM)
### 4.1. Canh tác nông nghiệp
- Vệ sinh đồng ruộng, thu gom và tiêu hủy tàn dư cây bệnh.
- Mật độ trồng thông thoáng, luân canh hợp lý.
- Cân đối dinh dưỡng N-P-K, hạn chế thừa đạm.

### 4.2. Canh tác sinh học & Hóa học
- Ưu tiên sử dụng các chế phẩm sinh học đối kháng (Trichoderma, Bacillus) vào giai đoạn đầu.
- Khi bệnh chớm xuất hiện, luân phiên sử dụng các hoạt chất đặc trị có trong danh mục được phép, tuân thủ đúng nồng độ và thời gian cách ly (PHI).`;
}

export function buildAiPrompt(approvedSources: ApprovedKnowledgeSnippet[], diseaseName: string, plantName: string): string {
  const cleanDisease = diseaseName.trim().replace(/^bệnh\s+/i, '');
  const formattedDiseaseTitle = `Bệnh ${cleanDisease}`;

  // Phân nhóm đoạn trích theo loại kiến thức
  const symptomSnippets = approvedSources.filter((s) => s.unitType === 'SYMPTOMS');
  const causeSnippets = approvedSources.filter((s) => s.unitType === 'CAUSE_CONDITIONS');
  const treatmentSnippets = approvedSources.filter(
    (s) => s.unitType === 'TREATMENT' || s.unitType === 'PREVENTION'
  );
  const otherSnippets = approvedSources.filter(
    (s) => !['SYMPTOMS', 'CAUSE_CONDITIONS', 'TREATMENT', 'PREVENTION'].includes(s.unitType)
  );

  const formatSnippetList = (list: ApprovedKnowledgeSnippet[]) => {
    if (list.length === 0) return '  (Chưa có đoạn trích cụ thể cho mục này trong kho tri thức)';
    return list
      .map(
        (s, idx) =>
          `  [Đoạn ${idx + 1}] Nguồn: "${s.sourceTitle}" (${s.organization || 'Chuyên gia Nông nghiệp'}):\n  "${s.evidenceText}"`
      )
      .join('\n\n');
  };

  return `Bạn là một Kỹ sư Bảo vệ Thực vật và Chuyên gia Cây trồng hàng đầu.
Nhiệm vụ của bạn là tổng hợp và biên soạn một bài CẨM NANG BỆNH HỌC CHUYÊN SÂU bằng định dạng Markdown cho bà con nông dân và cán bộ kỹ thuật nông nghiệp.

THÔNG TIN ĐỐI TƯỢNG:
- Cây trồng: ${plantName}
- Tên bệnh tiếng Việt: ${formattedDiseaseTitle}

DỮ LIỆU CĂN CỨ KHOA HỌC ĐÃ ĐƯỢC PHÊ DUYỆT TRONG HỆ THỐNG:
---
[1. TRIỆU CHỨNG NHẬN BIẾT - SYMPTOMS]:
${formatSnippetList(symptomSnippets)}

[2. NGUYÊN NHÂN & ĐIỀU KIỆN PHÁT SINH - CAUSE & CONDITIONS]:
${formatSnippetList(causeSnippets)}

[3. BIỆN PHÁP PHÒNG TRỪ & THUỐC BVTV - TREATMENT & PREVENTION]:
${formatSnippetList(treatmentSnippets)}
${otherSnippets.length > 0 ? `\n[4. TƯ LIỆU THAM KHẢO KHÁC]:\n${formatSnippetList(otherSnippets)}` : ''}
---

YÊU CẦU BIÊN TẬP & QUY TẮC BẮT BUỘC:
1. QUY TẮC TRUNG THỰC TUYỆT ĐỐI VỚI NGUỒN (STRICT GROUNDING):
   - CHỈ sử dụng thông tin, số liệu, tên hoạt chất, biện pháp và lưu ý an toàn CÓ TRONG "DỮ LIỆU CĂN CỨ KHOA HỌC" ở trên.
   - TUYỆT ĐỐI KHÔNG tự suy diễn hoặc bịa thêm tên thuốc, hoạt chất hóa học, nhóm FRAC, liều lượng hay số ngày cách ly (PHI) từ kiến thức nền nếu đoạn trích không nêu rõ.
   - Nếu mục [3. BIỆN PHÁP PHÒNG TRỪ & THUỐC BVTV] ghi trống hoặc không có hoạt chất cụ thể: ở Mục 4.2/4.3 chỉ trình bày đúng những gì có trong đoạn trích (nếu không có, ghi rõ "Chưa có dữ liệu đoạn trích đã duyệt cho phần này trong kho tri thức"); ở Mục 5 TUYỆT ĐỐI KHÔNG tự bịa bảng hoạt chất/PHI, hãy ghi rõ "Chưa có dữ liệu hoạt chất được phê duyệt trong kho tri thức cho bệnh này."
2. QUY TẮC CẤM: TUYỆT ĐỐI KHÔNG ghi bất kỳ mã máy hay mã dataset nội bộ nào vào bài viết, tiêu đề hay tóm tắt. Nông dân chỉ cần đọc Tên bệnh tiếng Việt (ví dụ: "${formattedDiseaseTitle}") và Tên khoa học chuẩn Latin của nấm/khuẩn gây bệnh (ví dụ: Venturia inaequalis).
3. LƯU Ý BẢNG BIỂU MARKDOWN: Nếu Mục 5 có bảng, BẮT BUỘC phải xuống dòng (\\n) sau mỗi hàng của bảng (ví dụ: | Cột 1 | Cột 2 |\\n|---|---|\\n| Dòng 1 | Dòng 2 |\\n). TUYỆT ĐỐI KHÔNG ghép các hàng trên cùng một dòng bằng dấu "||" vì sẽ làm hỏng định dạng bảng.
4. Văn phong chuẩn mực khoa học nông nghiệp nhưng mộc mạc, mạch lạc, dễ nhớ, thiết thực cho bà con nông dân.
5. KHÔNG chép thô nguyên khối các đoạn trích. Hãy đúc kết, liên kết các số liệu (nhiệt độ, ẩm độ, mật độ, liều lượng) có trong nguồn thành các câu văn gãy gọn, có danh sách gạch đầu dòng rõ ràng.
6. Nội dung Markdown theo cấu trúc 5 phần sau:
   - ## 1. Giới thiệu chung và Tác nhân gây bệnh
   - ## 2. Triệu chứng nhận biết trên đồng ruộng (phân kỳ theo dữ liệu nguồn nếu có)
   - ## 3. Điều kiện phát sinh và lây lan (thời tiết, ẩm độ, mùa vụ, cơ chế lây truyền theo nguồn)
   - ## 4. Biện pháp quản lý và phòng trừ tổng hợp (IPM):
     - ### 4.1. Canh tác nông nghiệp & Vệ sinh đồng ruộng (theo nguồn)
     - ### 4.2. Biện pháp sinh học (chỉ ghi nếu nguồn có đề cập, không có thì ghi chú chưa có dữ liệu)
     - ### 4.3. Biện pháp hóa học (chỉ ghi hoạt chất có trong nguồn, không có thì ghi chú chưa có dữ liệu)
   - ## 5. Bảng tóm tắt hoạt chất và lưu ý an toàn (chỉ lập bảng Markdown gồm: Cột 1: Hoạt chất / Nhóm thuốc | Cột 2: Cơ chế tác động | Cột 3: Lưu ý cách ly PHI & An toàn nếu nguồn có nêu; nếu nguồn không có hoạt chất nào thì ghi chú "Chưa có dữ liệu hoạt chất được phê duyệt trong kho tri thức cho bệnh này.")

7. Kèm theo danh sách 3–5 câu hỏi thường gặp (FAQ) bám sát dữ liệu nguồn ở trên kèm câu giải đáp súc tích, dễ hiểu.

ĐỊNH DẠNG ĐẦU RA BẮT BUỘC:
Chỉ trả về DUY NHẤT một khối JSON hợp lệ theo schema sau (không thêm văn bản giải thích ngoài JSON):
\`\`\`json
{
  "title": "Cẩm nang nhận biết và phòng trị ${formattedDiseaseTitle} trên cây ${plantName}",
  "summary": "Tóm tắt ngắn súc tích 1-2 câu về triệu chứng chính và phác đồ điều trị hiệu quả.",
  "content_markdown": "Nội dung bài viết đầy đủ theo khung Markdown 5 mục ở trên...",
  "faq": [
    {
      "question": "Câu hỏi thực tế 1 mà nông dân hay hỏi?",
      "answer": "Câu trả lời giải thích chi tiết..."
    },
    {
      "question": "Câu hỏi 2...",
      "answer": "Câu trả lời 2..."
    }
  ]
}
\`\`\`
`;
}

export interface AiDraft {
  title?: string;
  summary?: string;
  content?: string;
  faq?: FaqItem[];
}

const asText = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');

/** Đọc phản hồi dán từ AI: khối JSON, hoặc bài Markdown thuần. Không đọc được thì trả null. JSON hỏng thì ném lỗi. */
export function parseAiDraft(rawText: string, classCode: string): AiDraft | null {
  const clean = (v: unknown) => normalizeHandbookMarkdown(asText(v), classCode);
  const fenced = rawText.match(/```(?:json)?\s*(\{[\s\S]*\})\s*```/i)?.[1];
  const json = fenced ?? rawText.slice(Math.max(rawText.indexOf('{'), 0), rawText.lastIndexOf('}') + 1);
  if (json.startsWith('{')) {
    const parsed = JSON.parse(json) as Record<string, unknown>;
    const faq = (Array.isArray(parsed.faq) ? (parsed.faq as Record<string, unknown>[]) : [])
      .map((f) => ({ question: clean(f.question ?? f.q ?? f.cau_hoi), answer: clean(f.answer ?? f.a ?? f.cau_tra_loi) }))
      .filter((f) => f.question || f.answer);
    return {
      title: clean(parsed.title) || undefined,
      summary: clean(parsed.summary) || undefined,
      content: clean(parsed.content_markdown) || undefined,
      faq: faq.length > 0 ? faq : undefined,
    };
  }
  return /^#{1,3}\s/m.test(rawText) ? { content: clean(rawText) } : null;
}
