import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { BookOpen, Image as ImageIcon, Microscope } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LaviSyncNotice } from '@/features/handbook/components/LaviSyncNotice';
import { AdminDiseasesPage } from './AdminDiseasesPage';
import { AdminImagesPage } from './AdminImagesPage';

type HubTab = 'diseases' | 'images';

const TABS: Array<{ key: HubTab; label: string; icon: React.ElementType }> = [
  { key: 'diseases', label: 'Bệnh & bài sổ tay', icon: Microscope },
  { key: 'images', label: 'Ảnh triệu chứng', icon: ImageIcon },
];

/**
 * "Sổ tay bệnh": mọi thứ về một bệnh ở một chỗ. Tab 1 sửa thông tin bệnh và bài sổ tay,
 * tab 2 là kho ảnh triệu chứng (mở sẵn bộ lọc đúng bệnh khi bấm "Ảnh" ở tab 1).
 * Đường cũ /admin/diseases và /admin/images chuyển về đây.
 */
export const AdminHandbookHubPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: HubTab = searchParams.get('tab') === 'images' ? 'images' : 'diseases';

  const select = (next: HubTab) => {
    // Đổi tab thì bỏ các tham số lọc của tab kia
    setSearchParams(next === 'diseases' ? {} : { tab: next });
  };

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-xs font-medium text-primary">
          <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Tri thức</span>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Sổ tay bệnh</h1>
        <p className="text-xs text-muted-foreground sm:text-sm">
          Sửa tên bệnh, viết bài sổ tay và quản lý ảnh triệu chứng cho từng bệnh. Bài đã đăng thì Lavi học theo. Bài "Cần rà soát" thì Lavi tạm chưa dùng, tới khi có người xem lại.
        </p>
      </div>

      <div role="tablist" aria-label="Phần của sổ tay bệnh" className="flex flex-wrap gap-2 border-b border-border pb-3">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => select(t.key)}
              className={cn(
                'inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                active ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground hover:text-foreground'
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'diseases' && <LaviSyncNotice />}

      <div role="tabpanel">{tab === 'images' ? <AdminImagesPage embedded /> : <AdminDiseasesPage embedded />}</div>
    </div>
  );
};

export default AdminHandbookHubPage;
