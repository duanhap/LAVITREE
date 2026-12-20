import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { BookText, ChevronRight, Database, Image as ImageIcon, Leaf, RefreshCw, Search } from 'lucide-react';
import type { KnowledgeImageItem } from '@/features/admin/types';
import { toast } from 'sonner';
import { AdminHandbookEditorModal } from '@/features/handbook/components/AdminHandbookEditorModal';

export interface AdminDiseaseItem {
  id: number;
  classCode: string;
  plantName: string;
  commonNameVi: string;
  pathogenType: string;
  pathogenName: string | null;
  approvedKnowledgeCount: number;
  severityLevel: number;
  handbookStatus?: string;
  handbookReviewReason?: string | null;
  handbookUpdatedAt?: string | null;
}

const PATHOGEN_TYPES = ['Nấm', 'Vi khuẩn', 'Virus', 'Nhện hại', 'Khỏe mạnh'];

const isHealthyClass = (d: AdminDiseaseItem) => d.classCode.endsWith('___healthy');

const HANDBOOK: Record<string, { label: string; className: string }> = {
  PUBLISHED: { label: 'Đã đăng bài', className: 'bg-status-ok-bg text-status-ok' },
  NEEDS_REVIEW: { label: 'Cần rà soát bài', className: 'bg-status-confusion-bg text-status-confusion' },
  DRAFT: { label: 'Bài còn nháp', className: 'bg-muted text-foreground' },
  NONE: { label: 'Chưa có bài', className: 'bg-muted text-muted-foreground' },
};
const handbookOf = (d: AdminDiseaseItem) => HANDBOOK[d.handbookStatus || 'NONE'] ?? HANDBOOK.NONE;

type StatusFilter = 'ALL' | 'PUBLISHED' | 'NEEDS_REVIEW' | 'DRAFT' | 'NONE' | 'NO_PHOTO' | 'NO_SCIENTIFIC';

interface PhotoInfo {
  total: number;
  pending: number;
  urls: string[];
}

const NO_PHOTO: PhotoInfo = { total: 0, pending: 0, urls: [] };

/** Một việc làm được với bệnh đang mở: tên việc, tình trạng hiện tại, bấm để làm. */
const TaskRow: React.FC<{ icon: React.ElementType; title: string; detail: string; onClick: () => void; children?: React.ReactNode }> = ({
  icon: Icon,
  title,
  detail,
  onClick,
  children,
}) => (
  <button
    type="button"
    onClick={onClick}
    className="flex w-full min-w-0 items-center gap-3 rounded-xl border border-border bg-card p-3 text-left transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
  >
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
      <Icon className="h-5 w-5" aria-hidden="true" />
    </span>
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-semibold text-foreground">{title}</span>
      <span className="block text-xs text-muted-foreground">{detail}</span>
      {children}
    </span>
    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
  </button>
);

export const AdminDiseasesPage: React.FC<{ embedded?: boolean }> = ({ embedded = false }) => {
  const navigate = useNavigate();
  const [diseases, setDiseases] = useState<AdminDiseaseItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [selectedPlant, setSelectedPlant] = useState<string>('ALL');
  const [status, setStatus] = useState<StatusFilter>('ALL');
  const [photos, setPhotos] = useState<Map<string, PhotoInfo> | null>(null);

  // Handbook Editor modal state (TASK-27)
  const [selectedHandbookDisease, setSelectedHandbookDisease] = useState<AdminDiseaseItem | null>(null);

  // Edit dialog state
  const [editingDisease, setEditingDisease] = useState<AdminDiseaseItem | null>(null);
  const [editCommonNameVi, setEditCommonNameVi] = useState<string>('');
  const [editPathogenType, setEditPathogenType] = useState<string>('Nấm');
  const [editPathogenName, setEditPathogenName] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);

  const fetchDiseases = async () => {
    setLoading(true);
    try {
      const res = await apiClient.get<AdminDiseaseItem[]>('/diseases');
      setDiseases(res.data);
    } catch (err: unknown) {
      toast.error('Không thể tải danh mục bệnh: ' + getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  // Ảnh chỉ để nhận ra bệnh và đếm: không tải được thì thẻ vẫn dùng bình thường
  const fetchPhotos = async () => {
    try {
      const res = await apiClient.get<KnowledgeImageItem[]>('/knowledge/images');
      const map = new Map<string, PhotoInfo>();
      for (const img of res.data ?? []) {
        if (!img.model_class) continue;
        const info = map.get(img.model_class) ?? { total: 0, pending: 0, urls: [] };
        info.total += 1;
        if (!img.is_manual_approved) info.pending += 1;
        else if (img.image_url) info.urls.push(img.image_url);
        map.set(img.model_class, info);
      }
      setPhotos(map);
    } catch {
      setPhotos(null);
    }
  };

  const refresh = () => {
    void fetchDiseases();
    void fetchPhotos();
  };

  useEffect(() => {
    refresh();
  }, []);

  const photoOf = (d: AdminDiseaseItem) => photos?.get(d.classCode) ?? NO_PHOTO;

  const uniquePlants = useMemo(() => {
    const set = new Set<string>();
    diseases.forEach((d) => {
      if (d.plantName) set.add(d.plantName);
    });
    return Array.from(set).sort();
  }, [diseases]);

  const filteredDiseases = useMemo(() => {
    return diseases.filter((d) => {
      const q = searchTerm.trim().toLowerCase();
      const matchSearch =
        !q ||
        d.commonNameVi.toLowerCase().includes(q) ||
        d.classCode.toLowerCase().includes(q) ||
        d.plantName.toLowerCase().includes(q) ||
        (d.pathogenName && d.pathogenName.toLowerCase().includes(q));

      const matchPlant = selectedPlant === 'ALL' || d.plantName === selectedPlant;
      const matchStatus =
        status === 'ALL'
          ? true
          : status === 'NO_SCIENTIFIC'
            ? !isHealthyClass(d) && !d.pathogenName?.trim()
            : status === 'NO_PHOTO'
              ? !isHealthyClass(d) && photos !== null && !photos.get(d.classCode)?.total
              : (d.handbookStatus || 'NONE') === status;
      return matchSearch && matchPlant && matchStatus;
    });
  }, [diseases, searchTerm, selectedPlant, status, photos]);

  // Gom theo cây; cây khỏe mạnh xếp cuối nhóm vì hiếm khi cần sửa
  const groups = useMemo(() => {
    const byPlant = new Map<string, AdminDiseaseItem[]>();
    for (const d of filteredDiseases) byPlant.set(d.plantName, [...(byPlant.get(d.plantName) ?? []), d]);
    return [...byPlant.entries()]
      .sort(([a], [z]) => a.localeCompare(z, 'vi'))
      .map(([plant, items]) => ({
        plant,
        items: items.sort(
          (a, z) => Number(isHealthyClass(a)) - Number(isHealthyClass(z)) || a.commonNameVi.localeCompare(z.commonNameVi, 'vi')
        ),
      }));
  }, [filteredDiseases]);

  const handleOpenEdit = (disease: AdminDiseaseItem) => {
    setEditingDisease(disease);
    setEditCommonNameVi(disease.commonNameVi || '');
    setEditPathogenType(disease.pathogenType || 'Nấm');
    setEditPathogenName(disease.pathogenName || '');
  };

  const handleSave = async () => {
    if (!editingDisease) return;

    const cleanCommonName = editCommonNameVi.trim();
    if (!cleanCommonName) {
      toast.error('Vui lòng nhập tên bệnh');
      return;
    }
    if (cleanCommonName.length > 200) {
      toast.error('Tên bệnh tối đa 200 ký tự');
      return;
    }
    if (cleanCommonName.includes('<') || cleanCommonName.includes('>')) {
      toast.error('Tên bệnh không được chứa ký tự < hoặc >');
      return;
    }

    if (!editPathogenType) {
      toast.error('Vui lòng chọn loại tác nhân');
      return;
    }

    const cleanName = editPathogenName.trim();
    if (cleanName.length > 200) {
      toast.error('Tên khoa học tối đa 200 ký tự');
      return;
    }
    if (cleanName.includes('<') || cleanName.includes('>')) {
      toast.error('Tên khoa học không được chứa ký tự < hoặc >');
      return;
    }

    setSaving(true);
    try {
      await apiClient.patch(`/diseases/${editingDisease.id}`, {
        common_name_vi: cleanCommonName,
        pathogen_type: editPathogenType,
        pathogen_name: cleanName || null,
      });

      setDiseases((prev) =>
        prev.map((d) =>
          d.id === editingDisease.id
            ? {
                ...d,
                commonNameVi: cleanCommonName,
                pathogenType: editPathogenType,
                pathogenName: cleanName || null,
              }
            : d
        )
      );

      toast.success(`Đã cập nhật thông tin cho "${cleanCommonName}"`);
      setEditingDisease(null);
    } catch (err: unknown) {
      toast.error('Lỗi cập nhật thông tin bệnh: ' + getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const dirty =
    !!editingDisease &&
    (editCommonNameVi.trim() !== (editingDisease.commonNameVi || '') ||
      editPathogenType !== (editingDisease.pathogenType || 'Nấm') ||
      editPathogenName.trim() !== (editingDisease.pathogenName || ''));

  /** Rời thẻ khi đang sửa dở thì hỏi trước, tránh mất chữ. */
  const leave = (next: () => void) => {
    if (dirty && !window.confirm('Bỏ phần đang sửa dở?')) return;
    setEditingDisease(null);
    next();
  };

  const selectClass =
    'h-10 min-w-0 rounded-md border border-input bg-background px-3 text-sm shadow-xs focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring';
  const openPhotos = editingDisease ? photoOf(editingDisease) : NO_PHOTO;

  return (
    <div className="min-w-0 space-y-5">
      {!embedded && <h1 className="text-2xl font-bold tracking-tight text-foreground">Danh mục bệnh</h1>}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-56">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Tìm bệnh"
            placeholder="Tìm tên bệnh, cây hoặc tên khoa học"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="h-10 pl-9 text-sm"
          />
        </div>
        <select
          aria-label="Lọc theo cây trồng"
          value={selectedPlant}
          onChange={(e) => setSelectedPlant(e.target.value)}
          className={cn(selectClass, 'flex-1 basis-36 sm:flex-none')}
        >
          <option value="ALL">Tất cả cây trồng</option>
          {uniquePlants.map((plant) => (
            <option key={plant} value={plant}>
              {plant}
            </option>
          ))}
        </select>
        <select
          aria-label="Lọc theo việc cần làm"
          value={status}
          onChange={(e) => setStatus(e.target.value as StatusFilter)}
          className={cn(selectClass, 'flex-1 basis-36 sm:flex-none')}
        >
          <option value="ALL">Mọi tình trạng</option>
          <option value="NEEDS_REVIEW">Cần rà soát bài</option>
          <option value="NONE">Chưa có bài</option>
          <option value="DRAFT">Bài còn nháp</option>
          <option value="PUBLISHED">Đã đăng bài</option>
          <option value="NO_PHOTO">Chưa có ảnh</option>
          <option value="NO_SCIENTIFIC">Chưa có tên khoa học</option>
        </select>
        <Button type="button" variant="outline" size="icon" className="h-10 w-10 shrink-0" onClick={refresh} disabled={loading} aria-label="Tải lại" title="Tải lại">
          <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
        </Button>
      </div>

      {loading && diseases.length === 0 ? (
        <div role="status" aria-label="Đang tải" className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-48 animate-pulse rounded-2xl border border-border bg-card" />
          ))}
        </div>
      ) : groups.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border bg-card p-10 text-center text-sm text-muted-foreground">
          Không có bệnh nào khớp bộ lọc.
        </p>
      ) : (
        groups.map(({ plant, items }) => (
          <section key={plant} aria-label={plant} className="space-y-2.5">
            <h2 className="text-sm font-bold text-foreground">
              {plant} <span className="font-normal text-muted-foreground">({items.length})</span>
            </h2>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-3">
              {items.map((d) => {
                const photo = photoOf(d);
                const handbook = handbookOf(d);
                return (
                  <li key={d.id} className="min-w-0">
                    <button
                      type="button"
                      onClick={() => handleOpenEdit(d)}
                      className="flex h-full w-full min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card text-left transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {photo.urls[0] ? (
                        <img src={photo.urls[0]} alt="" loading="lazy" className="h-28 w-full object-cover" />
                      ) : (
                        <span className="flex h-28 w-full items-center justify-center bg-secondary/60 text-primary/60">
                          <Leaf className="h-8 w-8" aria-hidden="true" />
                        </span>
                      )}
                      <span className="flex min-w-0 flex-1 flex-col gap-1 p-3">
                        <span className="text-sm font-bold leading-snug text-foreground">{d.commonNameVi}</span>
                        <span className="truncate text-xs text-muted-foreground">
                          {isHealthyClass(d) ? 'Cây khỏe' : d.pathogenType || 'Chưa phân loại'}
                          {d.pathogenName && (
                            <>
                              {' · '}
                              <em>{d.pathogenName}</em>
                            </>
                          )}
                        </span>
                        {!isHealthyClass(d) && (
                          <span className="mt-auto flex flex-wrap items-center gap-1.5 pt-1.5 text-xs">
                            <span className={cn('rounded-full px-2 py-0.5 font-semibold', handbook.className)}>{handbook.label}</span>
                            {photos && <span className="text-muted-foreground">{photo.total ? `${photo.total} ảnh` : 'chưa có ảnh'}</span>}
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}

      {/* Bấm một thẻ: mọi việc với bệnh đó ở một chỗ */}
      <Dialog open={!!editingDisease} onOpenChange={(open) => !open && !saving && leave(() => undefined)}>
        <DialogContent className="max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-4xl overflow-y-auto rounded-2xl p-5 sm:p-6">
          {editingDisease && (
            <>
              <DialogHeader className="pr-8 text-left">
                <DialogTitle className="text-xl font-bold">{editingDisease.commonNameVi}</DialogTitle>
                <DialogDescription className="break-all text-xs">
                  {editingDisease.plantName} · mã {editingDisease.classCode}
                </DialogDescription>
              </DialogHeader>

              <div className="grid min-w-0 gap-5 md:grid-cols-2">
                <form
                  className="min-w-0 space-y-3.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSave();
                  }}
                >
                  <h3 className="text-sm font-bold text-foreground">Thông tin bệnh</h3>
                  <div className="space-y-1">
                    <label htmlFor="disease-name" className="text-sm font-medium">Tên bệnh</label>
                    <Input id="disease-name" value={editCommonNameVi} maxLength={200} onChange={(e) => setEditCommonNameVi(e.target.value)} className="h-10 text-sm" />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="disease-type" className="text-sm font-medium">Loại tác nhân</label>
                    <select id="disease-type" value={editPathogenType} onChange={(e) => setEditPathogenType(e.target.value)} className={cn(selectClass, 'w-full')}>
                      {PATHOGEN_TYPES.map((type) => (
                        <option key={type} value={type}>
                          {type}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="disease-scientific" className="text-sm font-medium">Tên khoa học của tác nhân</label>
                    <Input
                      id="disease-scientific"
                      placeholder="Ví dụ: Phytophthora infestans"
                      value={editPathogenName}
                      maxLength={200}
                      onChange={(e) => setEditPathogenName(e.target.value)}
                      className="h-10 text-sm italic"
                    />
                  </div>
                  <Button type="submit" disabled={saving || !dirty} className="h-10 gap-1.5">
                    {saving && <RefreshCw className="h-4 w-4 animate-spin" />}
                    Lưu thay đổi
                  </Button>
                </form>

                <div className="min-w-0 space-y-2.5">
                  <h3 className="text-sm font-bold text-foreground">Nội dung của bệnh</h3>
                  <TaskRow
                    icon={BookText}
                    title="Bài sổ tay"
                    detail={
                      (editingDisease.handbookStatus === 'NEEDS_REVIEW' && editingDisease.handbookReviewReason) ||
                      handbookOf(editingDisease).label
                    }
                    onClick={() => leave(() => setSelectedHandbookDisease(editingDisease))}
                  />
                  <TaskRow
                    icon={ImageIcon}
                    title="Ảnh triệu chứng"
                    detail={
                      photos === null
                        ? 'Xem và thêm ảnh'
                        : openPhotos.total === 0
                          ? 'Chưa có ảnh, bấm để thêm'
                          : `${openPhotos.total} ảnh${openPhotos.pending ? `, ${openPhotos.pending} ảnh chờ duyệt` : ''}`
                    }
                    onClick={() =>
                      leave(() =>
                        navigate(
                          `/admin/handbook?tab=images&plant=${encodeURIComponent(editingDisease.plantName)}&filterClass=${encodeURIComponent(editingDisease.classCode)}`
                        )
                      )
                    }
                  >
                    {openPhotos.urls.length > 0 && (
                      <span className="mt-2 flex gap-1.5">
                        {openPhotos.urls.slice(0, 4).map((url) => (
                          <img key={url} src={url} alt="" className="h-12 w-12 rounded-md object-cover" />
                        ))}
                      </span>
                    )}
                  </TaskRow>
                  <TaskRow
                    icon={Database}
                    title="Nguồn tri thức"
                    detail={editingDisease.approvedKnowledgeCount > 0 ? `${editingDisease.approvedKnowledgeCount} đoạn đã duyệt` : 'Chưa có đoạn nào được duyệt'}
                    onClick={() => leave(() => navigate(`/admin/knowledge?classCode=${encodeURIComponent(editingDisease.classCode)}`))}
                  />
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal Biên tập Cẩm nang Bệnh học (TASK-27) */}
      {selectedHandbookDisease && (
        <AdminHandbookEditorModal
          isOpen={!!selectedHandbookDisease}
          onClose={() => setSelectedHandbookDisease(null)}
          classCode={selectedHandbookDisease.classCode}
          diseaseName={selectedHandbookDisease.commonNameVi}
          plantName={selectedHandbookDisease.plantName}
          onSaved={refresh}
        />
      )}
    </div>
  );
};

export default AdminDiseasesPage;
