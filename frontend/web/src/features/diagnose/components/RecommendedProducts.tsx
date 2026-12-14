import React, { useState } from 'react';
import type { ProductItem } from '../types';
import { Package, ChevronDown, AlertCircle, ShoppingCart, Ban, Clock } from 'lucide-react';
import { classifyMedicine, effectivePhiDays, smallestPhi, splitByHarvest } from '../harvestRule';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { formatVND } from '@/lib/format';

interface RecommendedProductsProps {
  products: ProductItem[];
  isUncertain: boolean;
  /** B3: số ngày tới lúc hái; null = người dùng chưa biết, undefined = chưa trả lời */
  harvestDays?: number | null;
  /** UAT2 P2: trang Lịch sử không có khung "Bao lâu nữa bạn hái?", nên câu nhắc phải khác */
  context?: 'diagnose' | 'history';
}

function phiText(p: ProductItem): string | null {
  const days = effectivePhiDays(p);
  if (days === 0) return null;
  return days >= 999 ? 'chưa rõ thời gian cách ly' : `cách ly ${days} ngày`;
}

export const RecommendedProducts: React.FC<RecommendedProductsProps> = ({
  products,
  isUncertain,
  harvestDays,
  context = 'diagnose',
}) => {
  const [isExpanded, setIsExpanded] = useState<boolean>(!isUncertain);
  const [showPendingChemicals, setShowPendingChemicals] = useState(false);

  // Nếu danh sách rỗng (ví dụ cây khỏe mạnh ___healthy), ẩn hoàn toàn khối theo screens.md mục 4
  if (!products || products.length === 0) {
    return null;
  }

  const split = splitByHarvest(products, p => classifyMedicine(p, harvestDays));
  const usableCards = [...split.always, ...split.usable];
  const pendingMinPhi = smallestPhi(split.needsDate.map(p => effectivePhiDays(p)));

  const renderCard = (p: ProductItem) => (
    <div
      key={p.id}
      className="flex flex-col justify-between rounded-xl border border-border bg-card p-3.5 shadow-xs hover:border-primary/40 transition-colors"
    >
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <h4 className="font-semibold text-sm text-foreground line-clamp-1">{p.name}</h4>
          <span className="shrink-0 text-xs font-bold text-primary tabular-nums">{formatVND(p.price)}</span>
        </div>
        <p className="text-xs text-muted-foreground line-clamp-2">
          <span className="font-medium text-foreground">Hoạt chất: </span>
          {p.active_ingredient}
        </p>
        {phiText(p) && (
          <span className="inline-flex items-center gap-1 rounded-full bg-status-confusion-bg px-2 py-0.5 text-xs font-medium text-status-confusion border border-status-confusion/30">
            <Clock className="h-3 w-3" /> {phiText(p)}
          </span>
        )}
        {p.dosage_instruction && (
          <div className="rounded-md bg-secondary/50 p-2 text-xs text-muted-foreground break-words">
            <span className="font-medium text-foreground">Liều dùng: </span>
            {p.dosage_instruction}
          </div>
        )}
      </div>
      <div className="pt-3 mt-2 border-t border-border/50 flex items-center justify-between text-xs text-muted-foreground">
        <span>Quy cách: {p.unit || 'Gói/Chai'}</span>
        <Link
          to={`/store/${encodeURIComponent(p.id)}`}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 -mr-2 text-primary font-medium text-xs hover:bg-primary/10 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          aria-label={`Xem và mua ${p.name}`}
        >
          <ShoppingCart className="h-3 w-3" /> Xem để mua
        </Link>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 border-b border-border pb-2">
        <Package className="h-5 w-5 text-primary" />
        <h3 className="text-lg font-semibold text-foreground">
          Vật tư & Thuốc BVTV Đặc trị Gợi ý
        </h3>
        <span className="ml-auto text-xs text-muted-foreground font-medium">
          {products.length} sản phẩm
        </span>
      </div>

      {/* Trường hợp Chưa chắc chắn (isUncertain = true): Thu gọn sau dòng cảnh báo */}
      {isUncertain && !isExpanded ? (
        <div className="rounded-xl border border-status-uncertain/30 bg-status-uncertain-bg/40 p-4 text-center space-y-3">
          <div className="flex items-center justify-center gap-2 text-status-uncertain text-sm font-medium">
            <AlertCircle className="h-4 w-4" />
            <span>Chỉ tham khảo sau khi chuyên gia xác nhận bệnh</span>
          </div>
          <p className="text-xs text-muted-foreground max-w-md mx-auto">
            Độ tin cậy của mô hình chưa đạt ngưỡng tối ưu. Để tránh lạm dụng thuốc BVTV, bạn nên tham khảo kỹ trước khi áp dụng.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setIsExpanded(true)}
            className="text-xs font-medium border-border"
          >
            <span>Xem danh mục vật tư ({products.length})</span>
            <ChevronDown className="h-3.5 w-3.5 ml-1" />
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          {isUncertain && (
            <div className="flex items-center justify-between rounded-lg bg-status-uncertain-bg/40 px-3 py-2 text-xs text-status-uncertain border border-status-uncertain/20">
              <span className="flex items-center gap-1.5 font-medium">
                <AlertCircle className="h-3.5 w-3.5" />
                Lưu ý: Chỉ sử dụng thuốc khi chuyên gia BVTV đã xác nhận chẩn đoán.
              </span>
              <button
                type="button"
                onClick={() => setIsExpanded(false)}
                className="text-xs font-medium underline hover:text-foreground"
              >
                Thu gọn
              </button>
            </div>
          )}

          {/* B3: sinh học / vật tư luôn đứng trước; thuốc hóa học theo số ngày tới lúc hái (cùng luật với Lavi) */}
          {usableCards.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {usableCards.map(p => renderCard(p))}
            </div>
          )}

          {split.needsDate.length > 0 && (
            <div className="rounded-xl border border-status-confusion/30 bg-status-confusion-bg/40 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                  <Clock className="h-4 w-4 text-status-confusion shrink-0" />
                  {pendingMinPhi !== null && pendingMinPhi < 999
                    ? `Thuốc hóa học: chỉ dùng nếu còn hơn ${pendingMinPhi} ngày mới hái`
                    : 'Thuốc hóa học: chỉ dùng khi biết ngày hái'}
                </p>
                <button
                  type="button"
                  onClick={() => setShowPendingChemicals(v => !v)}
                  aria-expanded={showPendingChemicals}
                  className="text-xs font-semibold text-primary underline underline-offset-2"
                >
                  {showPendingChemicals ? 'Thu gọn' : `Xem ${split.needsDate.length} thuốc`}
                </button>
              </div>
              <p className="text-xs text-muted-foreground">
                {context === 'history'
                  ? 'Lần khám này chưa có ngày hái nên Lavi chưa gợi ý dùng thuốc hóa học. Hỏi Lavi kèm số ngày còn tới lúc hái để biết thuốc nào dùng được.'
                  : 'Chưa biết ngày hái nên Lavi chưa gợi ý dùng thuốc hóa học. Trả lời "Bao lâu nữa bạn hái?" ở trên để biết thuốc nào dùng được.'}
              </p>
              {showPendingChemicals && (
                <ul className="space-y-2">
                  {split.needsDate.map(p => (
                    <li key={p.id} className="rounded-lg border border-border bg-card p-3 text-xs space-y-1">
                      <p className="font-semibold text-sm text-foreground">
                        {p.name}
                        {phiText(p) && <span className="ml-1.5 font-medium text-status-confusion">({phiText(p)})</span>}
                      </p>
                      <p className="text-muted-foreground">Hoạt chất: {p.active_ingredient}</p>
                      {p.dosage_instruction && (
                        <p className="text-muted-foreground break-words">
                          <span className="font-medium text-foreground">Liều dùng: </span>
                          {p.dosage_instruction}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {split.blocked.length > 0 && (
            <div className="rounded-xl border border-border bg-muted/40 p-3.5 space-y-2 opacity-90">
              <p className="text-sm font-semibold text-muted-foreground flex items-center gap-1.5">
                <Ban className="h-4 w-4 shrink-0" /> Không dùng được vì sắp hái
              </p>
              <ul className="space-y-1">
                {split.blocked.map(p => (
                  <li key={p.id} className="text-xs text-muted-foreground">
                    <span className="font-medium line-through decoration-muted-foreground/60">{p.name}</span>
                    {' '}
                    ({phiText(p) ? `cần ${phiText(p)}` : 'chưa rõ thời gian cách ly'})
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default RecommendedProducts;
