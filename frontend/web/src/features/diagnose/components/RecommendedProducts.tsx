import React, { useState } from 'react';
import type { ProductItem } from '../types';
import { Package, ChevronDown, ChevronRight, AlertCircle, Ban, Clock, FlaskConical, Leaf } from 'lucide-react';
import { FARMING_SUPPLY_TYPE, classifyMedicine, effectivePhiDays, smallestPhi, splitByHarvest } from '../harvestRule';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { formatVND } from '@/lib/format';
import { safeHref } from '@/lib/utils';

interface RecommendedProductsProps {
  products: ProductItem[];
  isUncertain: boolean;
  /** B3: số ngày tới lúc hái; null = người dùng chưa biết, undefined = chưa trả lời */
  harvestDays?: number | null;
  /** UAT2 P2: trang Lịch sử không có khung "Bao lâu nữa bạn hái?", nên câu nhắc phải khác */
  context?: 'diagnose' | 'history';
}

/** Phân bón, bạt, lưới... không phải thuốc: không có thời gian cách ly và không đứng chung với thuốc. */
const isSupply = (p: ProductItem) => p.medicine_type === FARMING_SUPPLY_TYPE;

function phiText(p: ProductItem): string | null {
  if (isSupply(p)) return null;
  const days = effectivePhiDays(p);
  if (days === 0) return null;
  return days >= 999 ? 'chưa rõ thời gian cách ly' : `cách ly ${days} ngày`;
}

/** TASK-76: một dòng gọn (ảnh, tên, hoạt chất, cách ly, giá); cách dùng đầy đủ nằm ở trang chi tiết. */
const ProductRow: React.FC<{ product: ProductItem; newTab: boolean }> = ({ product: p, newTab }) => {
  const [failed, setFailed] = useState(false);
  const src = safeHref(p.image_url);
  const Icon = p.medicine_type === 'Vật tư canh tác' ? Package : p.medicine_type === 'Sinh học' ? Leaf : FlaskConical;
  const phi = phiText(p);
  const ingredient = p.active_ingredient?.trim();
  return (
    <li className="min-w-0">
      <Link
        to={`/store/${encodeURIComponent(p.id)}`}
        // Kết quả khám chỉ nằm trên trang này: mở thẻ mới để xem thuốc xong vẫn còn kết quả
        target={newTab ? '_blank' : undefined}
        rel={newTab ? 'noopener' : undefined}
        className="flex h-full items-center gap-3 rounded-xl border border-border bg-card p-2 transition-colors hover:border-primary/50 hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <span className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border/60 bg-white dark:bg-muted/20">
          {src && !failed ? (
            <img
              src={src}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              className="h-full w-full object-contain p-1"
              onError={() => setFailed(true)}
            />
          ) : (
            <Icon className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
          )}
        </span>
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="line-clamp-2 break-words text-sm font-semibold leading-snug text-foreground">{p.name}</span>
          {ingredient && <span className="block truncate text-xs text-muted-foreground">{ingredient}</span>}
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            {p.price > 0 && <span className="font-bold tabular-nums text-primary">{formatVND(p.price)}</span>}
            {phi && (
              <span className="inline-flex items-center gap-1 rounded-full border border-status-confusion/30 bg-status-confusion-bg px-2 py-0.5 font-medium text-status-confusion">
                <Clock className="h-3 w-3" aria-hidden="true" /> {phi}
              </span>
            )}
          </span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Link>
    </li>
  );
};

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
  const usableCards = [...split.always, ...split.usable].filter(p => !isSupply(p));
  const supplies = split.always.filter(isSupply);
  const medicineCount = products.length - supplies.length;
  const pendingMinPhi = smallestPhi(split.needsDate.map(p => effectivePhiDays(p)));

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 border-b border-border pb-2">
        <Package className="h-5 w-5 text-primary" />
        <h3 className="text-lg font-semibold text-foreground">
          Thuốc gợi ý cho bệnh này
        </h3>
        <span className="ml-auto text-xs text-muted-foreground font-medium">
          {medicineCount} thuốc{split.blocked.length > 0 ? `, ${usableCards.length} dùng được` : ''}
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
            Độ tin cậy của mô hình chưa đạt ngưỡng tối ưu. Để tránh phun thuốc thừa, bạn nên tham khảo kỹ trước khi áp dụng.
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
                Lưu ý: Chỉ sử dụng thuốc khi chuyên gia đã xác nhận chẩn đoán.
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
            <ul className="grid gap-2 sm:grid-cols-2">
              {usableCards.map(p => (
                <ProductRow key={p.id} product={p} newTab={context === 'diagnose'} />
              ))}
            </ul>
          )}

          {usableCards.length === 0 && split.needsDate.length === 0 && (
            <p className="rounded-xl border border-border bg-muted/40 p-3.5 text-sm text-foreground">
              Chưa có thuốc nào kịp trước ngày hái. Bạn ngắt bỏ lá bệnh, và hỏi Lavi hoặc chuyên gia trước khi phun bất cứ thứ gì.
            </p>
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
                <ul className="grid gap-2 sm:grid-cols-2">
                  {split.needsDate.map(p => (
                    <ProductRow key={p.id} product={p} newTab={context === 'diagnose'} />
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

          {supplies.length > 0 && (
            <div className="space-y-2 pt-1">
              <p className="text-sm font-semibold text-muted-foreground">Chăm cho cây khỏe lại (không phải thuốc trị bệnh)</p>
              <ul className="grid gap-2 sm:grid-cols-2">
                {supplies.map(p => (
                  <ProductRow key={p.id} product={p} newTab={context === 'diagnose'} />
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
