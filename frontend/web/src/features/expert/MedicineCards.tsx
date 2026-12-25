import { Link } from 'react-router-dom';
import { ChevronRight, Pill } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';

/** Thẻ các thuốc chuyên gia gắn trong lời dặn; bấm để xem và mua ở cửa hàng. */
export function MedicineLinks({ medicines }: { medicines: { id: number; label: string }[] }) {
  const { user } = useAuth();
  if (medicines.length === 0) return null;
  // Chuyên gia không vào cửa hàng: mở trang liều của thuốc đó
  const base = user?.role === 'EXPERT' ? '/admin/doses/products' : '/store';
  return (
    <div className="space-y-1.5" data-testid="expert-medicines">
      <p className="text-xs font-semibold text-muted-foreground">Thuốc chuyên gia gợi ý</p>
      {medicines.map((m) => (
        <Link
          key={m.id}
          to={`${base}/${m.id}`}
          className="flex min-h-11 items-center gap-2 rounded-lg border border-primary/30 bg-card px-3 py-2 text-sm font-medium text-foreground hover:bg-primary/5"
        >
          <Pill className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{m.label}</span>
          <span className="shrink-0 text-xs font-semibold text-primary">Xem thuốc</span>
          <ChevronRight className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        </Link>
      ))}
      <p className="text-xs text-muted-foreground">Đọc kỹ liều và số ngày cách ly trên nhãn trước khi phun.</p>
    </div>
  );
}
