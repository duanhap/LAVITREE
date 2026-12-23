import React from 'react';
import { DIAGNOSIS_DISCLAIMER } from '@/features/diagnose/constants';

interface Props {
  plantName?: string | null;
  severity?: string | null;
  title: React.ReactNode;
  /** Trang Lịch sử nằm trong Dialog nên tiêu đề phải là DialogTitle. */
  TitleTag?: React.ElementType;
  /** Nút "Đọc cho tôi nghe" ở góc phải. */
  actions?: React.ReactNode;
  /** Nhãn trạng thái + độ tin cậy, nằm ngay dưới tên bệnh (UAT 22/12: trước nằm dưới ảnh, phải kéo mới thấy). */
  status?: React.ReactNode;
  children?: React.ReactNode;
}

/**
 * Phần đầu kết quả khám, dùng chung cho trang chủ và trang Lịch sử (UAT 21/12: hai nơi phải giống nhau,
 * và bản cũ xếp 4 khung chồng nhau làm trang dài). Cây • mức nặng, tên bệnh, câu miễn trừ một dòng, nút đọc bên phải.
 */
export const ResultHeader: React.FC<Props> = ({ plantName, severity, title, TitleTag = 'h2', actions, status, children }) => (
  <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-3 border-b border-border pb-4">
    <div className="min-w-0 flex-1 basis-72 space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {plantName && <span className="text-xs font-bold uppercase tracking-wider text-primary">{plantName}</span>}
        {severity && (
          <>
            <span className="text-xs text-muted-foreground">•</span>
            <span className="text-xs font-medium text-muted-foreground">{severity}</span>
          </>
        )}
      </div>
      <TitleTag className="text-xl md:text-2xl font-extrabold tracking-tight text-foreground break-words">{title}</TitleTag>
      {status}
      <p className="text-xs text-muted-foreground">{DIAGNOSIS_DISCLAIMER}</p>
      {children}
    </div>
    {actions && <div className="min-w-0 sm:shrink-0">{actions}</div>}
  </div>
);

export default ResultHeader;
