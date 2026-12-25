import { useEffect, useState } from 'react';
import { Check, Loader2, Pill } from 'lucide-react';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { matchesSearch } from '@/lib/searchText';
import { splitMedicines, toggleMedicine, type MedicineRef } from './medicineLinks';

interface Item extends MedicineRef {
  active_ingredient?: string | null;
  availability?: string | null;
}

/** Nút "Gắn thuốc" cho chuyên gia: chọn thuốc đang bán, thêm một dòng có link vào cuối lời dặn. */
export function MedicinePicker({ value, onChange, maxLength, compact = false }: {
  value: string;
  onChange: (next: string) => void;
  maxLength?: number;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open || items) return;
    let stale = false;
    setError(null);
    // allowedOnly: máy chủ đã bỏ thuốc cấm, thuốc không được phép
    apiClient
      .get<{ items?: Item[] }>('/medicines/search', { params: { allowedOnly: true } })
      .then((res) => !stale && setItems((res.data.items ?? []).filter((m) => m.availability !== 'NOT_SOLD')))
      .catch((err) => !stale && setError(getErrorMessage(err)));
    return () => {
      stale = true;
    };
  }, [open, items]);

  const chosen = new Set(splitMedicines(value).medicines.map((m) => m.id));
  const shown = (items ?? []).filter((m) => matchesSearch(query, [m.name, m.active_ingredient]));
  const pick = (m: Item) => {
    const next = toggleMedicine(value, m, window.location.origin);
    if (maxLength && next.length > maxLength) setError('Lời nhắn đã quá dài, không gắn thêm được.');
    else {
      setError(null);
      onChange(next);
    }
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size={compact ? 'icon' : 'sm'}
        className={compact ? 'h-11 w-11 shrink-0' : 'h-9 gap-1.5'}
        aria-label="Gắn thuốc"
        title="Gắn thuốc đang bán vào lời dặn"
        onClick={() => setOpen(true)}
      >
        <Pill className={compact ? 'h-5 w-5' : 'h-4 w-4'} />
        {!compact && `Gắn thuốc${chosen.size ? ` (${chosen.size})` : ''}`}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85dvh] w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-2xl sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-left">Gắn thuốc vào lời dặn</DialogTitle>
            <DialogDescription className="text-left text-sm">
              Nông dân bấm vào để xem và mua. Nhớ dặn liều cho đúng cây, đúng bệnh; hệ thống không tự kiểm tra liều của thuốc gắn tay.
            </DialogDescription>
          </DialogHeader>
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Tìm tên thuốc hoặc hoạt chất" aria-label="Tìm thuốc" />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto">
            {!items && !error && <li className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-primary" /></li>}
            {items && shown.length === 0 && <li className="py-6 text-center text-sm text-muted-foreground">Không có thuốc nào khớp.</li>}
            {shown.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  aria-pressed={chosen.has(m.id)}
                  onClick={() => pick(m)}
                  className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-border px-3 py-2 text-left hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary/5"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium [overflow-wrap:anywhere]">{m.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {[m.active_ingredient, m.phi_days == null ? 'Chưa rõ số ngày cách ly' : `Cách ly ${m.phi_days} ngày`, m.availability === 'OUT_OF_STOCK' ? 'Hết hàng' : null].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  {chosen.has(m.id) && <Check className="h-4 w-4 shrink-0 text-primary" aria-label="Đã gắn" />}
                </button>
              </li>
            ))}
          </ul>
          <Button type="button" onClick={() => setOpen(false)}>Xong</Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
