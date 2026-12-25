import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Camera, ChevronDown, ChevronUp, Images, UserCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ImageViewer } from '@/components/ImageViewer';
import apiClient from '@/lib/api-client';
import type { KnowledgeImageItem } from '@/features/handbook/types';
import { formatConfidence } from '../confidence';
import { pickCompareImages, signsOf } from '../diseaseSigns';
import { plantKeyOf, plantNameOf } from '../plants';
import type { Top3Item } from '../types';

interface DiseaseCompareProps {
  top3: Top3Item[];
  /** Ảnh người dùng vừa chụp, để đặt cạnh ảnh mẫu */
  userImageUrl?: string | null;
  /** Ảnh giống cây khác với cây đã chọn: % trong một cây không còn nghĩa, không ghi ra */
  hidePercent?: boolean;
  onRetake: () => void;
  /** Không truyền thì không hiện nút hỏi chuyên gia */
  onAskExpert?: () => void;
  expertSent?: boolean;
}

/**
 * Ảnh mẫu và dấu hiệu của bệnh máy đoán cùng bệnh thứ 2, thứ 3, để người dùng tự đối chiếu (góp ý 22/12).
 * Mỗi lúc chỉ mở một bệnh, ảnh nằm gọn một hàng (góp ý 25/12: ba bệnh cùng mở thì trang quá dài).
 * Người dùng thấy giống bệnh khác hơn thì được chỉ cách chụp lại hoặc hỏi chuyên gia; kết quả của máy không đổi theo.
 */
export const DiseaseCompare: React.FC<DiseaseCompareProps> = ({
  top3,
  userImageUrl,
  hidePercent,
  onRetake,
  onAskExpert,
  expertSent,
}) => {
  const [zoomed, setZoomed] = useState<{ images: KnowledgeImageItem[]; index: number; title: string } | null>(null);
  const [openCode, setOpenCode] = useState<string | null>(top3?.[0]?.class_code ?? null);
  const [closer, setCloser] = useState<string | null>(null);

  if (!top3?.length) return null;

  return (
    <section aria-labelledby="disease-compare-title" className="rounded-xl border border-border bg-card p-4">
      <div className="space-y-1 pb-3">
        <h4 id="disease-compare-title" className="flex items-center gap-2 text-sm font-bold text-foreground">
          <Images className="h-4 w-4 shrink-0 text-primary" /> So lá của bạn với ảnh mẫu
        </h4>
        <p className="text-xs text-muted-foreground">{top3.length > 1 ? 'Bấm tên bệnh để so từng bệnh. ' : ''}Bấm ảnh để xem to rồi lật qua từng ảnh.</p>
      </div>

      {top3.map((item, index) => (
        <DiseaseRow
          key={item.class_code}
          item={item}
          index={index}
          open={openCode === item.class_code}
          onToggle={() => setOpenCode((code) => (code === item.class_code ? null : item.class_code))}
          hidePercent={hidePercent}
          onZoom={(images, at) => {
            const plant = plantNameOf(plantKeyOf(item.class_code));
            setZoomed({ images, index: at, title: `${item.disease_name}${plant ? ` · cây ${plant.toLowerCase()}` : ''}` });
          }}
        >
          {index > 0 && closer !== item.class_code && (
            <Button type="button" variant="outline" size="sm" className="h-10" onClick={() => setCloser(item.class_code)}>
              Lá của tôi giống bệnh này hơn
            </Button>
          )}
          {closer === item.class_code && (
            <div role="status" className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-xs text-foreground">
              <p>
                Lavi chưa đổi kết quả theo cảm nhận. Bạn chụp lại gần đúng chỗ giống ảnh mẫu để Lavi khám lại
                {onAskExpert ? ', hoặc nhờ chuyên gia xem.' : '.'} Khoan mua thuốc cho tới khi chắc bệnh.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" className="h-10" onClick={onRetake}>
                  <Camera className="mr-1.5 h-4 w-4" /> Chụp lại
                </Button>
                {onAskExpert && (
                  <Button type="button" size="sm" variant="outline" className="h-10" onClick={onAskExpert} disabled={expertSent}>
                    <UserCheck className="mr-1.5 h-4 w-4" /> {expertSent ? 'Đã gửi chuyên gia' : 'Hỏi chuyên gia'}
                  </Button>
                )}
              </div>
            </div>
          )}
        </DiseaseRow>
      ))}

      <ImageViewer
        images={zoomed?.images ?? []}
        index={zoomed?.index ?? null}
        onIndexChange={(index) => setZoomed((prev) => (prev && index !== null ? { ...prev, index } : null))}
        title={zoomed?.title ?? ''}
        compareUrl={userImageUrl}
      />
    </section>
  );
};

interface DiseaseRowProps {
  item: Top3Item;
  index: number;
  open: boolean;
  onToggle: () => void;
  hidePercent?: boolean;
  onZoom: (images: KnowledgeImageItem[], index: number) => void;
  children?: React.ReactNode;
}

/** Số ảnh nằm trên một hàng; ảnh còn lại xem bằng cách lật trong khung xem to */
const THUMBS = 4;

const DiseaseRow: React.FC<DiseaseRowProps> = ({ item, index, open, onToggle, hidePercent, onZoom, children }) => {
  // null = đang tải; chỉ tải khi mở để không kéo ảnh người dùng không xem
  const [images, setImages] = useState<KnowledgeImageItem[] | null>(null);
  const [failed, setFailed] = useState<ReadonlySet<number>>(new Set());
  const [loadError, setLoadError] = useState(false);
  const signs = signsOf(item.class_code);
  const plant = plantNameOf(plantKeyOf(item.class_code));

  useEffect(() => {
    if (!open || images) return;
    let alive = true;
    apiClient
      .get<KnowledgeImageItem[]>('/knowledge/images', { params: { model_class: item.class_code } })
      .then((res) => alive && setImages(Array.isArray(res.data) ? pickCompareImages(res.data) : []))
      .catch(() => {
        if (!alive) return;
        setLoadError(true);
        setImages([]);
      });
    return () => {
      alive = false;
    };
  }, [open, images, item.class_code]);

  const shown = (images ?? []).filter((img) => img.image_url && !failed.has(img.id));

  return (
    <div className="border-t border-border/60">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex min-h-14 w-full items-center justify-between gap-2 py-2 text-left"
      >
        <span className="min-w-0">
          <span className="block text-xs text-muted-foreground">
            {index === 0 ? 'Lavi đoán' : 'Cũng có thể là'}
            {plant && <> · <strong className="font-semibold text-primary">Cây {plant.toLowerCase()}</strong></>}
          </span>
          <span className="block break-words text-sm font-bold text-foreground">{item.disease_name}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-sm font-semibold tabular-nums text-muted-foreground">
          {!hidePercent && formatConfidence(item.confidence)}
          {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </span>
      </button>

      {open && (
        <div className="space-y-2.5 pb-4">
          {signs.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-sm text-foreground">
              {signs.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          )}
          {images === null ? (
            <p className="text-xs text-muted-foreground">Đang tải ảnh mẫu…</p>
          ) : shown.length > 0 ? (
            <div className="grid grid-cols-4 gap-2">
              {shown.slice(0, THUMBS).map((img, i) => (
                <button
                  key={img.id}
                  type="button"
                  onClick={() => onZoom(shown, i)}
                  aria-label={`Xem to ảnh mẫu: ${img.caption}`}
                  className="relative aspect-square overflow-hidden rounded-lg border border-border bg-muted focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <img
                    src={img.image_url}
                    alt=""
                    loading="lazy"
                    onError={() => setFailed((prev) => new Set(prev).add(img.id))}
                    className="h-full w-full object-cover"
                  />
                  {i === THUMBS - 1 && shown.length > THUMBS && (
                    <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-base font-bold text-white">
                      +{shown.length - THUMBS + 1}
                    </span>
                  )}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              {loadError ? 'Chưa tải được ảnh mẫu, bạn thử lại sau.' : 'Chưa có ảnh mẫu, bạn so theo dấu hiệu ở trên.'}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {!item.class_code.endsWith('___healthy') && (
              <Link
                to={`/handbook/${encodeURIComponent(item.class_code)}`}
                target="_blank"
                className="inline-flex min-h-10 items-center gap-1 text-xs font-semibold text-primary hover:underline"
              >
                <BookOpen className="h-3.5 w-3.5" /> Đọc thêm trong Sổ tay
              </Link>
            )}
            {children}
          </div>
        </div>
      )}
    </div>
  );
};

export default DiseaseCompare;
