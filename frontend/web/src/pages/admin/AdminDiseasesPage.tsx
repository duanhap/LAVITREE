import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Database, Image as ImageIcon } from 'lucide-react';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Search,
  Filter,
  Edit3,
  RefreshCw,
  Microscope,
  BookOpen,
  BookText,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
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

export const AdminDiseasesPage: React.FC<{ embedded?: boolean }> = ({ embedded = false }) => {
  const navigate = useNavigate();
  const [diseases, setDiseases] = useState<AdminDiseaseItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [selectedPlant, setSelectedPlant] = useState<string>('ALL');
  const [selectedHandbookStatus, setSelectedHandbookStatus] = useState<string>('ALL');
  const [onlyMissingPathogenName, setOnlyMissingPathogenName] = useState<boolean>(false);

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

  useEffect(() => {
    fetchDiseases();
  }, []);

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
      const isHealthy = d.classCode.endsWith('___healthy');
      const matchMissing = onlyMissingPathogenName
        ? !isHealthy && (!d.pathogenName || d.pathogenName.trim() === '')
        : true;

      const currentHbStatus = d.handbookStatus || 'NONE';
      const matchHb =
        selectedHandbookStatus === 'ALL' || currentHbStatus === selectedHandbookStatus;

      return matchSearch && matchPlant && matchMissing && matchHb;
    });
  }, [diseases, searchTerm, selectedPlant, selectedHandbookStatus, onlyMissingPathogenName]);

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

  return (
    <div className="container mx-auto px-4 py-6 md:py-8 max-w-6xl space-y-6">
      {/* Tiêu đề & Thống kê nhanh */}
      <div className={embedded ? 'flex justify-end' : 'flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border pb-4'}>
        {!embedded && (<div>
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-secondary text-primary text-xs font-semibold mb-1">
            <Microscope className="w-3.5 h-3.5" />
            <span>Quản trị Phân loại Dịch hại</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Danh mục Bệnh hại & Tác nhân
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
            Cập nhật tên bệnh, phân loại tác nhân và tên khoa học cho danh mục bệnh học.
          </p>
        </div>)}
        <Button
          variant="outline"
          size="sm"
          onClick={fetchDiseases}
          disabled={loading}
          className="self-start sm:self-auto h-9 text-xs gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Làm mới</span>
        </Button>
      </div>

      {/* Bộ lọc và Tìm kiếm */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 p-4 rounded-xl border border-border bg-card">
        <div className="sm:col-span-4 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Tìm theo tên bệnh, mã lớp, tên khoa học..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-9 h-9 text-xs"
          />
        </div>

        <div className="sm:col-span-3 flex items-center gap-2">
          <Filter className="w-4 h-4 text-muted-foreground shrink-0" />
          <select
            value={selectedPlant}
            onChange={(e) => setSelectedPlant(e.target.value)}
            className="w-full h-9 rounded-md border border-input bg-background px-3 py-1 text-xs shadow-xs focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring"
          >
            <option value="ALL">Tất cả cây trồng ({diseases.length} bệnh)</option>
            {uniquePlants.map((plant) => (
              <option key={plant} value={plant}>
                {plant}
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-3 flex items-center gap-2">
          <BookText className="w-4 h-4 text-muted-foreground shrink-0" />
          <select
            value={selectedHandbookStatus}
            onChange={(e) => setSelectedHandbookStatus(e.target.value)}
            className="w-full h-9 rounded-md border border-input bg-background px-3 py-1 text-xs shadow-xs focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring"
          >
            <option value="ALL">Tất cả trạng thái cẩm nang</option>
            <option value="PUBLISHED">Đã xuất bản (Published)</option>
            <option value="NEEDS_REVIEW">⚠️ Cần rà soát lại (Needs Review)</option>
            <option value="DRAFT">Bản nháp (Draft)</option>
            <option value="NONE">Chưa có bài viết (None)</option>
          </select>
        </div>

        <div className="sm:col-span-2 flex items-center">
          <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={onlyMissingPathogenName}
              onChange={(e) => setOnlyMissingPathogenName(e.target.checked)}
              className="rounded border-input text-primary focus:ring-primary w-4 h-4"
            />
            <span className="truncate" title="Chưa có tên khoa học">Chưa có tên khoa học</span>
          </label>
        </div>
      </div>

      {/* Bảng Danh sách */}
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="bg-muted/60 text-muted-foreground font-semibold border-b border-border">
              <tr>
                <th className="py-3 px-4">Cây trồng</th>
                <th className="py-3 px-4">Tên bệnh & Mã lớp</th>
                <th className="py-3 px-4">Loại tác nhân</th>
                <th className="py-3 px-4">Tên khoa học</th>
                <th className="py-3 px-4 text-center">Tri thức đã duyệt</th>
                <th className="py-3 px-4 text-center">Cẩm nang biên tập</th>
                <th className="py-3 px-4 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-muted-foreground">
                    <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-primary" />
                    <span>Đang nạp danh mục bệnh...</span>
                  </td>
                </tr>
              ) : filteredDiseases.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-muted-foreground">
                    Không tìm thấy bệnh hại phù hợp với bộ lọc.
                  </td>
                </tr>
              ) : (
                filteredDiseases.map((d) => {
                  const isHealthy = d.classCode.endsWith('___healthy');
                  return (
                    <tr key={d.id} className="hover:bg-muted/30 transition-colors">
                      <td className="py-3 px-4 font-semibold text-primary">
                        {d.plantName}
                      </td>
                      <td className="py-3 px-4 space-y-0.5">
                        <div className="font-semibold text-foreground text-sm">
                          {d.commonNameVi}
                        </div>
                        <div className="font-mono text-[11px] text-muted-foreground">
                          {d.classCode}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <Badge
                          variant="secondary"
                          className={`text-[11px] font-medium border ${
                            isHealthy
                              ? 'bg-status-ok-bg text-status-ok border-status-ok/30'
                              : d.pathogenType?.includes('Nấm')
                              ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20'
                              : d.pathogenType?.includes('Vi khuẩn')
                              ? 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20'
                              : d.pathogenType?.includes('Virus')
                              ? 'bg-purple-500/10 text-purple-700 dark:text-purple-400 border-purple-500/20'
                              : 'bg-secondary text-foreground'
                          }`}
                        >
                          {d.pathogenType || 'Chưa phân loại'}
                        </Badge>
                      </td>
                      <td className="py-3 px-4">
                        {d.pathogenName ? (
                          <span className="italic font-medium text-foreground">
                            {d.pathogenName}
                          </span>
                        ) : isHealthy ? (
                          <span className="text-muted-foreground/60">—</span>
                        ) : (
                          <span className="text-status-ood font-medium text-[11px]">
                            Chưa có tên khoa học
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center">
                        {d.approvedKnowledgeCount > 0 ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-primary bg-secondary px-2 py-0.5 rounded-full text-[11px]">
                            <BookOpen className="w-3 h-3" />
                            {d.approvedKnowledgeCount} đoạn
                          </span>
                        ) : (
                          <span className="text-muted-foreground/60 text-[11px]">0 đoạn</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center">
                        {d.handbookStatus === 'PUBLISHED' ? (
                          <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 gap-1 text-[11px] font-medium">
                            <CheckCircle2 className="w-3 h-3" /> Đã xuất bản
                          </Badge>
                        ) : d.handbookStatus === 'NEEDS_REVIEW' ? (
                          <Badge
                            className="bg-orange-500/20 text-orange-700 dark:text-orange-400 border-orange-500/40 gap-1 text-[11px] font-medium cursor-help animate-pulse"
                            title={d.handbookReviewReason || 'Cần rà soát lại căn cứ khoa học do nguồn thay đổi'}
                          >
                            <AlertTriangle className="w-3 h-3 text-orange-600 dark:text-orange-400" /> Cần rà soát
                          </Badge>
                        ) : d.handbookStatus === 'DRAFT' ? (
                          <Badge variant="outline" className="bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30 text-[11px]">
                            Bản nháp
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-muted-foreground/60 border-dashed text-[11px]">
                            Chưa có bài
                          </Badge>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setSelectedHandbookDisease(d)}
                            className="h-8 text-xs gap-1 border-primary/30 text-primary hover:bg-primary/10"
                            title="Biên tập cẩm nang bệnh học (Markdown / FAQ)"
                          >
                            <BookText className="w-3.5 h-3.5" />
                            <span>Cẩm nang</span>
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => navigate(`/admin/handbook?tab=images&plant=${encodeURIComponent(d.plantName)}&filterClass=${encodeURIComponent(d.classCode)}`)}
                            className="h-8 px-2 text-xs gap-1 border-border hover:border-primary/50"
                            title="Xem và thêm ảnh triệu chứng của bệnh này"
                            aria-label={`Ảnh triệu chứng: ${d.commonNameVi}`}
                          >
                            <ImageIcon className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => navigate(`/admin/knowledge?classCode=${encodeURIComponent(d.classCode)}`)}
                            className="h-8 px-2 text-xs gap-1 border-border hover:border-primary/50"
                            title="Các đoạn tri thức làm căn cứ cho bệnh này"
                            aria-label={`Nguồn tri thức (${d.approvedKnowledgeCount} đoạn): ${d.commonNameVi}`}
                          >
                            <Database className="w-3.5 h-3.5" />
                            <span className="tabular-nums">{d.approvedKnowledgeCount}</span>
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleOpenEdit(d)}
                            className="h-8 px-2 text-xs gap-1 border-border hover:border-primary/50"
                            title="Sửa tên bệnh, tác nhân"
                            aria-label={`Sửa thông tin bệnh: ${d.commonNameVi}`}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span className="hidden 2xl:inline">Sửa</span>
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Dialog Chỉnh sửa Thông tin Bệnh */}
      <Dialog open={!!editingDisease} onOpenChange={(open) => !open && setEditingDisease(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto p-5 sm:p-6 rounded-2xl">
          <DialogHeader className="border-b border-border pb-3">
            <div className="flex items-center gap-2 text-xs text-primary font-bold uppercase tracking-wider">
              <span>{editingDisease?.plantName}</span>
              <span>•</span>
              <span className="font-mono normal-case text-muted-foreground">
                {editingDisease?.classCode}
              </span>
            </div>
            <DialogTitle className="text-lg font-bold text-foreground">
              Sửa thông tin: {editingDisease?.commonNameVi}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Cập nhật tên bệnh tiếng Việt, loại tác nhân và tên khoa học của tác nhân gây bệnh.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2 text-xs">
            {/* Tên bệnh */}
            <div className="space-y-1.5">
              <label className="font-semibold text-foreground">
                Tên bệnh (tiếng Việt) <span className="text-destructive">*</span>
              </label>
              <Input
                placeholder="Ví dụ: Bệnh mốc sương cà chua"
                value={editCommonNameVi}
                maxLength={200}
                onChange={(e) => setEditCommonNameVi(e.target.value)}
                className="h-9 text-xs"
              />
            </div>

            {/* Loại tác nhân */}
            <div className="space-y-1.5">
              <label className="font-semibold text-foreground">
                Loại tác nhân <span className="text-destructive">*</span>
              </label>
              <select
                value={editPathogenType}
                onChange={(e) => setEditPathogenType(e.target.value)}
                className="w-full h-9 rounded-md border border-input bg-background px-3 py-1 text-xs shadow-xs focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring"
              >
                {PATHOGEN_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </div>

            {/* Tên khoa học */}
            <div className="space-y-1.5">
              <label className="font-semibold text-foreground">
                Tên khoa học tác nhân
              </label>
              <Input
                placeholder="Ví dụ: Phytophthora infestans"
                value={editPathogenName}
                maxLength={200}
                onChange={(e) => setEditPathogenName(e.target.value)}
                className="h-9 text-xs italic"
              />
              <p className="text-[11px] text-muted-foreground">
                Tên khoa học của nấm, vi khuẩn hoặc tác nhân gây bệnh. Tối đa 200 ký tự.
              </p>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0 border-t border-border pt-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setEditingDisease(null)}
              disabled={saving}
              className="text-xs"
            >
              Hủy
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleSave}
              disabled={saving}
              className="text-xs gap-1.5"
            >
              {saving && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
              <span>Lưu thay đổi</span>
            </Button>
          </DialogFooter>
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
          onSaved={fetchDiseases}
        />
      )}
    </div>
  );
};

export default AdminDiseasesPage;
