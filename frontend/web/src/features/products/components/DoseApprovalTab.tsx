import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ExternalLink, Pencil, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { formatUsageProfileSummary, hasDose, isUsageEmpty, missingForSchedule } from '@/features/admin/lib/usage-profile';
import { getErrorMessage } from '@/lib/api-client';
import { matchesSearch } from '@/lib/searchText';
import { safeHref } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getAllUsageRules, verifyUsageRule } from '../api';
import type { UsageRuleWithProduct } from '../types';

/** Liều hiện cho người duyệt: ưu tiên phiếu có cấu trúc, không có thì đoạn chữ. */
const doseOf = (r: UsageRuleWithProduct) =>
  (r.profile && !isUsageEmpty(r.profile) ? formatUsageProfileSummary(r.profile) : '') || r.dosage_instruction?.trim() || '';

/** Một chỗ duyệt mọi liều theo cây và theo bệnh, thay vì phải mở từng thuốc. Máy chủ ghi ai duyệt, lúc nào. */
export const DoseApprovalTab: React.FC<{ onPendingChange?: (pending: number) => void; productPath?: string }> = ({
  onPendingChange,
  productPath = '/admin/inventory/products',
}) => {
  const [rules, setRules] = useState<UsageRuleWithProduct[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<number | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setRules(await getAllUsageRules());
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const pending = rules?.filter((r) => !r.is_verified).length ?? 0;
  useEffect(() => {
    if (rules) onPendingChange?.(pending);
  }, [rules, pending, onPendingChange]);

  const shown = useMemo(
    () =>
      (rules ?? []).filter(
        (r) => r.is_verified === showDone && matchesSearch(search, [r.product_name, r.plant_name, r.disease_name])
      ),
    [rules, showDone, search]
  );

  const setVerified = async (rule: UsageRuleWithProduct, verified: boolean) => {
    setBusy(rule.id);
    try {
      const saved = await verifyUsageRule(rule.product_id, rule.id, verified);
      setRules((prev) => prev && prev.map((r) => (r.id === rule.id ? { ...r, ...saved, product_name: r.product_name } : r)));
      toast.success(verified ? `Đã duyệt liều ${rule.product_name}.` : `Đã bỏ duyệt liều ${rule.product_name}.`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  if (error) {
    return (
      <div className="space-y-3 rounded-2xl border border-border bg-card p-8 text-center text-sm">
        <p role="alert">{error}</p>
        <Button type="button" size="sm" variant="outline" onClick={() => void load()}>
          Thử lại
        </Button>
      </div>
    );
  }
  if (!rules) return <div role="status" aria-label="Đang tải" className="h-40 animate-pulse rounded-2xl border border-border bg-card" />;

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-muted-foreground">
        So liều với nhãn hoặc nguồn rồi bấm Duyệt. Liều đã duyệt, có đủ khoảng cách và số lần phun, thì hệ thống mới dùng để xếp lịch cho nông dân.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" className="h-10" aria-pressed={!showDone} variant={showDone ? 'outline' : 'default'} onClick={() => setShowDone(false)}>
          Chờ duyệt ({pending})
        </Button>
        <Button type="button" size="sm" className="h-10" aria-pressed={showDone} variant={showDone ? 'default' : 'outline'} onClick={() => setShowDone(true)}>
          Đã duyệt ({rules.length - pending})
        </Button>
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Tìm liều"
          placeholder="Tìm tên thuốc, cây hoặc bệnh"
          className="h-10 min-w-0 flex-1 basis-52 text-sm sm:max-w-sm"
        />
      </div>

      {shown.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border bg-card p-10 text-center text-sm text-muted-foreground">
          {search ? 'Không có liều nào khớp.' : showDone ? 'Chưa duyệt liều nào.' : 'Không còn liều nào chờ duyệt.'}
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {shown.map((r) => {
            const dose = doseOf(r);
            const ready = hasDose(r.profile);
            const missing = missingForSchedule(r.profile);
            const source = safeHref(r.source_url);
            return (
              <li key={r.id} className="flex min-w-0 flex-col gap-2 rounded-2xl border border-border bg-card p-4 text-sm">
                <div className="min-w-0">
                  <h3 className="break-words font-bold text-foreground">{r.product_name}</h3>
                  <p className="text-xs text-muted-foreground">
                    {r.plant_name}
                    {r.disease_name ? ` · ${r.disease_name}` : ' · mọi bệnh của cây này'}
                  </p>
                </div>
                <p className={dose ? 'line-clamp-6 whitespace-pre-line break-words leading-relaxed' : 'text-status-confusion'}>
                  {dose || 'Chưa ghi gì.'}
                </p>
                {!ready ? (
                  <p className="text-xs font-semibold text-status-confusion">Thiếu liều nên chưa duyệt được. Hãy ghi liều theo nhãn trước.</p>
                ) : (
                  missing.length > 0 && (
                    <p className="text-xs text-status-confusion">Duyệt xong vẫn chưa xếp lịch được: thiếu {missing.join(' và ')}.</p>
                  )
                )}
                {r.is_verified && r.verified_at && (
                  <p className="text-xs text-muted-foreground">
                    Duyệt ngày {new Date(r.verified_at).toLocaleDateString('vi-VN')}
                    {r.verified_by ? `, ${r.verified_by}` : ''}
                  </p>
                )}
                <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                  {r.is_verified ? (
                    <Button type="button" size="sm" variant="outline" className="h-9 gap-1.5" disabled={busy === r.id} onClick={() => void setVerified(r, false)}>
                      <Undo2 className="h-4 w-4" /> Bỏ duyệt
                    </Button>
                  ) : (
                    <Button type="button" size="sm" className="h-9 gap-1.5" disabled={!ready || busy === r.id} onClick={() => void setVerified(r, true)}>
                      <Check className="h-4 w-4" /> Duyệt
                    </Button>
                  )}
                  <Button asChild size="sm" variant="outline" className="h-9 gap-1.5">
                    <Link to={`${productPath}/${r.product_id}`}>
                      <Pencil className="h-4 w-4" /> {ready ? 'Sửa liều' : 'Ghi liều'}
                    </Link>
                  </Button>
                  {source ? (
                    <Button asChild size="sm" variant="ghost" className="h-9 gap-1.5">
                      <a href={source} target="_blank" rel="noopener noreferrer">
                        Xem nguồn <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </Button>
                  ) : (
                    <span className="text-xs text-muted-foreground">Chưa có nguồn</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

export default DoseApprovalTab;
