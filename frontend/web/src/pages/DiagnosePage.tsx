import React, { useEffect, useState, useRef } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import { useAuth } from '@/context/AuthContext';
import { fetchCarePlans } from '@/features/carePlans/carePlanApi';
import { DIAGNOSIS_DISCLAIMER } from '@/features/diagnose/constants';
import { getHealthyBanner, getResultStatus, severityLabel } from '@/features/diagnose/status';
import { prepareImageForUpload } from '@/features/diagnose/prepare-image';
import type { DiagnoseResponse } from '@/features/diagnose/types';
import ResultStatusBadge from '@/features/diagnose/components/ResultStatusBadge';
import ImageCompare from '@/features/diagnose/components/ImageCompare';
import TreatmentSteps from '@/features/diagnose/components/TreatmentSteps';
import RecommendedProducts from '@/features/diagnose/components/RecommendedProducts';
import HarvestQuestion, { readSavedHarvestChoice, type HarvestChoice } from '@/features/diagnose/components/HarvestQuestion';
import ExpertRequestDialog from '@/features/diagnose/components/ExpertRequestDialog';
import VerifiedSourcesList from '@/features/diagnose/components/VerifiedSourcesList';
import WhichPlantCard from '@/features/diagnose/components/WhichPlantCard';
import { plantsToAsk } from '@/features/diagnose/samePlantDoubt';
import DiseaseCompare from '@/features/diagnose/components/DiseaseCompare';
import PlantDoubtCard from '@/features/diagnose/components/PlantDoubtCard';
import PlantRecheck from '@/features/diagnose/components/PlantRecheck';
import { OTHER_PLANT, plantNameOf, plantParam } from '@/features/diagnose/plants';
import { useExpertConclusion } from '@/features/diagnose/useExpertConclusion';
import PlantPicker from '@/features/diagnose/components/PlantPicker';
import UnsupportedPlantDialog from '@/features/diagnose/components/UnsupportedPlantDialog';
import LeafCropper, { autoCropFile } from '@/features/diagnose/components/LeafCropper';
import { HomeGardenSummary } from '@/features/diagnose/components/HomeGardenSummary';
import { RecoveryLinkCard } from '@/features/diagnose/components/RecoveryLinkCard';
import { formatConfidence, isPlantDoubt, resultTitle } from '@/features/diagnose/confidence';
import { singleClassOf } from '@/features/diagnose/plants';
import LimitedPlantNote from '@/features/diagnose/components/LimitedPlantNote';
import { buildDiagnosisSpeech } from '@/features/diagnose/speechSummary';
import { ResultConfidence } from '@/features/diagnose/components/ResultConfidence';
import { NoTreatmentGuide } from '@/features/diagnose/components/NoTreatmentGuide';
import ReadAloudButton from '@/features/diagnose/components/ReadAloudButton';
import ResultHeader from '@/features/diagnose/components/ResultHeader';
import PhotoGuide from '@/features/diagnose/components/PhotoGuide';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  UploadCloud,
  Camera,
  RotateCcw,
  RotateCw,
  CalendarPlus,
  MessageSquare,
  AlertTriangle,
  LogIn,
  CheckCircle2,
  Sparkles,
  Info,
  HelpCircle,
  UserCheck,
  Crop,
  Zap,
  Sprout,
  Leaf,
  Lightbulb,
  ShieldCheck,
  ArrowRight,
} from 'lucide-react';
import { diagnosisPlanUrl } from '@/features/diagnose/expertVerdict';
import { toast } from 'sonner';
import { HeroVideoBackground } from '@/components/brand/HeroVideoBackground';
import { LaviScanVideo } from '@/components/brand/LaviScanVideo';
import laviHelloImg from '@/assets/brand/lavi-3d-hello-820.webp';
import laviDoctorScanImg from '@/assets/brand/lavi-doctor-scan.webp';
import laviHealthyImg from '@/assets/brand/lavi-healthy-thumbsup.webp';
import laviConfusedImg from '@/assets/brand/lavi-confused-retake.webp';

const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
// Upload và suy luận AI trên mạng yếu cần lâu hơn timeout chung của API
const DIAGNOSE_TIMEOUT_MS = 90_000;

interface SupportedCropItem {
  name: string;
  en: string;
  desc: string;
  icon: string;
  color: string;
}

const SUPPORTED_CROPS: SupportedCropItem[] = [
  { name: 'Cà chua', en: 'Tomato', desc: '9 bệnh', icon: '🍅', color: 'bg-red-50 text-red-600 border border-red-200/60' },
  { name: 'Khoai tây', en: 'Potato', desc: '2 bệnh', icon: '🥔', color: 'bg-amber-50 text-amber-700 border border-amber-200/60' },
  { name: 'Ngô (Bắp)', en: 'Corn', desc: '3 bệnh', icon: '🌽', color: 'bg-yellow-50 text-yellow-700 border border-yellow-200/60' },
  { name: 'Cam / Có múi', en: 'Orange', desc: 'Bệnh vàng lá gân xanh', icon: '🍊', color: 'bg-orange-50 text-orange-600 border border-orange-200/60' },
  { name: 'Dâu tây', en: 'Strawberry', desc: '1 bệnh', icon: '🍓', color: 'bg-rose-50 text-rose-600 border border-rose-200/60' },
  { name: 'Ớt chuông', en: 'Pepper bell', desc: '1 bệnh', icon: '🫑', color: 'bg-emerald-50 text-emerald-600 border border-emerald-200/60' },
  { name: 'Nho', en: 'Grape', desc: '3 bệnh', icon: '🍇', color: 'bg-purple-50 text-purple-600 border border-purple-200/60' },
  { name: 'Táo', en: 'Apple', desc: '3 bệnh', icon: '🍎', color: 'bg-red-50 text-red-600 border border-red-200/60' },
  { name: 'Đào', en: 'Peach', desc: '1 bệnh', icon: '🍑', color: 'bg-orange-50 text-orange-600 border border-orange-200/60' },
  { name: 'Bí đỏ (Bí ngô)', en: 'Squash', desc: 'Bệnh phấn trắng', icon: '🎃', color: 'bg-amber-50 text-amber-600 border border-amber-200/60' },
  { name: 'Đậu nành', en: 'Soybean', desc: 'Chỉ nhận lá khỏe', icon: '🫘', color: 'bg-stone-50 text-stone-700 border border-stone-200/60' },
  { name: 'Anh đào (Cherry)', en: 'Cherry', desc: '1 bệnh', icon: '🍒', color: 'bg-rose-50 text-rose-700 border border-rose-200/60' },
  { name: 'Mâm xôi', en: 'Raspberry', desc: 'Chỉ nhận lá khỏe', icon: '🫐', color: 'bg-indigo-50 text-indigo-600 border border-indigo-200/60' },
  { name: 'Việt quất', en: 'Blueberry', desc: 'Chỉ nhận lá khỏe', icon: '🫐', color: 'bg-blue-50 text-blue-600 border border-blue-200/60' },
];

async function rotateFileDirectly(file: File, degrees = 90): Promise<{ file: File; url: string }> {
  const norm = ((degrees % 360) + 360) % 360;
  if (norm === 0) return { file, url: URL.createObjectURL(file) };
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const is90or270 = norm === 90 || norm === 270;
  canvas.width = is90or270 ? bitmap.height : bitmap.width;
  canvas.height = is90or270 ? bitmap.width : bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { file, url: URL.createObjectURL(file) };
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((norm * Math.PI) / 180);
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.95)
  );
  if (!blob) return { file, url: URL.createObjectURL(file) };
  const rotated = new File([blob], file.name, { type: 'image/jpeg' });
  return { file: rotated, url: URL.createObjectURL(blob) };
}

export const DiagnosePage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, isAuthenticated } = useAuth();
  const recheckPlanId = searchParams.get('recheck_plan');

  // Ảnh gốc người dùng chọn (giữ lại để cắt lại) và ảnh đã cắt sẽ gửi đi khám
  const [originalFile, setOriginalFile] = useState<File | null>(null);
  const [isCropping, setIsCropping] = useState<boolean>(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  // Cây người dùng chọn trước khi khám; '' = chưa chọn
  const [plant, setPlant] = useState<string>('');
  const [plantMissing, setPlantMissing] = useState(false);
  const [unsupportedOpen, setUnsupportedOpen] = useState(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [diagnoseData, setDiagnoseData] = useState<DiagnoseResponse | null>(null);
  // B3: câu trả lời "bao lâu nữa hái" của lần khám này (kế hoạch / lựa chọn nhanh / ngày cụ thể)
  const [harvestChoice, setHarvestChoice] = useState<HarvestChoice | null>(null);
  // loi-code/05: gửi ca thật cho chuyên gia (không chỉ mở chat)
  const [expertOpen, setExpertOpen] = useState(false);
  const [expertSent, setExpertSent] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isGradcamInfoOpen, setIsGradcamInfoOpen] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadSectionRef = useRef<HTMLDivElement>(null);

  const recheckPlansQuery = useQuery({
    queryKey: ['carePlans', 'ACTIVE'],
    queryFn: () => fetchCarePlans('ACTIVE'),
    enabled: Boolean(recheckPlanId && isAuthenticated),
    staleTime: 60_000,
  });
  const recheckPlan = recheckPlansQuery.data?.find((p) => p.id === recheckPlanId) ?? null;

  useEffect(() => {
    if (recheckPlanId) {
      setTimeout(() => {
        uploadSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 150);
    }
  }, [recheckPlanId]);

  const scrollToUploadSection = () => {
    setTimeout(() => {
      uploadSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 150);
  };

  const selectFile = async (file: File) => {
    if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
      toast.error('Chỉ hỗ trợ ảnh JPG, PNG hoặc WEBP.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error('Kích thước tệp vượt quá 10MB. Vui lòng chọn ảnh nhẹ hơn.');
      return;
    }
    // UAT2-8: không bắt người dùng qua hộp cắt. Tự cắt khung giữa 85% (giống mặc định của hộp cắt,
    // vẫn bớt nền ảnh như trước); muốn chỉnh thì bấm "Cắt ảnh". Lỗi đọc ảnh thì mở hộp cắt như cũ.
    setOriginalFile(file);
    // Ảnh mới có thể là cây khác: hỏi lại, không dùng lựa chọn của ảnh trước
    setPlant('');
    setPlantMissing(false);
    setSelectedFile(null);
    setPreviewUrl(null);
    setDiagnoseData(null);
    setErrorMessage(null);
    try {
      const cropped = await autoCropFile(file);
      setSelectedFile(cropped);
      setPreviewUrl(URL.createObjectURL(cropped));
      setIsCropping(false);
    } catch {
      setIsCropping(true);
    }
    scrollToUploadSection();
  };

  const handleCropConfirm = (cropped: File) => {
    // Giữ nguyên chiều ảnh (dọc vẫn là dọc) để kết quả giống khi gửi ảnh qua chat; muốn xoay thì bấm nút xoay
    setSelectedFile(cropped);
    setPreviewUrl(URL.createObjectURL(cropped));
    setIsCropping(false);
    scrollToUploadSection();
  };

  const handleRotate = async () => {
    if (!selectedFile) return;
    try {
      const { file: rotatedFile, url: rotatedUrl } = await rotateFileDirectly(selectedFile, 90);
      setSelectedFile(rotatedFile);
      setPreviewUrl(rotatedUrl);
    } catch {
      toast.error('Không thể xoay ảnh này.');
    }
  };

  // Thu hồi object URL cũ khi đổi ảnh hoặc rời trang để không giữ ảnh trong bộ nhớ
  useEffect(() => {
    if (!previewUrl) return;
    return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) selectFile(file);
    // Cho phép chọn lại đúng tệp vừa chọn
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) selectFile(file);
  };

  // B3: sang Lavi kèm ngày hái đã biết (kế hoạch thì chọn luôn kế hoạch, không thì gửi số ngày) để Lavi không hỏi lại
  const laviChatPath = () => {
    const params = new URLSearchParams({ class_code: diagnoseData?.result?.class_code || '' });
    if (harvestChoice?.source === 'plan' && harvestChoice.planId) params.set('plan', harvestChoice.planId);
    else if (harvestChoice && harvestChoice.days !== null) params.set('harvest_days', String(harvestChoice.days));
    return `/chat?${params.toString()}`;
  };

  // Khách chưa đăng nhập không lưu được kế hoạch; đã chọn vườn đang có kế hoạch thì hỏi Lavi kèm kế hoạch đó
  const planUrl =
    diagnoseData && isAuthenticated && harvestChoice?.source !== 'plan' ? diagnosisPlanUrl(diagnoseData, harvestChoice?.days) : null;

  const handleExpertReview = () => setExpertOpen(true);

  // Đã gửi chuyên gia mà còn để mở trang này: có kết luận thì sang hồ sơ ca khám (bệnh, cách chữa, thuốc theo chuyên gia)
  useExpertConclusion(
    isAuthenticated && expertSent && !expertOpen ? diagnoseData?.diagnosis_id ?? null : null,
    diagnoseData?.expert_reviewed_at,
    (data) => {
      toast.success('Chuyên gia vừa kết luận ca khám này.');
      navigate(`/history/${data.diagnosis_id}`);
    }
  );

  const handleDiagnose = async (plantOverride?: string) => {
    const chosenPlant = plantOverride ?? plant;
    if (plantOverride) setPlant(plantOverride);
    if (!selectedFile) {
      toast.error('Vui lòng chọn hoặc chụp ảnh lá cây trước.');
      return;
    }
    if (!chosenPlant) {
      setPlantMissing(true);
      document.getElementById('plant-picker')?.focus();
      return;
    }
    if (chosenPlant === OTHER_PLANT) {
      // Máy buộc phải chọn một trong 14 cây nên không cho đoán; kết quả đang mở (nếu có) cũng sai cây
      setDiagnoseData(null);
      setUnsupportedOpen(true);
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    const formData = new FormData();
    formData.append('image', await prepareImageForUpload(selectedFile));
    const plantKey = plantParam(chosenPlant);
    if (plantKey) {
      formData.append('plant', plantKey);
    }
    if (recheckPlanId && isAuthenticated) {
      formData.append('care_plan_id', recheckPlanId);
    }

    try {
      const res = await apiClient.post<DiagnoseResponse>('/diagnose', formData, {
        timeout: DIAGNOSE_TIMEOUT_MS,
      });
      setDiagnoseData(res.data);
      setExpertSent(!!res.data.requires_expert);
      setHarvestChoice(readSavedHarvestChoice(res.data.diagnosis_id || 'khach'));
      if (recheckPlanId) {
        const next = new URLSearchParams(searchParams);
        next.delete('recheck_plan');
        setSearchParams(next, { replace: true });
      }
      if (res.data.care_plan_warning) {
        toast.warning(res.data.care_plan_warning);
      }
      if (res.data.is_ood) {
        toast.warning('Ảnh này không giống lá cây Lavi nhận ra được. Bạn chụp lại giúp nhé.');
      } else if (!res.data.is_uncertain) {
        toast.success('Chẩn đoán thành công!');
      }
    } catch (err: unknown) {
      const msg = getErrorMessage(err);
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      setIsLoading(false);
    }
  };

  const handleReset = () => {
    setOriginalFile(null);
    setIsCropping(false);
    setSelectedFile(null);
    setPreviewUrl(null);
    setPlant('');
    setPlantMissing(false);
    setDiagnoseData(null);
    setHarvestChoice(null);
    setErrorMessage(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  // Xác định trạng thái nghiệp vụ cho kết quả
  const status = diagnoseData
    ? getResultStatus(
      diagnoseData.is_ood,
      diagnoseData.is_uncertain,
      diagnoseData.result?.confusion_group
    )
    : 'reference';

  // Original image URL: Ưu tiên MinIO URL nếu có, nếu là Guest hoặc chưa có URL thì dùng previewUrl cục bộ (BUG-13)
  const displayOriginalImage =
    diagnoseData?.visual_evidence?.original_image_url || previewUrl || '';
  const displayGradcamImage =
    diagnoseData?.visual_evidence?.gradcam_image_url || null;

  // loi-code/18: chưa chắc chắn thì không chúc mừng "hoàn toàn khỏe mạnh"
  const healthyBanner = getHealthyBanner(
    diagnoseData?.result?.class_code,
    diagnoseData?.result?.disease_name,
    diagnoseData?.is_ood,
    diagnoseData?.is_uncertain
  );

  /** Cây máy chỉ biết một loại: không khoe %, không khen lá khỏe, mời chuyên gia xem */
  const limitedPlant = singleClassOf(diagnoseData?.result?.class_code) !== null;
  const askPlants = diagnoseData?.is_uncertain ? plantsToAsk(diagnoseData.result?.top3, diagnoseData.plant_hint) : null;
  const compareOnRight =
    !!diagnoseData?.is_uncertain && !healthyBanner && (diagnoseData.treatment_guidelines ?? []).length === 0;
  const diseaseCompare = diagnoseData?.result && (
    <DiseaseCompare
      key={`${diagnoseData.diagnosis_id ?? ''}-${diagnoseData.result.class_code}`}
      top3={diagnoseData.result.top3}
      userImageUrl={displayOriginalImage}
      hidePercent={limitedPlant || isPlantDoubt(diagnoseData.result.confidence, diagnoseData.is_uncertain)}
      onRetake={handleReset}
      onAskExpert={isAuthenticated && diagnoseData.diagnosis_id ? handleExpertReview : undefined}
      expertSent={expertSent}
    />
  );

  return (
    <div className="container mx-auto px-4 py-4 sm:py-6 max-w-5xl space-y-8">
      {/* Khối giới thiệu: nền video lá cây + Lavi 3D */}
      <section className="relative isolate rounded-3xl bg-emerald-950 text-white shadow-lg md:mt-1">
        {/* Nền video nằm trong khung bo góc; riêng Lavi được phép tràn lên trên khung */}
        <div className="absolute inset-0 overflow-hidden rounded-3xl">
          <HeroVideoBackground />
        </div>
        <div className="relative z-10 px-4 py-4 sm:px-10 sm:py-7 md:pr-[22rem] xl:pr-[28rem]">
          <div className="space-y-2.5 sm:space-y-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-medium backdrop-blur-sm">
              <Sparkles className="h-3.5 w-3.5" />
              Miễn phí · Theo dõi vườn suốt mùa vụ
            </span>
            <h1 className="text-xl font-extrabold leading-tight tracking-tight sm:text-3xl lg:text-4xl">
              Lá cây có vấn đề?
              <br />
              Chụp một tấm, Lavi xem giúp bạn.
            </h1>
            <p className="max-w-xl text-sm text-white sm:text-base [text-shadow:0_1px_3px_rgba(0,0,0,0.6)]">
              Nhận ra 26 bệnh trên 14 loại cây trồng, lập lịch chăm sóc theo thời tiết và theo dõi bệnh của cây cùng chuyên gia.
            </p>
            <div className="flex flex-wrap gap-2.5 pt-0.5">
              <Button
                type="button"
                size="default"
                onClick={() => {
                  scrollToUploadSection();
                  fileInputRef.current?.click();
                }}
                className="h-auto min-h-10 whitespace-normal bg-white text-left text-emerald-900 hover:bg-emerald-50 font-semibold cursor-pointer"
              >
                <Camera className="mr-2 h-4 w-4" /> Cây đang có dấu hiệu bệnh
              </Button>
              <Button
                asChild
                size="default"
                variant="outline"
                className="h-auto min-h-10 whitespace-normal border-white/50 bg-white/10 text-left text-white backdrop-blur-sm hover:bg-white/20 hover:text-white"
              >
                <Link to="/garden">
                  <Sprout className="mr-2 h-4 w-4" /> Lên lịch chăm vườn
                </Link>
              </Button>
            </div>
          </div>
        </div>

        {/*
            Lavi nhoài người ra khỏi khung video để vẫy chào:
            - clip-path chỉ cắt mép DƯỚI (thân dưới khuất sau khung), ba phía còn lại để tràn,
              nên lá trên đầu vượt qua mép trên của khung.
            - Lớp ngoài chạy hiệu ứng trồi lên một lần, lớp trong lắc nhẹ liên tục (chỉ khi cho phép chuyển động).
          */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-20 hidden md:block [clip-path:inset(-60%_-20%_0_-20%)]"
        >
          <div className="absolute bottom-0 -right-2 w-[22rem] translate-y-[14%] xl:-right-8 xl:w-[30rem] xl:translate-y-[15%] motion-safe:animate-[lavi-peek-in_900ms_cubic-bezier(0.22,1,0.36,1)_both]">
            <img
              src={laviHelloImg}
              alt=""
              width={820}
              height={788}
              className="w-full origin-bottom drop-shadow-[0_24px_36px_rgba(0,0,0,0.45)] motion-safe:animate-[lavi-wave_4.5s_ease-in-out_0.9s_infinite]"
            />
          </div>
        </div>
      </section>

      {/* Hướng dẫn chụp nằm riêng một hàng để không kéo dài hai cột ảnh bên dưới */}
      {!previewUrl && <PhotoGuide />}

      {/* KHỐI 1: BỐ CỤC 2 CỘT (CỘT TRÁI: VÍ DỤ GRAD-CAM SLIDER - CỘT PHẢI: KHUNG TẢI ẢNH LÁ CÂY) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* CỘT TRÁI: VÍ DỤ TƯƠNG TÁC GRAD-CAM HEATMAP (Chiếm 6 cột trên màn lớn, xuống sau trên mobile 73-4) */}
        <div className="order-2 lg:order-1 lg:col-span-6 flex flex-col">
          <Card className="border border-border/80 bg-card shadow-sm overflow-hidden flex flex-col h-full">
            <div className="h-1.5 w-full bg-tech-stripes border-b border-primary/20" />
            <CardHeader className="pb-2 pt-4 px-4 sm:px-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  {/* Icon bóng đèn ở góc trái trên mở popup giải thích chi tiết */}
                  <button
                    type="button"
                    onClick={() => setIsGradcamInfoOpen(true)}
                    className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 hover:bg-amber-500/25 border border-amber-500/30 transition-all hover:scale-105 shadow-2xs cursor-pointer shrink-0"
                    title="Bấm để xem màu đỏ, xanh nghĩa là gì"
                    aria-label="Xem giải thích ảnh tô màu chỗ nghi bệnh"
                  >
                    <Lightbulb className="h-4.5 w-4.5 fill-amber-500/20" />
                  </button>
                  <div>
                    <CardTitle className="text-base sm:text-lg font-bold text-foreground leading-snug">
                      Ảnh tô màu chỗ nghi bệnh
                    </CardTitle>
                    <CardDescription className="text-xs text-muted-foreground line-clamp-1">
                      Kéo thanh trượt để so ảnh thật với ảnh máy tô màu
                    </CardDescription>
                  </div>
                </div>

                <div className="flex flex-col items-end shrink-0 text-right">
                  <span className="text-[11px] font-medium text-muted-foreground px-2 py-0.5 rounded-full bg-secondary border border-border/60">
                    Mẫu: Cà chua
                  </span>
                  <span className="text-[10px] sm:text-[11px] font-bold text-primary mt-0.5">
                    Bệnh mốc sương
                  </span>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-4 pt-1 flex-1 flex flex-col justify-center">
              <ImageCompare
                originalUrl="/samples/late_blight_original.jpg"
                gradcamUrl="/samples/late_blight_gradcam.jpg"
                altText="Mẫu lá cà chua bị bệnh mốc sương và ảnh tô màu chỗ nghi bệnh"
                showDescription={false}
              />
              <p className="mt-2 text-center text-[11px] text-muted-foreground">
                Ảnh lá:{' '}
                <a
                  href="https://commons.wikimedia.org/wiki/File:Tomato_late_blight_leaf_sporulating_lesions_1_(5816170621).jpg"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline hover:text-primary"
                >
                  Scot Nelson, Wikimedia Commons (CC0)
                </a>
              </p>
            </CardContent>
          </Card>
        </div>

        {/* CỘT PHẢI: KHUNG TẢI ẢNH LÁ CÂY ĐỂ BẮT ĐẦU KHÁM (Chiếm 6 cột trên màn lớn, lên đầu trên mobile 73-4) */}
        <div ref={uploadSectionRef} className="order-1 lg:order-2 lg:col-span-6 flex flex-col scroll-mt-20">
          <Card className="relative overflow-hidden border border-border/80 bg-card shadow-sm h-full flex flex-col">
            {/* Dải vạch chéo công nghệ xanh ở đỉnh thẻ */}
            <div className="h-1.5 w-full bg-tech-stripes border-b border-primary/20" />
            <CardHeader className="text-center pb-2 pt-4 px-4 sm:px-5">
              <CardTitle className="text-base sm:text-lg font-bold text-foreground">
                Tải ảnh lá cây để bắt đầu khám
              </CardTitle>
              <CardDescription className="text-xs text-muted-foreground line-clamp-1">
                Hỗ trợ JPG, PNG, WEBP. Lá chiếm ≥ 70% khung hình, cự ly 15–20cm
              </CardDescription>
            </CardHeader>

            <CardContent className="p-4 pt-1 flex-1 flex flex-col justify-center">
              {recheckPlanId && isAuthenticated && (
                <div className="mb-2.5 space-y-1 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium text-foreground break-words">
                      {recheckPlan
                        ? `Đang chụp lại để so sánh vào kế hoạch "${recheckPlan.title}"`
                        : 'Đang chụp lại để so sánh vào kế hoạch đã chọn'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = new URLSearchParams(searchParams);
                        next.delete('recheck_plan');
                        setSearchParams(next, { replace: true });
                      }}
                      className="text-[11px] font-semibold text-primary hover:underline cursor-pointer shrink-0"
                    >
                      Bỏ chọn
                    </button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Lá đã bệnh không lành lại. Hãy chụp lá mới hoặc lá gần chỗ bệnh để xem bệnh còn lan không.
                  </p>
                </div>
              )}
              <input
                type="file"
                ref={fileInputRef}
                accept="image/jpeg,image/png,image/webp"
                onChange={handleFileChange}
                className="hidden"
                id="leaf-upload-input"
              />

              {!previewUrl ? (
                /* TRẠNG THÁI 1: CHƯA CÓ ẢNH - KHUNG KÉO THẢ TẢI ẢNH (aspect-4/3 w-full) */
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  className="group relative aspect-4/3 w-full flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-primary/35 bg-linear-to-b from-primary/5 via-secondary/20 to-primary/5 p-4 sm:p-6 text-center cursor-pointer hover:border-primary hover:bg-primary/10 transition-all duration-300 shadow-2xs select-none"
                >
                  {/* 4 Góc nhắm mục tiêu quét quang học AI */}
                  <span className="absolute top-2.5 left-2.5 text-primary/40 font-mono text-xs select-none pointer-events-none">+</span>
                  <span className="absolute top-2.5 right-2.5 text-primary/40 font-mono text-xs select-none pointer-events-none">+</span>
                  <span className="absolute bottom-2.5 left-2.5 text-primary/40 font-mono text-xs select-none pointer-events-none">+</span>
                  <span className="absolute bottom-2.5 right-2.5 text-primary/40 font-mono text-xs select-none pointer-events-none">+</span>

                  <div className="relative mb-2 flex items-center justify-center">
                    <LaviScanVideo size="md" />
                  </div>
                  <p className="text-sm sm:text-base font-bold text-foreground mb-1 group-hover:text-primary transition-colors">
                    Nhấn để chọn ảnh hoặc kéo thả ảnh lá vào đây
                  </p>
                  <p className="text-xs text-muted-foreground max-w-xs mb-3 line-clamp-2">
                    Lavi sẽ xem lá và tô màu chỗ nghi bị bệnh cho bạn
                  </p>
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-card/90 border border-border text-[11px] font-medium text-foreground shadow-2xs">
                    <Camera className="h-3 w-3 text-primary" />
                    <span>Hỗ trợ chụp camera hoặc tải ảnh JPG, PNG, WEBP</span>
                  </div>
                </div>
              ) : (
                /* TRẠNG THÁI 2: ĐÃ CÓ ẢNH ĐÃ CẮT - FULL KHUNG aspect-4/3 VỚI CÁC THÀNH PHẦN NỔI */
                <div className="relative aspect-square sm:aspect-4/3 w-full overflow-hidden rounded-xl border border-border bg-neutral-950 flex items-center justify-center group shadow-2xs">
                  {/* Ảnh lá đã cắt: hiển thị full 100% bằng object-contain */}
                  <img
                    src={previewUrl}
                    alt="Ảnh lá đã cắt, sẽ gửi đi khám"
                    className="h-full w-full object-contain select-none"
                  />

                  {/* Nút hành động nhanh góc trên phải: Xoay 90°, Cắt lại, Đổi ảnh, Hủy */}
                  <div className="absolute top-2 right-2 z-10 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleRotate}
                      disabled={isLoading}
                      className="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-full bg-black/75 hover:bg-black text-white text-[11px] font-medium backdrop-blur-sm transition-all shadow-xs cursor-pointer border border-white/10"
                      title="Xoay ảnh 90 độ"
                      aria-label="Xoay ảnh 90 độ"
                    >
                      <RotateCw className="h-3 w-3 text-emerald-400" />
                      <span className="hidden sm:inline">Xoay 90°</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsCropping(true)}
                      disabled={isLoading}
                      className="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-full bg-black/75 hover:bg-black text-white text-[11px] font-medium backdrop-blur-sm transition-all shadow-xs cursor-pointer border border-white/10"
                      title="Cắt ảnh cho lá rõ hơn"
                      aria-label="Cắt ảnh cho lá rõ hơn"
                    >
                      <Crop className="h-3 w-3 text-emerald-300" />
                      <span className="hidden sm:inline">Cắt ảnh</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={isLoading}
                      className="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-full bg-black/75 hover:bg-black text-white text-[11px] font-medium backdrop-blur-sm transition-all shadow-xs cursor-pointer border border-white/10"
                      title="Chọn ảnh khác"
                      aria-label="Chọn ảnh khác"
                    >
                      <Camera className="h-3 w-3 text-emerald-300" />
                      <span className="hidden sm:inline">Đổi ảnh</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleReset}
                      disabled={isLoading}
                      className="flex h-6 w-6 items-center justify-center rounded-full bg-black/75 hover:bg-red-600/90 text-white transition-all shadow-xs cursor-pointer border border-white/10"
                      title="Hủy bỏ ảnh này"
                      aria-label="Hủy bỏ ảnh này"
                    >
                      <RotateCcw className="h-3 w-3" />
                    </button>
                  </div>

                  {/* Nhãn báo ảnh đã sẵn sàng góc trái */}
                  <div className="absolute top-2 left-2 z-10 hidden sm:flex items-center gap-1.5 rounded-full bg-black/75 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-sm border border-white/10">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Sẵn sàng</span>
                  </div>

                  {/* Hiệu ứng phân tích của Lavi (Overlay khi đang khám) */}
                  {isLoading && (
                    <div className="absolute inset-0 z-30 bg-black/75 backdrop-blur-sm flex flex-col items-center justify-center p-4 text-center animate-in fade-in-0 duration-200">
                      <div className="relative flex items-center justify-center mb-3">
                        <div className="absolute h-22 w-22 rounded-full bg-primary/30 blur-md animate-pulse" />
                        <div className="relative h-18 w-18 rounded-full bg-white dark:bg-card border-3 border-primary shadow-2xl flex items-center justify-center overflow-hidden p-1.5 ring-4 ring-primary/20">
                          <LaviScanVideo size="sm" />
                        </div>
                      </div>
                      <div className="bg-card/95 text-foreground border border-border px-4 py-2.5 rounded-2xl shadow-xl max-w-xs space-y-1">
                        <div className="flex items-center justify-center gap-2">
                          <span className="relative flex h-2.5 w-2.5">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75" />
                            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-primary" />
                          </span>
                          <p className="text-sm font-bold text-foreground">
                            Lavi đang soi kính hiển vi...
                          </p>
                        </div>
                        <p className="text-xs text-muted-foreground font-medium">
                          Đang khoanh vùng vết bệnh & chuẩn bị phác đồ điều trị
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Cảnh báo lỗi nếu có */}
                  {errorMessage && (
                    <div className="absolute top-11 inset-x-2.5 z-20">
                      <Alert variant="destructive" className="py-2 text-xs bg-destructive/95 text-white border-none shadow-lg">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        <AlertDescription className="text-xs">{errorMessage}</AlertDescription>
                      </Alert>
                    </div>
                  )}

                  {/* CỤM ĐIỀU KHIỂN DƯỚI: MASCOT LAVI NHẮC NHỞ + THANH NHẬP MÔ TẢ */}
                  <div className="absolute bottom-2.5 inset-x-2 sm:inset-x-2.5 z-20 flex flex-col gap-1.5 pointer-events-auto">
                    {/* Bong bóng lời thoại truyện tranh của Mascot Lavi */}
                    <div className="hidden sm:flex items-end gap-2 drop-shadow-md">
                      <div className="relative shrink-0">
                        <img
                          src={laviConfusedImg}
                          alt="Lavi suy nghĩ"
                          className="w-10 h-10 sm:w-11 sm:h-11 object-contain drop-shadow-[0_4px_8px_rgba(0,0,0,0.6)] select-none"
                        />
                      </div>
                      <div className="relative rounded-2xl rounded-bl-2xs bg-white dark:bg-neutral-900 text-foreground px-3 py-1.5 shadow-xl border border-primary/40 max-w-[280px] sm:max-w-[340px]">
                        <span className="text-[10px] font-bold text-primary block leading-tight">💬 Lavi mách nhỏ:</span>
                        <span className="text-[11px] font-medium text-foreground leading-snug block">Chọn đúng cây giúp Lavi đoán chuẩn hơn.</span>
                      </div>
                    </div>

                    {/* UAT 22/12: chọn cây + nút khám. Bỏ ô ghi chú: muốn hỏi thì gửi chuyên gia, ở đó có ô viết. */}
                    <div className="p-2.5 rounded-xl bg-card border border-border shadow-xl flex flex-col sm:flex-row items-stretch sm:items-end gap-2">
                      <PlantPicker
                        id="plant-picker"
                        value={plant}
                        onChange={(v) => {
                          setPlant(v);
                          setPlantMissing(false);
                        }}
                        disabled={isLoading}
                        missing={plantMissing}
                        className="sm:flex-1"
                      />

                      <Button
                        type="button"
                        onClick={() => void handleDiagnose()}
                        disabled={isLoading}
                        className="w-full sm:w-auto bg-primary hover:bg-primary-hover text-white text-sm font-semibold px-4 h-11 shrink-0 shadow-sm cursor-pointer"
                      >
                        {isLoading ? (
                          <div className="flex items-center gap-1.5">
                            <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                            <span>Đang khám...</span>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <Sparkles className="h-4 w-4" />
                            <span>Xem bệnh ngay</span>
                          </div>
                        )}
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* 3 KHỐI TỔNG QUAN VƯỜN CHO NGƯỜI ĐÃ ĐĂNG NHẬP (TASK-73 Phần 1) */}
      {isAuthenticated && <HomeGardenSummary />}

      {/* CÁC KHỐI THÔNG TIN BỔ TRỢ */}
      <div className="space-y-10 pt-2">
        {/* 1. QUY TRÌNH KHÁM LÁ 3 BƯỚC */}
        <section className="space-y-4">
          <div className="text-center space-y-1">
            <span className="text-xs font-bold uppercase tracking-wider text-primary">
              Quy trình đơn giản & chuẩn xác
            </span>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
              3 bước khám bệnh cây trồng thông minh
            </h2>
            <p className="text-xs sm:text-sm text-muted-foreground max-w-xl mx-auto">
              Chỉ mất vài giây để nhận diện chính xác bệnh hại và tiếp cận ngay phác đồ điều trị chuẩn
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="group relative overflow-hidden rounded-2xl border border-primary/20 bg-linear-to-b from-card via-card to-emerald-500/5 p-5 shadow-2xs hover:shadow-md hover:-translate-y-1 transition-all duration-300">
              <div className="flex items-center justify-between mb-3.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-linear-to-br from-emerald-600 to-emerald-700 text-white font-bold text-xs shadow-xs">
                  01
                </span>
                <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-600 transition-transform group-hover:scale-110">
                  <Camera className="h-5 w-5" />
                </div>
              </div>
              <div className="space-y-1.5">
                <h3 className="font-bold text-sm text-foreground group-hover:text-primary transition-colors">
                  Chụp hoặc tải ảnh lá cây
                </h3>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  Chụp cận cảnh mặt lá có biểu hiện bệnh ở khoảng cách 15–20cm, đủ ánh sáng và lá chiếm ≥ 70% khung hình.
                </p>
              </div>
            </div>

            <div className="group relative overflow-hidden rounded-2xl border border-teal-500/20 bg-linear-to-b from-card via-card to-teal-500/5 p-5 shadow-2xs hover:shadow-md hover:-translate-y-1 transition-all duration-300">
              <div className="flex items-center justify-between mb-3.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-linear-to-br from-teal-600 to-teal-700 text-white font-bold text-xs shadow-xs">
                  02
                </span>
                <div className="p-2 rounded-xl bg-teal-500/10 text-teal-600 transition-transform group-hover:scale-110">
                  <Zap className="h-5 w-5" />
                </div>
              </div>
              <div className="space-y-1.5">
                <h3 className="font-bold text-sm text-foreground group-hover:text-teal-700 dark:group-hover:text-teal-300 transition-colors">
                  Máy xem ảnh, tô màu chỗ nghi bệnh
                </h3>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  Máy đối chiếu ảnh lá với 38 nhóm ảnh (26 bệnh và lá khỏe của 14 cây trồng), rồi tô màu chỗ nghi bị bệnh, chỉ mất khoảng 1–2 giây.
                </p>
              </div>
            </div>

            <div className="group relative overflow-hidden rounded-2xl border border-emerald-500/20 bg-linear-to-b from-card via-card to-brand-mint-soft/30 p-5 shadow-2xs hover:shadow-md hover:-translate-y-1 transition-all duration-300">
              <div className="flex items-center justify-between mb-3.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-linear-to-br from-primary to-emerald-800 text-white font-bold text-xs shadow-xs">
                  03
                </span>
                <div className="p-2 rounded-xl bg-primary/10 text-primary transition-transform group-hover:scale-110">
                  <Sprout className="h-5 w-5" />
                </div>
              </div>
              <div className="space-y-1.5">
                <h3 className="font-bold text-sm text-foreground group-hover:text-primary transition-colors">
                  Biết cách chữa, hỏi thêm khi cần
                </h3>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  Xem cách chăm cây, thuốc sinh học và thuốc hóa học được phép dùng, rồi hỏi thêm Trợ lý Lavi bất cứ lúc nào.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* 2. 14 LOÀI CÂY TRỒNG ĐƯỢC HỖ TRỢ */}
        <section className="relative overflow-hidden rounded-3xl border border-primary/20 bg-linear-to-b from-card via-brand-mint-soft/20 to-card p-6 sm:p-7 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
            <div>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-bold border border-primary/20 mb-2">
                <Leaf className="h-3.5 w-3.5" /> Thư viện nông sản Việt Nam
              </span>
              <h2 className="text-lg sm:text-xl font-bold text-foreground">
                14 loại cây Lavi nhận ra được
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Máy đã học từ hơn 54.000 ảnh lá bệnh và lá khỏe. Bấm vào từng cây để xem bài trong Sổ tay.
              </p>
            </div>
            <Button asChild variant="outline" size="sm" className="h-9 px-4 text-xs font-semibold shrink-0 self-start sm:self-auto border-primary/30 hover:bg-primary/10 hover:text-primary transition-all">
              <Link to="/handbook">
                Xem Sổ tay bệnh cây <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-7 gap-3">
            {SUPPORTED_CROPS.map((crop) => (
              <Link
                key={crop.name}
                to={`/handbook?plant=${encodeURIComponent(crop.name)}`}
                className="group relative flex flex-col items-center justify-center p-3.5 rounded-2xl border border-border/80 bg-card hover:bg-linear-to-b hover:from-card hover:to-primary/5 hover:border-primary/50 hover:shadow-md hover:-translate-y-1 transition-all duration-300 text-center"
              >
                <div className={cn("flex h-11 w-11 items-center justify-center rounded-2xl shadow-2xs mb-2 text-2xl transition-transform duration-300 group-hover:scale-115 group-hover:rotate-3", crop.color)}>
                  {crop.icon}
                </div>
                <span className="font-bold text-xs text-foreground group-hover:text-primary transition-colors line-clamp-1">
                  {crop.name}
                </span>
                <span className="text-xs text-muted-foreground mt-1 px-2 py-0.5 rounded-full bg-secondary/80 font-medium group-hover:bg-primary/10 group-hover:text-primary transition-colors">
                  {crop.desc}
                </span>
              </Link>
            ))}
          </div>
        </section>

        {/* 3. MẸO CHỤP ẢNH & CAM KẾT AN TOÀN NÔNG NGHIỆP */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="relative overflow-hidden rounded-2xl border border-amber-500/30 bg-linear-to-br from-amber-500/5 via-card to-amber-500/10 p-6 shadow-xs hover:shadow-md transition-shadow">
            <div className="absolute top-0 left-0 right-0 h-1 bg-linear-to-r from-amber-400 via-amber-500 to-amber-300" />
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 rounded-xl bg-amber-500/15 text-amber-600 shadow-2xs">
                <Lightbulb className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-bold text-foreground">
                Mẹo chụp ảnh chẩn đoán chuẩn xác
              </h3>
            </div>
            <div className="space-y-3 text-sm text-muted-foreground">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Chụp khoảng cách <strong className="font-semibold text-foreground bg-amber-500/10 px-1 py-0.5 rounded text-amber-800 dark:text-amber-300">15–20cm</strong>, giữ diện tích lá chiếm từ <strong className="font-semibold text-foreground bg-amber-500/10 px-1 py-0.5 rounded text-amber-800 dark:text-amber-300">≥ 70%</strong> khung hình.
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Ưu tiên chọn mặt lá có biểu hiện <strong className="font-semibold text-foreground">đốm bệnh, vết thán thư hoặc vết cháy</strong> rõ nét nhất dưới ánh sáng tự nhiên.
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Ảnh có nhiều đất, cỏ xung quanh thì bấm nút <strong className="font-semibold text-foreground bg-amber-500/10 px-1 py-0.5 rounded text-amber-800 dark:text-amber-300">Cắt ảnh</strong> để bỏ bớt, máy nhìn lá rõ hơn.
                </span>
              </div>
            </div>
          </div>

          <div className="relative overflow-hidden rounded-2xl border border-primary/30 bg-linear-to-br from-primary/5 via-card to-brand-mint-soft/40 p-6 shadow-xs hover:shadow-md transition-shadow">
            <div className="absolute top-0 left-0 right-0 h-1 bg-linear-to-r from-emerald-500 via-teal-500 to-brand-mint" />
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 rounded-xl bg-primary/15 text-primary shadow-2xs">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-bold text-foreground">
                Cam kết An toàn Nông nghiệp Lavitree
              </h3>
            </div>
            <div className="space-y-3 text-sm text-muted-foreground">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-4 w-4 text-status-ok shrink-0 mt-0.5" />
                <span>
                  <strong className="font-semibold text-foreground">Không bán thuốc cấm</strong>: cửa hàng chỉ bán thuốc có trong danh mục thuốc bảo vệ thực vật được Nhà nước cho phép.
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-4 w-4 text-status-ok shrink-0 mt-0.5" />
                <span>
                  <strong className="font-semibold text-foreground">Thời gian cách ly</strong> (số ngày phải chờ sau khi phun mới được hái) minh bạch, bắt buộc cho mọi thuốc sinh học & hóa học để bảo đảm vệ sinh an toàn thực phẩm.
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-4 w-4 text-status-ok shrink-0 mt-0.5" />
                <span>
                  <strong className="font-semibold text-foreground">Trợ lý Lavi</strong> trả lời cả ngày lẫn đêm, giải đáp thắc mắc và hướng dẫn chi tiết quy trình bón phân/phun thuốc.
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* POPUP GIẢI THÍCH GRAD-CAM TỪ ICON BÓNG ĐÈN */}
      <Dialog open={isGradcamInfoOpen} onOpenChange={setIsGradcamInfoOpen}>
        <DialogContent className="max-w-md p-5 sm:p-6 bg-card border-border shadow-xl">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 border border-amber-500/30 shrink-0">
                <Lightbulb className="h-5 w-5 fill-amber-500/20" />
              </div>
              <div className="text-left">
                <DialogTitle className="text-base font-bold text-foreground">
                  Cách Lavi phát hiện bệnh trên lá
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground">
                  Ý nghĩa các vùng màu sắc giúp bà con dễ dàng nhận biết vết bệnh
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="space-y-3 pt-2 text-xs text-muted-foreground leading-relaxed">
            <div className="rounded-xl bg-muted/60 p-3.5 border border-border/70 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <span className="inline-block w-2.5 h-2.5 rounded-full bg-red-500 shrink-0 mt-1 shadow-xs" />
                <p>
                  <strong className="text-foreground">Màu đỏ, vàng cam:</strong> chỗ máy dựa vào nhiều nhất để đoán bệnh. Máy chỉ tô chỗ nổi bật nhất, không tô hết mọi đốm bệnh.
                </p>
              </div>
              <div className="flex items-start gap-2.5">
                <span className="inline-block w-2.5 h-2.5 rounded-full bg-blue-500 shrink-0 mt-1 shadow-xs" />
                <p>
                  <strong className="text-foreground">Màu xanh dương:</strong> chỗ máy ít dựa vào. Chưa chắc chỗ đó lành, bạn vẫn nên nhìn kỹ lá thật.
                </p>
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground text-center font-medium">
              👉 Bà con dùng ngón tay hoặc chuột kéo thanh trượt giữa ảnh qua lại để so sánh lá thật và vùng khoanh bệnh nhé!
            </p>
          </div>
        </DialogContent>
      </Dialog>

      {/* POPUP CẮT & CĂN CHỈNH ẢNH LÁ (LeafCropper Modal) */}
      <Dialog
        open={isCropping && !!originalFile}
        onOpenChange={(open) => {
          if (!open) {
            setIsCropping(false);
            if (!previewUrl) {
              setOriginalFile(null);
            }
          }
        }}
      >
        <DialogContent className="max-w-2xl max-h-[92vh] flex flex-col p-4 sm:p-6 bg-card border-border shadow-2xl overflow-hidden">
          <DialogHeader className="pb-2">
            <DialogTitle className="text-base sm:text-lg font-bold flex items-center gap-2 text-foreground">
              <Crop className="h-4.5 w-4.5 text-primary" />
              Cắt ảnh cho lá rõ hơn
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Kéo các cạnh hoặc góc của khung để giữ lại phần lá có bệnh, rồi bấm nút xác nhận.
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto py-1">
            {originalFile && (
              <LeafCropper
                file={originalFile}
                onConfirm={handleCropConfirm}
                onChooseAnother={() => fileInputRef.current?.click()}
              />
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* KHỐI 2: POPUP KẾT QUẢ CHẨN ĐOÁN (Modal Dialog kèm nút quay lại) */}
      <Dialog
        open={!!diagnoseData}
        onOpenChange={(open) => {
          if (!open) handleReset();
        }}
      >
        <DialogContent
          className="w-[calc(100%-1.5rem)] sm:w-full max-w-6xl max-h-[94dvh] flex flex-col p-0 overflow-hidden bg-card border-border shadow-2xl"
          // UAT2-9: bấm lỡ ra vùng tối không đóng mất kết quả; muốn đóng thì bấm nút X hoặc "Khám ảnh khác"
          onInteractOutside={(e) => e.preventDefault()}
        >
          {/* Header popup cố định */}
          <DialogHeader className="px-5 pr-12 sm:pr-14 py-3.5 border-b border-border bg-muted/40 shrink-0 flex flex-row flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-48 space-y-0.5 text-left">
              <DialogTitle className="text-base sm:text-lg font-bold text-foreground flex items-center gap-2">
                <Sparkles className="h-4.5 w-4.5 text-primary shrink-0" />
                <span>Kết quả chẩn đoán bệnh lá cây</span>
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                Lavi xem ảnh lá giúp bạn
              </DialogDescription>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleReset}
              className="gap-1.5 h-8.5 text-xs font-semibold bg-card border-border hover:bg-muted shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5 text-primary" />
              <span>Quay lại để tải ảnh khác</span>
            </Button>
          </DialogHeader>

          {/* Vùng nội dung cuộn */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
            {diagnoseData && (
              <>
                {/* 1. Ảnh ngoại lai: câu miễn trừ và nút đọc đứng riêng; ca khác nằm gọn trong phần đầu kết quả */}
                {diagnoseData.is_ood && (
                  <>
                    <div className="flex items-center gap-2 rounded-xl bg-secondary/80 px-4 py-2.5 text-xs text-muted-foreground border border-border">
                      <Info className="h-4 w-4 shrink-0 text-primary" />
                      <p className="font-medium">{DIAGNOSIS_DISCLAIMER}</p>
                    </div>
                    {buildDiagnosisSpeech(diagnoseData, healthyBanner) && (
                      <ReadAloudButton text={buildDiagnosisSpeech(diagnoseData, healthyBanner)} />
                    )}
                  </>
                )}

                {/* 2. Ảnh ngoại lai vẫn cần nhãn trạng thái ở đầu; ca khác đưa nhãn và độ tin cậy xuống dưới ảnh như trang Lịch sử (UAT 21/12) */}
                {diagnoseData.is_ood && (
                  <div className="flex flex-wrap items-center gap-3 p-4 rounded-xl border border-border bg-card shadow-xs">
                    <ResultStatusBadge isOod isUncertain={diagnoseData.is_uncertain} size="md" />
                  </div>
                )}

                {/* TRƯỜNG HỢP ẢNH NGOẠI LAI (is_ood = true): CHỈ cảnh báo + nút chụp lại */}
                {diagnoseData.is_ood ? (
                  <Card className="border-border bg-card shadow-sm p-8 text-center space-y-5">
                    <div className="relative mx-auto flex items-center justify-center">
                      <div className="absolute inset-0 rounded-full bg-status-ood-bg/50 blur-xl scale-75" />
                      <img
                        src={laviConfusedImg}
                        alt="Lavi bối rối chưa nhận diện được lá"
                        className="relative w-36 h-36 object-contain mx-auto drop-shadow-md select-none"
                      />
                    </div>
                    <div className="space-y-2 max-w-lg mx-auto">
                      <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-status-ood-bg text-status-ood text-xs font-bold">
                        <AlertTriangle className="h-3.5 w-3.5" /> Không nhận diện được lá cây trồng
                      </div>
                      <h3 className="text-xl font-bold text-foreground">
                        Lavi chưa nhìn rõ lá cây trên ảnh này rồi!
                      </h3>
                      <p className="text-sm text-muted-foreground leading-relaxed">
                        {diagnoseData.warning ||
                          'Ảnh có thể bị mờ, góc chụp quá xa hoặc chụp nhầm vật thể lạ. Bà con đưa camera cách mặt lá khoảng 15–20cm, lấy nét rõ vào vết bệnh và chụp lại giúp Lavi nhé!'}
                      </p>
                    </div>

                    <div className="pt-2">
                      <Button
                        type="button"
                        onClick={handleReset}
                        className="bg-primary hover:bg-primary-hover text-white text-xs font-semibold px-6 h-10 shadow-sm"
                      >
                        <Camera className="h-4 w-4 mr-2" /> Chụp lại trong khung ngắm 15–20cm
                      </Button>
                    </div>
                  </Card>
                ) : (
                  /* TRƯỜNG HỢP IN-DISTRIBUTION (Ảnh nhận diện hợp lệ) */
                  <div className="space-y-6">
                    {/* 3. TÊN BỆNH + CÂY, rồi 2 cột như trang Lịch sử (UAT 21/12: popup cũ hẹp và lặp chữ) */}
                    {diagnoseData.result && (
                      <ResultHeader
                        plantName={diagnoseData.result.plant_name}
                        severity={limitedPlant ? null : severityLabel(diagnoseData.result.severity_level, diagnoseData.is_ood, diagnoseData.is_uncertain, healthyBanner)}
                        title={resultTitle(diagnoseData.result.disease_name, diagnoseData.is_uncertain, diagnoseData.result.class_code)}
                        status={
                          <ResultConfidence
                            isOod={diagnoseData.is_ood}
                            isUncertain={diagnoseData.is_uncertain}
                            confusionGroup={diagnoseData.result.confusion_group}
                            confidence={diagnoseData.result.confidence}
                            plantScope={plantNameOf(diagnoseData.plant_hint)}
                            classCode={diagnoseData.result.class_code}
                          />
                        }
                        actions={buildDiagnosisSpeech(diagnoseData, healthyBanner) ? <ReadAloudButton text={buildDiagnosisSpeech(diagnoseData, healthyBanner)} /> : null}
                      >
                        {!diagnoseData.is_ood && (
                          <PlantRecheck
                            classCode={diagnoseData.result.class_code}
                            plantHint={diagnoseData.plant_hint}
                            autoPlantName={diagnoseData.auto_plant_name}
                            disabled={isLoading || !selectedFile}
                            onRecheck={(key) => void handleDiagnose(key)}
                          />
                        )}
                      </ResultHeader>
                    )}

                    <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] items-start">
                      {/* Cột trái: ảnh, mức chắc của máy, bệnh khác máy nghĩ tới, gắn kế hoạch */}
                      <div className="min-w-0 space-y-4">
                        {diagnoseData.result && (
                          <>
                            <ImageCompare
                              originalUrl={displayOriginalImage}
                              gradcamUrl={displayGradcamImage}
                              altText={diagnoseData.result.disease_name}
                              healthy={healthyBanner !== null}
                            />
                            {diagnoseData.plant_hint && diagnoseData.plant_scores && diagnoseData.plant_scores.length > 0 ? (
                              <PlantDoubtCard
                                chosen={diagnoseData.plant_hint}
                                scores={diagnoseData.plant_scores}
                                disabled={isLoading || !selectedFile}
                                onRecheck={(key) => void handleDiagnose(key)}
                              />
                            ) : diagnoseData.warning && (healthyBanner !== 'maybe_healthy' || diagnoseData.plant_doubt) && (
                              <p className="mt-3 rounded-xl border border-status-confusion/30 bg-status-confusion-bg/30 p-3 text-xs text-foreground">
                                {/* UAT2-5: kết quả đã đủ chắc thì đây chỉ là mẹo cho lần sau, không phải bảo chụp lại */}
                                {status === 'reference' ? `Mẹo cho lần chụp sau: ${diagnoseData.warning}` : diagnoseData.warning}
                              </p>
                            )}
                            <LimitedPlantNote classCode={diagnoseData.result.class_code} />
                            {!compareOnRight && diseaseCompare}

                            {/* Mẹo chụp ảnh nếu có */}
                            {diagnoseData.result.warning && diagnoseData.result.warning !== diagnoseData.warning && (
                              <div className="rounded-xl border border-status-confusion/30 bg-status-confusion-bg/30 p-3.5 text-xs text-foreground space-y-1">
                                <span className="font-semibold text-status-confusion flex items-center gap-1">
                                  <HelpCircle className="h-3.5 w-3.5" /> Khuyến nghị góc máy:
                                </span>
                                <p className="text-muted-foreground leading-relaxed">
                                  {diagnoseData.result.warning}
                                </p>
                              </div>
                            )}

                            {/* Gợi ý cho Guest */}
                            {!isAuthenticated && (
                              <div className="rounded-xl border border-primary/20 bg-brand-mint-soft/50 p-4 text-xs space-y-2">
                                <span className="font-semibold text-primary block">
                                  📌 Bạn đang khám dưới quyền Khách vãng lai
                                </span>
                                <p className="text-muted-foreground leading-relaxed">
                                  Kết quả này chỉ lưu trong phiên duyệt hiện tại. Đăng nhập để tự động lưu lịch sử khám và theo dõi bệnh của cây.
                                </p>
                                <Link
                                  to={`/login?next=${encodeURIComponent('/')}`}
                                  className="inline-flex items-center gap-1 font-semibold text-primary hover:underline pt-1"
                                >
                                  <LogIn className="h-3.5 w-3.5" /> Đăng nhập ngay
                                </Link>
                              </div>
                            )}
                          </>
                        )}
                        {/* TASK-73 Phần 2: Gắn ca khám vào kế hoạch & chọn tình trạng hồi phục */}
                        {isAuthenticated && !diagnoseData.is_ood && diagnoseData.diagnosis_id && diagnoseData.result && (
                          <RecoveryLinkCard
                            diagnosisId={diagnoseData.diagnosis_id}
                            plantName={diagnoseData.result.plant_name}
                            classCode={diagnoseData.result.class_code}
                            carePlanId={diagnoseData.care_plan_id}
                            carePlanTitle={diagnoseData.care_plan_title}
                            carePlanWarning={diagnoseData.care_plan_warning}
                            carePlanMismatch={diagnoseData.care_plan_mismatch}
                            recoveryStatus={diagnoseData.recovery_status}
                            onDismissMismatch={() =>
                              setDiagnoseData((prev) => (prev ? { ...prev, care_plan_mismatch: null } : prev))
                            }
                            onUpdated={(next) =>
                              setDiagnoseData((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      care_plan_id: next.care_plan_id,
                                      care_plan_title: next.care_plan_title,
                                      care_plan_warning: null,
                                      care_plan_mismatch: null,
                                      recovery_status: next.recovery_status,
                                    }
                                  : prev
                              )
                            }
                          />
                        )}
                      </div>

                      {/* Cột phải: việc cần làm */}
                      <div className="min-w-0 space-y-6">
                        {/* Cây khỏe / có thể khỏe: thẻ gọn đầu cột phải (UAT 22/12: trước là băng to đầu trang, đẩy kết quả xuống) */}
                        {healthyBanner === 'maybe_healthy' && !limitedPlant && !diagnoseData.plant_doubt && (
                          <Card className="border-status-uncertain/40 bg-status-uncertain-bg/30 shadow-xs overflow-hidden">
                            <div className="p-4 flex items-center gap-4">
                              <img
                                src={laviConfusedImg}
                                alt="Lavi chưa chắc chắn"
                                className="w-20 h-20 object-contain drop-shadow-md select-none shrink-0"
                              />
                              <div className="space-y-2">
                                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-status-uncertain/20 text-status-uncertain text-xs font-bold">
                                  <HelpCircle className="h-4 w-4" /> Chưa chắc chắn
                                </div>
                                <h3 className="text-base sm:text-lg font-extrabold text-foreground tracking-tight">
                                  Có thể khỏe mạnh, nhưng chưa chắc chắn – nên chụp lại
                                </h3>
                                <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                                  Mô hình nghiêng về cây khỏe nhưng độ tin cậy còn thấp. Bà con chụp lại cận cảnh một phiến lá, đủ ánh sáng; nếu lá có đốm, vàng hay héo thì nên nhờ chuyên gia xem.
                                </p>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={handleReset}
                                  className="text-xs border-border h-8 mt-1"
                                >
                                  <RotateCcw className="h-3 w-3 mr-1" /> Chụp lại / khám ảnh khác
                                </Button>
                              </div>
                            </div>
                          </Card>
                        )}
                        {healthyBanner === 'healthy' && !limitedPlant && (
                          <Card className="border-status-ok/40 bg-status-ok-bg/30 shadow-xs overflow-hidden">
                            <div className="p-4 flex items-center gap-4">
                              <div className="relative shrink-0">
                                <div className="absolute inset-0 rounded-full bg-status-ok/20 blur-xl scale-90" />
                                <img
                                  src={laviHealthyImg}
                                  alt="Lavi chúc mừng cây khỏe mạnh"
                                  className="relative w-20 h-20 object-contain drop-shadow-md select-none"
                                />
                              </div>
                              <div className="space-y-2">
                                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-status-ok/20 text-status-ok text-xs font-bold">
                                  <CheckCircle2 className="h-4 w-4" /> Lá trong ảnh khỏe
                                </div>
                                <h3 className="text-base sm:text-lg font-extrabold text-foreground tracking-tight">
                                  Tuyệt vời! Không phát hiện dấu hiệu bệnh hại trên phiến lá
                                </h3>
                                <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                                  Lá trong ảnh xanh đều, không thấy đốm hay vết của bệnh do nấm, vi khuẩn hay virus. Bà con hãy tiếp tục duy trì chế độ chăm sóc và tưới tiêu hợp lý nhé!
                                </p>
                              </div>
                            </div>
                          </Card>
                        )}

                        {askPlants && (
                          <WhichPlantCard
                            plants={askPlants}
                            disabled={isLoading || !selectedFile}
                            onPick={(key) => void handleDiagnose(key)}
                          />
                        )}

                        {/* B3: hỏi ngày hái trước phác đồ để thuốc hóa học theo đúng thời gian cách ly */}
                        {!diagnoseData.is_ood &&
                          ((diagnoseData.recommended_products?.length ?? 0) > 0 ||
                            (diagnoseData.treatment_guidelines ?? []).some(st => !!st.isolation_days)) && (
                            <HarvestQuestion
                              storageKey={diagnoseData.diagnosis_id || 'khach'}
                              plantName={diagnoseData.result?.plant_name || ''}
                              preferredPlanId={diagnoseData.care_plan_id}
                              isAuthenticated={isAuthenticated}
                              value={harvestChoice}
                              onChange={setHarvestChoice}
                            />
                          )}

                        {/* 5. PHÁC ĐỒ XỬ LÝ CHUẨN IPM CÙNG BÁC SĨ LAVI */}
                        {diagnoseData.treatment_guidelines && diagnoseData.treatment_guidelines.length > 0 && (
                          <Card className="border-border bg-card shadow-xs overflow-hidden">
                            {/* UAT 21/12: bỏ khung giới thiệu phác đồ (dài, trang Lịch sử không có); vào thẳng các bước */}
                            <div className="p-5 md:p-6">
                              <TreatmentSteps
                                steps={diagnoseData.treatment_guidelines}
                                classCode={diagnoseData.result?.class_code}
                                harvestDays={harvestChoice ? harvestChoice.days : undefined}
                              />
                            </div>
                          </Card>
                        )}

                        {/* 5b. Bệnh chưa có bài Sổ tay: nói thật, không hiện việc chung không nguồn (UAT 21/12) */}
                        {(diagnoseData.treatment_guidelines ?? []).length === 0 && !diagnoseData.is_ood && !healthyBanner && (
                          <NoTreatmentGuide uncertain={diagnoseData.is_uncertain} />
                        )}

                        {/* Chưa chắc bệnh thì cột phải trống: đặt phần so ảnh ở đây cho trang khỏi dài (góp ý 25/12) */}
                        {compareOnRight && diseaseCompare}

                        {/* 6. VẬT TƯ & THUỐC BVTV GỢI Ý (không có thuốc thì không để khung trắng rỗng) */}
                        {(diagnoseData.recommended_products?.length ?? 0) > 0 && (
                          <Card className="border-border bg-card shadow-xs p-5 md:p-6">
                            <RecommendedProducts
                              products={diagnoseData.recommended_products}
                              classCode={diagnoseData.result?.class_code}
                              harvestDays={harvestChoice ? harvestChoice.days : undefined}
                            />
                          </Card>
                        )}

                        {/* 7. NGUỒN KIỂM CHỨNG ĐỐI CHỨNG */}
                        {diagnoseData.verified_sources && diagnoseData.verified_sources.length > 0 && (
                          <Card className="border-border bg-card shadow-xs p-5 md:p-6">
                            <VerifiedSourcesList sources={diagnoseData.verified_sources} />
                          </Card>
                        )}
                      </div>
                    </div>

                    {/* 8. HÀNH ĐỘNG TIẾP THEO (HỎI TRỢ LÝ / KHÁM ẢNH KHÁC / THẨM ĐỊNH) */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleReset}
                        className="border-border text-xs h-10 px-4"
                      >
                        {diagnoseData.is_uncertain ? (
                          <>
                            <Camera className="h-3.5 w-3.5 mr-1.5" /> Chụp lại
                          </>
                        ) : (
                          <>
                            <RotateCcw className="h-3.5 w-3.5 mr-1.5" /> Khám ảnh khác
                          </>
                        )}
                      </Button>

                      <div className="flex flex-wrap items-center gap-2">
                        {/* Luôn có nút này: máy chắc vẫn có thể sai, và câu nhắc "dễ nhầm" hay "Sổ tay chưa có cách xử lý" đều bảo bấm vào đây */}
                        <Button
                          type="button"
                          variant="outline"
                          onClick={handleExpertReview}
                          disabled={expertSent}
                          className="border-primary/40 text-primary hover:bg-primary/5 text-xs font-semibold h-10 px-4"
                        >
                          <UserCheck className="h-3.5 w-3.5 mr-1.5" />
                          {expertSent ? 'Đã gửi cho chuyên gia' : 'Nhờ chuyên gia thẩm định'}
                        </Button>

                        {/* Chưa chắc bệnh thì không mở Lavi với bệnh đang đoán, kẻo Lavi trả lời cách chữa của bệnh sai */}
                        {!diagnoseData.is_uncertain && (
                          <Button
                            type="button"
                            onClick={() => navigate(planUrl ?? laviChatPath())}
                            className="bg-primary hover:bg-primary-hover text-white text-xs font-semibold h-10 px-5 shadow-xs"
                          >
                            {planUrl ? <CalendarPlus className="h-3.5 w-3.5 mr-1.5" /> : <MessageSquare className="h-3.5 w-3.5 mr-1.5" />}
                            {planUrl ? 'Lập kế hoạch' : 'Hỏi Trợ lý Lavi về ca bệnh này'}
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <UnsupportedPlantDialog
        open={unsupportedOpen}
        onOpenChange={setUnsupportedOpen}
        image={selectedFile}
        previewUrl={previewUrl}
        isAuthenticated={isAuthenticated}
      />

      <ExpertRequestDialog
        open={expertOpen}
        onOpenChange={setExpertOpen}
        diagnosisId={diagnoseData?.diagnosis_id}
        isAuthenticated={isAuthenticated}
        onSent={() => setExpertSent(true)}
      />
    </div>
  );
};

export default DiagnosePage;
