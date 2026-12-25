import { AlertCircle, BookOpen } from 'lucide-react';

/**
 * UAT 21/12: bệnh chưa có bài Sổ tay (hoặc bài chưa có mục xử lý). Trước đây hiện 4 "việc chung" không có nguồn;
 * giờ nói thật và chỉ chỗ hỏi, không đoán cách chữa.
 */
export function NoTreatmentGuide({ expertConcluded = false, uncertain = false }: { expertConcluded?: boolean; uncertain?: boolean }) {
  // Phản biện 24/12: chưa chắc bệnh thì không đưa cách chữa lẫn thuốc (máy chủ cũng không gửi về)
  if (uncertain) {
    return (
      <div className="flex gap-3 rounded-xl border border-status-uncertain/30 bg-status-uncertain-bg/40 p-4 text-sm">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-status-uncertain" />
        <div className="space-y-1">
          <p className="font-semibold text-foreground">Chưa chắc bệnh nên Lavi chưa đưa cách chữa và thuốc</p>
          <p className="text-muted-foreground">
            {expertConcluded
              ? 'Bạn làm theo lời dặn của chuyên gia ở trên. Chưa rõ thì bấm Hỏi tiếp chuyên gia.'
              : 'Bạn khoan phun thuốc. Hãy chụp lại một lá gần và rõ hơn, hoặc nhờ chuyên gia xem. Khi chuyên gia kết luận, cách chữa sẽ hiện trong hồ sơ khám này.'}
          </p>
        </div>
      </div>
    );
  }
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
