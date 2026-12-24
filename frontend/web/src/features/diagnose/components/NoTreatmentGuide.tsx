import { BookOpen } from 'lucide-react';

/**
 * UAT 21/12: bệnh chưa có bài Sổ tay (hoặc bài chưa có mục xử lý). Trước đây hiện 4 "việc chung" không có nguồn;
 * giờ nói thật và chỉ chỗ hỏi, không đoán cách chữa.
 */
export function NoTreatmentGuide({ expertConcluded = false }: { expertConcluded?: boolean }) {
  return (
    <div className="flex gap-3 rounded-xl border border-border bg-muted/40 p-4 text-sm">
      <BookOpen className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
      <div className="space-y-1">
        <p className="font-semibold text-foreground">Sổ tay chưa có cách xử lý cho bệnh này</p>
        <p className="text-muted-foreground">
          {expertConcluded ? (
            <>Bạn làm theo lời dặn của chuyên gia ở trên. Chưa rõ thì bấm <strong>Hỏi tiếp chuyên gia</strong>.</>
          ) : (
            <>Bạn bấm <strong>Nhờ chuyên gia</strong> ở cuối trang để kỹ sư xem, hoặc hỏi Lavi. Đừng tự phun thuốc khi chưa rõ bệnh.</>
          )}
        </p>
      </div>
    </div>
  );
}
