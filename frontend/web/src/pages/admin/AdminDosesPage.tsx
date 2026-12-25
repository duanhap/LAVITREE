import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/context/AuthContext';
import { getDoseCoverage } from '@/features/products/api';
import { doseStateLabel } from '@/features/products/cropDoseView';
import type { ProductDoseCoverage } from '@/features/products/types';
import { getErrorMessage } from '@/lib/api-client';
import { matchesSearch } from '@/lib/searchText';

const TONE = {
  ok: 'border-status-ok/30 text-status-ok',
  review: 'border-amber-500/40 bg-amber-500/10 text-status-confusion',
  missing: 'border-amber-500/40 bg-amber-500/10 text-status-confusion',
} as const;

/** Chuyên gia ghi liều cho mọi thuốc trong kho; thuốc còn thiếu liều nằm trên. Không hiện giá và tồn kho. */
export const AdminDosesPage: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const [items, setItems] = useState<ProductDoseCoverage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [onlyWork, setOnlyWork] = useState<boolean | null>(null);
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setError(null);
    try {
      setItems(await getDoseCoverage());
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }, []);
  useEffect(() => {
    if (!isAdmin) void load();
  }, [load, isAdmin]);

  const work = items?.filter((p) => p.needs_work).length ?? 0;
  // Hết việc thì mở sẵn danh sách tất cả
  const showWork = onlyWork ?? work > 0;
  const shown = useMemo(
    () =>
      (items ?? []).filter(
        (p) => (!showWork || p.needs_work) && matchesSearch(search, [p.name, p.active_ingredient, ...p.plants.map((x) => x.plant_name)])
      ),
    [items, showWork, search]
  );

  // Quản trị viên xem liều ngay trong trang sản phẩm của Kho thuốc
  if (isAdmin) return <Navigate to="/admin/inventory" replace />;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Quản lý liều sản phẩm</h1>
        <p className="mt-1 text-sm text-muted-foreground">Chọn thuốc để ghi liều chung và liều riêng cho từng bệnh.</p>
      </div>

      {error ? (
        <div className="space-y-3 rounded-2xl border border-border bg-card p-8 text-center text-sm">
          <p role="alert">{error}</p>
          <Button type="button" size="sm" variant="outline" onClick={() => void load()}>
            Thử lại
          </Button>
        </div>
      ) : !items ? (
        <div role="status" aria-label="Đang tải" className="h-40 animate-pulse rounded-2xl border border-border bg-card" />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" className="h-10" aria-pressed={showWork} variant={showWork ? 'default' : 'outline'} onClick={() => setOnlyWork(true)}>
              Cần ghi liều ({work})
            </Button>
            <Button type="button" size="sm" className="h-10" aria-pressed={!showWork} variant={showWork ? 'outline' : 'default'} onClick={() => setOnlyWork(false)}>
              Tất cả ({items.length})
            </Button>
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Tìm thuốc"
              placeholder="Tìm tên thuốc, hoạt chất hoặc cây"
              className="h-10 min-w-0 flex-1 basis-52 text-sm sm:max-w-sm"
            />
          </div>

          {shown.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border bg-card p-10 text-center text-sm text-muted-foreground">
              {search ? 'Không có thuốc nào khớp.' : showWork ? 'Mọi thuốc đã đủ liều.' : 'Kho chưa có thuốc nào.'}
            </p>
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
              {shown.map((p) => (
                <li key={p.id}>
                  <Link to={`/admin/doses/products/${p.id}`} className="flex items-center gap-3 p-4 transition-colors hover:bg-muted/40">
                    <div className="min-w-0 flex-1 space-y-2">
                      <div>
                        <p className="break-words text-sm font-bold text-foreground">{p.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {[p.medicine_type, p.active_ingredient, p.is_allowed ? null : 'Dừng lưu hành'].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {p.plants.length === 0 && <span className="text-xs text-muted-foreground">Chưa gắn bệnh nào</span>}
                        {p.plants.map((x) => (
                          <span key={x.plant_name} className={`rounded-md border px-2 py-0.5 text-xs font-medium ${TONE[x.state]}`}>
                            {x.plant_name}: {doseStateLabel(x.state)}
                          </span>
                        ))}
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
};

export default AdminDosesPage;
