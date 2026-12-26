import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { getHealthyBanner, severityLabel } from '@/features/diagnose/status';
import { expertWaitBannerText } from '@/features/expert/thread';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import { useAuth } from '@/context/AuthContext';
import { formatDate } from '@/lib/format';
import { formatConfidence, isPlantDoubt, resultTitle } from '@/features/diagnose/confidence';
import type { DiagnoseResponse } from '@/features/diagnose/types';
import ImageCompare from '@/features/diagnose/components/ImageCompare';
import TreatmentSteps from '@/features/diagnose/components/TreatmentSteps';
import RecommendedProducts from '@/features/diagnose/components/RecommendedProducts';
import VerifiedSourcesList from '@/features/diagnose/components/VerifiedSourcesList';
import ExpertRequestDialog from '@/features/diagnose/components/ExpertRequestDialog';
import { ResultConfidence } from '@/features/diagnose/components/ResultConfidence';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import {
  History,
  Calendar,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Sparkles,
  Sprout,
  Layers,
  CalendarPlus,
  MessageSquare,
  AlertCircle,
  FileText,
  Clock,
  UserCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import laviWavingImg from '@/assets/brand/lavi-waving-3d.webp';
import ExpertConclusionCard from '@/features/diagnose/components/ExpertConclusionCard';
import { useExpertConclusion } from '@/features/diagnose/useExpertConclusion';
import AskExpertAgain from '@/features/expert/AskExpertAgain';
import { fetchMyThreads } from '@/features/expert/threadApi';
import { THREADS_CHANGED_EVENT } from '@/features/expert/useUnreadThreads';
import { RecoveryLinkCard } from '@/features/diagnose/components/RecoveryLinkCard';
import HarvestQuestion, { readSavedHarvestChoice, type HarvestChoice } from '@/features/diagnose/components/HarvestQuestion';
import { conclusionPlanUrl, diagnosisPlanUrl, laviAskUrl, effectiveUncertain, expertConfirmed, expertCorrected } from '@/features/diagnose/expertVerdict';
import ResultHeader from '@/features/diagnose/components/ResultHeader';
import ReadAloudButton from '@/features/diagnose/components/ReadAloudButton';
import { singleClassOf } from '@/features/diagnose/plants';
import LimitedPlantNote from '@/features/diagnose/components/LimitedPlantNote';
import { buildDiagnosisSpeech } from '@/features/diagnose/speechSummary';
import { NoTreatmentGuide } from '@/features/diagnose/components/NoTreatmentGuide';

export interface HistoryItem {
  id: string;
  created_at: string;
  plant_name: string;
  disease_name: string;
  class_code: string;
  confidence: number;
  is_uncertain: boolean;
  confusion_group?: string | null;
  requires_expert?: boolean;
  expert_notes?: string | null;
  expert_reviewed_at?: string | null;
  expert_disease_name?: string | null;
  expert_class_code?: string | null;
  /** Bệnh Lavi đoán lúc đầu; các trường còn lại theo bệnh đang áp dụng */
  predicted_disease_name?: string | null;
  recovery_status?: string | null;
  care_plan_id?: string | null;
  care_plan_title?: string | null;
  notes?: string | null;
  original_image_url: string;
  gradcam_image_url?: string | null;
}

interface HistoryResponse {
  total_records: number;
  page: number;
  page_size: number;
  items: HistoryItem[];
}

export const HistoryPage: React.FC = () => {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [items, setItems] = useState<HistoryItem[]>([]);
  // Ca có tin mới của chuyên gia (mốc đã đọc lưu ở máy chủ)
  const [unreadCases, setUnreadCases] = useState<ReadonlySet<string>>(new Set());
  const [totalRecords, setTotalRecords] = useState<number>(0);
  const [page, setPage] = useState<number>(1);
  const [pageSize] = useState<number>(9);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Modal xem chi tiết một ca khám cũ (W-08)
  const [detailData, setDetailData] = useState<DiagnoseResponse | null>(null);
  const [isDetailLoading, setIsDetailLoading] = useState<boolean>(false);
  const [isDetailOpen, setIsDetailOpen] = useState<boolean>(false);

  // Modal gửi ca cho Bác sĩ Cây trồng
  const [isExpertModalOpen, setIsExpertModalOpen] = useState<boolean>(false);
  const [hasExpertReply, setHasExpertReply] = useState<boolean>(false);

  // Ngày hái đã trả lời lúc khám: cùng một câu trả lời cho trang kết quả và hồ sơ này
  const [harvestChoice, setHarvestChoice] = useState<HarvestChoice | null>(null);

  useEffect(() => {
    setHasExpertReply(false);
    setHarvestChoice(detailData?.diagnosis_id ? readSavedHarvestChoice(detailData.diagnosis_id) : null);
  }, [detailData?.diagnosis_id]);

  /** quiet: tải lại ngầm, không che danh sách đang xem và không báo lỗi */
  const fetchHistory = async (targetPage: number, quiet = false) => {
    if (!quiet) {
      setIsLoading(true);
      setError(null);
    }
    try {
      const res = await apiClient.get<HistoryResponse>(
        `/diagnose/history?page=${targetPage}&pageSize=${pageSize}`
      );
      setItems(res.data.items);
      setTotalRecords(res.data.total_records);
      setPage(res.data.page);
    } catch (err: unknown) {
      if (quiet) return;
      const msg = getErrorMessage(err);
      setError(msg);
      toast.error(msg);
    } finally {
      if (!quiet) setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchHistory(page);
  }, [page]);

  const reloadQuietly = useRef<() => void>(() => undefined);
  reloadQuietly.current = () => void fetchHistory(page, true);

  // Ca đang mở mà chuyên gia vừa kết luận (hoặc sửa kết luận) thì đổi nội dung tại chỗ
  useExpertConclusion(
    isDetailOpen && detailData && (detailData.requires_expert || detailData.expert_reviewed_at) ? detailData.diagnosis_id ?? null : null,
    detailData?.expert_reviewed_at,
    (data) => {
      setDetailData(data);
      reloadQuietly.current();
      toast.success('Chuyên gia vừa kết luận ca khám này.');
    }
  );

  useEffect(() => {
    let closed: string | null = null;
    const load = () =>
      fetchMyThreads(1, 50)
        .then((list) => {
          setUnreadCases(new Set(list.items.filter((t) => t.unread > 0 && t.diagnosis_id).map((t) => t.diagnosis_id as string)));
          // Có ca vừa chốt thì thẻ trong danh sách cũng đổi tên bệnh theo chuyên gia
          const now = list.items
            .filter((t) => t.diagnosis_id && t.status === 'CLOSED')
            .map((t) => `${t.id}:${t.last_activity_at}`)
            .sort()
            .join();
          if (closed !== null && closed !== now) reloadQuietly.current();
          closed = now;
        })
        .catch(() => undefined);
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 20_000);
    window.addEventListener(THREADS_CHANGED_EVENT, load);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(THREADS_CHANGED_EVENT, load);
    };
  }, []);

  // Nếu URL có id (Route W-08), tự động mở modal chi tiết
  useEffect(() => {
    if (id) {
      openDetailById(id);
    }
  }, [id]);

  const openDetailById = async (recordId: string) => {
    setIsDetailLoading(true);
    setIsDetailOpen(true);
    try {
      const res = await apiClient.get<DiagnoseResponse>(`/diagnose/history/${recordId}`);
      setDetailData(res.data);
    } catch (err: unknown) {
      toast.error('Không tìm thấy chi tiết ca khám bệnh hoặc bạn không có quyền truy cập.');
      setIsDetailOpen(false);
      if (id) navigate('/history', { replace: true });
    } finally {
      setIsDetailLoading(false);
    }
  };

  const handleCloseDetail = () => {
    setIsDetailOpen(false);
    setDetailData(null);
    if (id) {
      navigate('/history');
    }
  };

  const handleExpertSent = (savedNotes: string | null) => {
    const sentId = detailData?.diagnosis_id;
    // Máy chủ nối mô tả mới vào sau ghi chú lúc khám; hiển thị đúng bản đã lưu
    setDetailData((prev) => (prev ? { ...prev, requires_expert: true, notes: savedNotes ?? prev.notes } : null));
    setItems((prev) =>
      prev.map((item) =>
        item.id === sentId ? { ...item, requires_expert: true, notes: savedNotes ?? item.notes } : item
      )
    );
  };

  const totalPages = Math.max(1, Math.ceil(totalRecords / pageSize));

  // Thẻ kết luận của chuyên gia đã có nút lập kế hoạch thì dưới này giữ nút hỏi Lavi
  const planUrl = detailData && harvestChoice?.source !== 'plan' && !conclusionPlanUrl(detailData) ? diagnosisPlanUrl(detailData, harvestChoice?.days) : null;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div>
        <h1 className="text-xl font-bold text-foreground sm:text-2xl">Lịch sử khám</h1>
        <p className="text-xs text-muted-foreground sm:text-sm">
          Các lần khám lá của bạn, kèm ảnh gốc và ảnh tô màu chỗ nghi bệnh.
        </p>
      </div>

      {/* DANH SÁCH BẢN GHI LỊCH SỬ */}
      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-80 rounded-2xl border border-border bg-card p-4 animate-pulse space-y-3">
              <div className="h-44 w-full bg-muted rounded-xl" />
              <div className="h-4 w-1/3 bg-muted rounded" />
              <div className="h-6 w-3/4 bg-muted rounded" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-8 text-center space-y-4 max-w-lg mx-auto">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <AlertCircle className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-bold text-foreground">Không thể tải lịch sử ca khám</h3>
            <p className="text-xs text-muted-foreground">{error}</p>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => fetchHistory(page)}
            className="border-border text-xs h-9 px-4"
          >
            Thử tải lại
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center space-y-4 max-w-md mx-auto shadow-2xs">
          <div className="relative mx-auto flex items-center justify-center">
            <div className="absolute inset-0 rounded-full bg-primary/10 blur-xl scale-75" />
            <img
              src={laviWavingImg}
              alt="Lavi vẫy chào"
              className="relative w-32 h-32 object-contain mx-auto drop-shadow-sm select-none"
            />
          </div>
          <div className="space-y-1">
            <h3 className="text-lg font-bold text-foreground">Chưa có hồ sơ khám bệnh nào</h3>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Bạn chưa thực hiện ca chẩn đoán nào trên tài khoản này. Hãy bắt đầu khám bệnh cho cây trồng trong vườn ngay cùng Lavi nhé!
            </p>
          </div>
          <Button
            type="button"
            onClick={() => navigate('/')}
            className="bg-primary hover:bg-primary-hover text-white text-xs font-semibold px-6 h-10 shadow-xs"
          >
            <Sparkles className="h-3.5 w-3.5 mr-1.5" /> Khám lá cây ngay
          </Button>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex items-center justify-between text-xs text-muted-foreground px-1">
            <span>Tổng số: <strong>{totalRecords}</strong> ca khám</span>
            <span>Trang {page} / {totalPages}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {items.map((item) => {
              const isHealthy = item.class_code.endsWith('___healthy');
              return (
                <Card
                  key={item.id}
                  className="flex flex-col justify-between border-border bg-card hover:border-primary/50 transition-all hover:shadow-xs rounded-2xl overflow-hidden"
                >
                  <div className="relative aspect-4/3 w-full overflow-hidden bg-muted">
                    {item.original_image_url || item.gradcam_image_url ? (
                      <img
                        src={item.original_image_url || item.gradcam_image_url || undefined}
                        alt={item.disease_name}
                        className="h-full w-full object-cover transition-transform duration-300 hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-muted-foreground">
                        <Sprout className="h-10 w-10" />
                      </div>
                    )}
                    <div className="absolute top-2.5 left-2.5">
                      <Badge
                        variant="secondary"
                        className="bg-black/60 text-white backdrop-blur-sm text-[11px] font-medium border-0"
                      >
                        {item.plant_name}
                      </Badge>
                    </div>
                    <div className="absolute top-2.5 right-2.5">
                      <Badge
                        className={`text-[11px] font-semibold ${
                          item.is_uncertain && !item.expert_disease_name
                            ? 'bg-amber-100 text-amber-900 border-amber-300'
                            : isHealthy
                              ? 'bg-status-ok-bg text-status-ok border-status-ok/30'
                              : 'bg-primary text-white border-0'
                        }`}
                      >
                        {item.expert_disease_name
                          ? 'Chuyên gia kết luận'
                          : item.is_uncertain
                          ? isPlantDoubt(item.confidence, true)
                            ? 'Chưa chắc đúng cây'
                            : `Chưa chắc · ${formatConfidence(item.confidence)}`
                          : singleClassOf(item.class_code) ? 'Để tham khảo' : formatConfidence(item.confidence)}
                      </Badge>
                    </div>
                  </div>

                  <CardHeader className="p-4 pb-2 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <Calendar className="h-3 w-3" />
                      <span>{formatDate(item.created_at)}</span>
                    </div>
                    <CardTitle className="text-base font-bold text-foreground line-clamp-1">
                      {item.expert_disease_name || resultTitle(item.disease_name, item.is_uncertain, item.class_code)}
                    </CardTitle>
                    {unreadCases.has(item.id) && (
                      <span className="inline-flex w-fit items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white">
                        <UserCheck className="h-3 w-3" /> Chuyên gia vừa nhắn
                      </span>
                    )}
                    {item.expert_disease_name && (
                      <p className="text-[11px] text-muted-foreground line-clamp-1">
                        Chuyên gia đã sửa · Lavi đoán ban đầu: {item.predicted_disease_name ?? item.disease_name}
                      </p>
                    )}
                    {item.confusion_group && (
                      <p className="text-[10px] text-amber-800 bg-amber-50 px-2 py-0.5 rounded w-fit border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300">
                        Nhóm nghi vấn: {item.confusion_group}
                      </p>
                    )}
                  </CardHeader>

                  <CardContent className="p-4 pt-1 space-y-3 flex-1 flex flex-col justify-between">
                    {item.notes ? (
                      <p className="text-xs text-muted-foreground line-clamp-2 bg-secondary/40 p-2 rounded-lg">
                        "{item.notes}"
                      </p>
                    ) : (
                      <div className="h-2" />
                    )}

                    <div className="pt-3 border-t border-border/50 flex items-center justify-between">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {!isHealthy && item.recovery_status && (
                          <Badge
                            variant="outline"
                            className="text-[11px] font-medium border-border text-muted-foreground"
                          >
                            {item.recovery_status}
                          </Badge>
                        )}
                        {item.care_plan_title && (
                          <Badge
                            variant="secondary"
                            className="text-[10px] font-medium max-w-[140px] truncate"
                          >
                            {item.care_plan_title}
                          </Badge>
                        )}
                        {item.expert_notes ? (
                          <Badge className="bg-emerald-100 text-emerald-800 border-emerald-300 text-[10px] font-semibold dark:bg-emerald-950 dark:text-emerald-200">
                            Chuyên gia đã kết luận
                          </Badge>
                        ) : item.requires_expert ? (
                          <Badge className="bg-amber-100 text-amber-800 border-amber-300 text-[10px] font-semibold dark:bg-amber-950 dark:text-amber-200">
                            Chờ chuyên gia
                          </Badge>
                        ) : null}
                      </div>

                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => openDetailById(item.id)}
                        className="text-xs font-semibold text-primary hover:text-primary-hover p-0 h-auto"
                      >
                        <span>Chi tiết hồ sơ</span>
                        <ChevronRight className="h-3.5 w-3.5 ml-0.5" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Phân trang (Pagination) */}
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-2 pt-4">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                disabled={page <= 1}
                className="text-xs border-border h-9 px-3"
              >
                <ChevronLeft className="h-4 w-4 mr-1" /> Trang trước
              </Button>

              <span className="text-xs font-medium text-foreground px-3">
                {page} / {totalPages}
              </span>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
                disabled={page >= totalPages}
                className="text-xs border-border h-9 px-3"
              >
                Trang sau <ChevronRight className="h-4 w-4 ml-1" />
              </Button>
            </div>
          )}
        </div>
      )}

      {/* DIALOG XEM CHI TIẾT CA KHÁM BỆNH CŨ (W-08) */}
      <Dialog open={isDetailOpen} onOpenChange={(open) => !open && handleCloseDetail()}>
        <DialogContent className="w-[calc(100%-1.5rem)] sm:w-full max-w-6xl max-h-[94dvh] overflow-y-auto overflow-x-hidden p-4 sm:p-6 rounded-2xl">
          {isDetailLoading || !detailData ? (
            <div className="flex min-h-[300px] items-center justify-center">
              <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
            </div>
          ) : (
            // min-w-0: ô lưới không bị nội dung bên trong kéo rộng hơn màn hình (TASK-68 I)
            <div className="min-w-0 space-y-4">
              <DialogHeader className="min-w-0 text-left">
                <div className="pr-10">
                <ResultHeader
                  TitleTag={DialogTitle}
                  plantName={detailData.result?.plant_name}
                  severity={singleClassOf(detailData.result?.class_code) && !expertConfirmed(detailData) && !expertCorrected(detailData) ? null : severityLabel(detailData.result?.severity_level, detailData.is_ood, effectiveUncertain(detailData), getHealthyBanner(detailData.result?.class_code, detailData.result?.disease_name, detailData.is_ood, effectiveUncertain(detailData)))}
                  title={detailData.expert_disease_name || resultTitle(detailData.result?.disease_name, effectiveUncertain(detailData), expertConfirmed(detailData) ? null : detailData.result?.class_code)}
                  status={expertCorrected(detailData) ? null :
                    <ResultConfidence
                      isOod={detailData.is_ood}
                      isUncertain={effectiveUncertain(detailData)}
                      confusionGroup={detailData.result?.confusion_group}
                      confidence={detailData.result?.confidence}
                      classCode={detailData.result?.class_code}
                    />
                  }
                  actions={
                    buildDiagnosisSpeech(detailData, getHealthyBanner(detailData.result?.class_code, detailData.result?.disease_name, detailData.is_ood, effectiveUncertain(detailData))) ? (
                      <ReadAloudButton text={buildDiagnosisSpeech(detailData, getHealthyBanner(detailData.result?.class_code, detailData.result?.disease_name, detailData.is_ood, effectiveUncertain(detailData)))} />
                    ) : null
                  }
                >
                {/* UAT 22/12: bỏ mã ca (người dùng không cần); giữ mô tả ẩn cho trình đọc màn hình */}
                <DialogDescription className="sr-only">Chi tiết hồ sơ khám lá</DialogDescription>
                </ResultHeader>
                </div>
              </DialogHeader>

              <ExpertConclusionCard data={detailData} />

              {/* Như trang chủ: trái là ảnh và tình trạng, phải là việc cần làm. Màn hẹp thì xếp dọc */}
              <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
                <div className="min-w-0 space-y-4 lg:sticky lg:top-0 lg:self-start">
                  {/* Ảnh gốc và ảnh tô màu; ca không còn ảnh thì ẩn cả khối */}
                  {detailData.visual_evidence?.original_image_url && (
                    <ImageCompare
                      originalUrl={detailData.visual_evidence.original_image_url}
                      gradcamUrl={detailData.visual_evidence.gradcam_image_url}
                      altText={detailData.result?.disease_name}
                      healthy={getHealthyBanner(detailData.result?.class_code, detailData.result?.disease_name, detailData.is_ood, effectiveUncertain(detailData)) !== null}
                    />
                  )}

                  {!expertCorrected(detailData) && !expertConfirmed(detailData) && (
                    <LimitedPlantNote classCode={detailData.result?.class_code} />
                  )}

                  {expertConfirmed(detailData) && (detailData.predicted_uncertain ?? detailData.is_uncertain) && (
                    <p className="rounded-xl border border-status-ok/30 bg-status-ok-bg/40 p-3 text-xs text-foreground">
                      Máy chưa chắc, nhưng chuyên gia đã xác nhận đúng bệnh. Bạn làm theo hướng dẫn và thuốc gợi ý bên dưới.
                    </p>
                  )}

                  {detailData.warning && !expertConfirmed(detailData) && (
                    <p className="rounded-xl border border-status-confusion/30 bg-status-confusion-bg/30 p-3 text-xs text-foreground">
                      {detailData.warning}
                    </p>
                  )}

                  {detailData.notes && (
                    <p className="rounded-xl bg-secondary/40 p-3 text-xs text-muted-foreground">
                      <span className="font-semibold text-foreground">Ghi chú của bạn: </span>
                      {detailData.notes}
                    </p>
                  )}

                  {detailData.care_plan_outdated && (
                    <p className="rounded-xl border border-status-confusion/30 bg-status-confusion-bg/30 p-3 text-xs text-foreground">
                      Kế hoạch “{detailData.care_plan_title}” đang lập cho bệnh Lavi đoán lúc đầu. Bạn nên gắn kế hoạch khác
                      hoặc sửa lại theo bệnh chuyên gia kết luận.
                    </p>
                  )}

                  {/* TASK-73 Phần 2: Gắn hoặc gỡ kế hoạch & cập nhật tình trạng hồi phục */}
                  {detailData.diagnosis_id && detailData.result && (
                    <RecoveryLinkCard
                      diagnosisId={detailData.diagnosis_id}
                      plantName={detailData.result.plant_name}
                      classCode={detailData.result.class_code}
                      carePlanId={detailData.care_plan_id}
                      carePlanTitle={detailData.care_plan_title}
                      recoveryStatus={detailData.recovery_status}
                      onUpdated={(next) => {
                        const targetId = detailData.diagnosis_id;
                        setDetailData((prev) =>
                          prev
                            ? {
                                ...prev,
                                care_plan_id: next.care_plan_id,
                                care_plan_title: next.care_plan_title,
                                recovery_status: next.recovery_status,
                              }
                            : prev
                        );
                        setItems((prev) =>
                          prev.map((it) =>
                            it.id === targetId
                              ? {
                                  ...it,
                                  care_plan_id: next.care_plan_id,
                                  care_plan_title: next.care_plan_title,
                                  recovery_status: next.recovery_status,
                                }
                              : it
                          )
                        );
                      }}
                    />
                  )}
                </div>
                <div className="min-w-0 space-y-4">
                  {/* Đang chờ Bác sĩ phản hồi (TASK-74 Mục 7: đổi câu khi chuyên gia đã nhắn) */}
                  {detailData.requires_expert && !detailData.expert_notes && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-3 flex items-center gap-2 dark:bg-amber-950/30 dark:border-amber-800">
                      <Clock className="w-4 h-4 shrink-0 text-amber-600" />
                      <span className="text-xs font-medium text-amber-900 dark:text-amber-200">
                        {expertWaitBannerText(hasExpertReply)}
                      </span>
                    </div>
                  )}

                  {/* Trao đổi ở màn Chat với chuyên gia (UAT 21/12: bỏ khung chat nhúng ở đây) */}
                  {detailData.diagnosis_id && (detailData.requires_expert || detailData.expert_notes) && (
                    <AskExpertAgain
                      key={detailData.expert_reviewed_at ?? 'cho'}
                      conclusionShown={Boolean(detailData.expert_reviewed_at)}
                      target={{ diagnosisId: detailData.diagnosis_id }}
                      onState={({ hasExpertReply: replied }) => setHasExpertReply(replied)}
                    />
                  )}

                  {/* Ngày hái quyết định thuốc hóa học nào dùng được: nhớ câu trả lời lúc khám, đổi được ở đây */}
                  {detailData.diagnosis_id &&
                    !detailData.is_ood &&
                    (detailData.recommended_products?.length > 0 || (detailData.treatment_guidelines ?? []).some((st) => !!st.isolation_days)) && (
                      <HarvestQuestion
                        key={detailData.diagnosis_id}
                        storageKey={detailData.diagnosis_id}
                        plantName={detailData.result?.plant_name || ''}
                        preferredPlanId={detailData.care_plan_id}
                        isAuthenticated={Boolean(user)}
                        value={harvestChoice}
                        onChange={setHarvestChoice}
                      />
                    )}

                  {/* Cách xử lý và thuốc: không có dữ liệu thì không để khung rỗng */}
                  {detailData.treatment_guidelines?.length > 0 && (
                    <div className="rounded-xl border border-border bg-card p-4">
                      <TreatmentSteps
                        steps={detailData.treatment_guidelines}
                        classCode={detailData.result?.class_code}
                        harvestDays={harvestChoice ? harvestChoice.days : undefined}
                      />
                    </div>
                  )}

                  {/* UAT 21/12: bệnh chưa có bài Sổ tay thì nói thật, không hiện việc chung không nguồn */}
                  {(detailData.treatment_guidelines ?? []).length === 0 &&
                    !detailData.is_ood &&
                    !getHealthyBanner(detailData.result?.class_code, detailData.result?.disease_name, detailData.is_ood, effectiveUncertain(detailData)) && (
                      <NoTreatmentGuide expertConcluded={Boolean(detailData.expert_notes)} uncertain={effectiveUncertain(detailData)} />
                    )}

                  {detailData.recommended_products?.length > 0 && (
                    <div className="rounded-xl border border-border bg-card p-4">
                      <RecommendedProducts
                        products={detailData.recommended_products}
                        classCode={detailData.result?.class_code}
                        harvestDays={harvestChoice ? harvestChoice.days : undefined}
                        context="history"
                      />
                    </div>
                  )}

                  {/* Nguồn kiểm chứng */}
                  {detailData.verified_sources && detailData.verified_sources.length > 0 && (
                    <div className="rounded-xl border border-border bg-card p-4 space-y-3">
                      <VerifiedSourcesList sources={detailData.verified_sources} />
                    </div>
                  )}
                </div>
              </div>

              {/* Nút hành động */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleCloseDetail}
                  className="text-xs border-border"
                >
                  Đóng hồ sơ
                </Button>

                <div className="flex flex-wrap items-center gap-2">
                  {!detailData.requires_expert && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setIsExpertModalOpen(true)}
                      className="border-amber-300 text-amber-900 hover:bg-amber-50 text-xs font-semibold dark:border-amber-700 dark:text-amber-200"
                    >
                      <UserCheck className="h-3.5 w-3.5 mr-1.5 text-amber-600" />
                      Nhờ chuyên gia thẩm định
                    </Button>
                  )}

                  {/* Chưa chắc bệnh, hoặc bệnh chuyên gia tự nhập mà Lavi chưa có tài liệu, thì không mở Lavi kẻo trả lời cách chữa của bệnh sai */}
                  {!effectiveUncertain(detailData) && detailData.result?.class_code && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        handleCloseDetail();
                        navigate(planUrl ?? laviAskUrl(detailData.result?.class_code, harvestChoice));
                      }}
                      className="bg-primary hover:bg-primary-hover text-white text-xs font-semibold"
                    >
                      {planUrl ? <CalendarPlus className="h-3.5 w-3.5 mr-1.5" /> : <MessageSquare className="h-3.5 w-3.5 mr-1.5" />}
                      {planUrl ? 'Lập kế hoạch' : 'Hỏi Trợ lý về ca bệnh này'}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ExpertRequestDialog
        open={isExpertModalOpen}
        onOpenChange={setIsExpertModalOpen}
        diagnosisId={detailData?.diagnosis_id}
        isAuthenticated={Boolean(user)}
        onSent={handleExpertSent}
      />
    </div>
  );
};

export default HistoryPage;
