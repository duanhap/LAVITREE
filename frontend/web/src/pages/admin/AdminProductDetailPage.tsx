import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useParams, useSearchParams, useNavigate, Link } from 'react-router-dom';
import {
  ArrowLeft,
  Package,
  Sparkles,
  Save,
  RotateCcw,
  RefreshCw,
  AlertTriangle,
  Code2,
  Copy,
  Pencil,
  ExternalLink,
  CheckCircle2,
  XCircle,
  Tag,
  Clock,
  Archive,
  FileText,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/common/EmptyState';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { ProductFormFields, type ProductFormData } from '@/features/admin/components/ProductFormFields';
import { setBannedTerms, isIngredientBanned } from '@/features/admin/lib/guardrails';
import { DiseaseEvidenceList } from '@/features/products/components/DiseaseEvidenceList';
import type { SaveDiseaseRulePayload } from '@/features/products/components/DiseaseUsageRule';
import {
  getProduct,
  getProductEvidence,
  unlinkProductSuggestion,
  setProductDiseases,
  updateProduct,
  getUsageRules,
  createUsageRule,
  updateUsageRule,
  setPackageDose,
  deleteUsageRule,
} from '@/features/products/api';
import { groupProductEvidence, isHealthyClass } from '@/features/products/groupEvidence';
import type {
  ProductDetailResponse,
  ProductEvidenceItem,
  GroupedDiseaseRow,
  ProductUsageRuleItem,
} from '@/features/products/types';
import {
  splitDescriptionDosage,
  emptyUsageProfile,
  type UsageProfile,
} from '@/features/admin/lib/usage-profile';
import { PackageDoseCard } from '@/features/products/components/PackageDoseCard';
import {
  buildGoogleQueries,
  buildProductResearchPrompt,
  kindFromMedicineType,
  parseProductResearchJson,
  type ResearchEvidence,
  type ResearchDisease,
} from '@/features/admin/lib/product-research';
import { useDiseaseOptions } from '@/features/admin/hooks';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import { useAuth } from '@/context/AuthContext';
import { formatVND } from '@/lib/format';
import { safeHref } from '@/lib/utils';
import { confirmLeave, useUnsavedGuard } from '@/lib/unsavedGuard';
import { firstNumberError } from '@/features/admin/lib/productNumbers';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';

/** Máy chủ trả 409 STOCK_CHANGED khi tồn kho đã đổi từ lúc mở form; trả về số tồn mới nhất. */
function stockChangedLatest(err: unknown): number | null {
  const res = (err as { response?: { status?: number; data?: { code?: string; current_stock_quantity?: unknown } } })
    ?.response;
  if (res?.status !== 409 || res.data?.code !== 'STOCK_CHANGED') return null;
  const n = Number(res.data.current_stock_quantity);
  return Number.isFinite(n) ? n : null;
}

export const AdminProductDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { diseases } = useDiseaseOptions();

  const productId = useMemo(() => {
    const n = Number(id);
    return Number.isFinite(n) && n > 0 ? n : null;
  }, [id]);

  // Quản trị viên lo giá, tồn kho; gắn thuốc với bệnh là việc của chuyên gia (máy chủ cũng chặn)
  const { user } = useAuth();
  const canManage = user?.role === 'ADMIN';
  const queryClient = useQueryClient();
  const canLink = user?.role === 'EXPERT';
  const listPath = canManage ? '/admin/inventory' : '/admin/doses';
  // Quản trị viên vào thẳng tab Thông tin; chuyên gia vào thẳng tab Liều, tab Thông tin chỉ để xem
  const urlTab = searchParams.get('tab');
  const activeTab = canManage ? (urlTab === 'diseases' ? 'diseases' : 'info') : urlTab === 'info' ? 'info' : 'diseases';

  const [product, setProduct] = useState<ProductDetailResponse | null>(null);
  const [evidences, setEvidences] = useState<ProductEvidenceItem[]>([]);
  const [usageRules, setUsageRules] = useState<ProductUsageRuleItem[]>([]);
  const [availableDiseases, setAvailableDiseases] = useState<
    Array<{ classCode: string; diseaseName: string; plantName: string }>
  >([]);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isNotFound, setIsNotFound] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Tab 1 state: View mode vs Edit mode
  const [isEditingInfo, setIsEditingInfo] = useState<boolean>(false);

  // Form state cho Tab 1 khi ở Edit mode
  const [formData, setFormData] = useState<ProductFormData>({
    name: '',
    medicine_type: 'Hóa học',
    active_ingredient: '',
    price: 0,
    unit: 'Chai',
    stock_quantity: 0,
    phi_days: '',
    availability: 'IN_STOCK',
    description: '',
    image_url: '',
    info_source_url: '',
    is_allowed: false,
  });

  // Bản sao dữ liệu gốc để kiểm tra Dirty & Hoàn tác
  const [initialFormData, setInitialFormData] = useState<ProductFormData | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [unlinkingId, setUnlinkingId] = useState<number | null>(null);

  // Modal cảnh báo khi rời trang / đổi tab lúc form còn thay đổi
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState<boolean>(false);
  const [pendingNavigationAction, setPendingNavigationAction] = useState<(() => void) | null>(null);

  // Modal Dev AI Prompt & Nạp JSON
  const [showDevModal, setShowDevModal] = useState<boolean>(false);
  const [devAiInput, setDevAiInput] = useState<string>('');
  const [aiImageCandidates, setAiImageCandidates] = useState<string[]>([]);
  const [aiSourceLinks, setAiSourceLinks] = useState<string[]>([]);
  const [aiNotes, setAiNotes] = useState<Array<{ title: string; text: string }>>([]);

  // Phiếu liều chung của sản phẩm: bỏ bản xem plant_rules / disease_rules (chỉ đọc)
  const toPackageUsage = (u?: UsageProfile | null): UsageProfile => {
    if (!u) return emptyUsageProfile();
    const { plant_rules: _p, disease_rules: _d, ...flat } = u;
    return { ...emptyUsageProfile(), ...flat, plant_rules: null, disease_rules: null };
  };

  // Tách mô tả và liều lượng từ dosage_instruction của product
  const { description: productDescription, dosage: productDosage } = useMemo(() => {
    return splitDescriptionDosage(product?.dosage_instruction || '');
  }, [product?.dosage_instruction]);

  // Tải dữ liệu ban đầu
  const loadProductData = useCallback(async () => {
    if (!productId) {
      setIsNotFound(true);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setIsNotFound(false);
    setLoadError(null);

    try {
      const [prodRes, evRes, disRes, bannedRes, rulesRes] = await Promise.allSettled([
        getProduct(productId, true),
        getProductEvidence(productId),
        apiClient.get<any[]>('/diseases'),
        apiClient.get<{ terms?: Array<{ text: string; substance: string }> }>('/banned-substances'),
        getUsageRules(productId),
      ]);

      if (prodRes.status === 'rejected') {
        const err: any = prodRes.reason;
        if (err?.response?.status === 404) {
          setIsNotFound(true);
        } else {
          setLoadError(getErrorMessage(err));
        }
        return;
      }

      const p = prodRes.value;
      setProduct(p);

      if (evRes.status === 'fulfilled') {
        setEvidences(evRes.value);
      }

      if (rulesRes.status === 'fulfilled') {
        setUsageRules(rulesRes.value);
      }

      if (bannedRes.status === 'fulfilled' && bannedRes.value.data?.terms) {
        setBannedTerms(bannedRes.value.data.terms);
      }

      if (disRes.status === 'fulfilled' && Array.isArray(disRes.value.data)) {
        setAvailableDiseases(
          disRes.value.data.map((d: any) => ({
            classCode: d.classCode || d.class_code,
            diseaseName: d.commonNameVi || d.common_name_vi || d.classCode,
            plantName: d.plantName || d.plant_name || 'Cây trồng',
          }))
        );
      }

      const { description } = splitDescriptionDosage(p.dosage_instruction || '');

      const initialData: ProductFormData = {
        name: p.name || '',
        medicine_type: p.medicine_type || 'Hóa học',
        active_ingredient: p.active_ingredient || '',
        price: p.price ?? 0,
        unit: p.unit || 'Chai',
        stock_quantity: p.stock_quantity ?? 0,
        phi_days: p.phi_days === null || p.phi_days === undefined ? '' : p.phi_days,
        availability: p.availability || 'IN_STOCK',
        description,
        image_url: p.image_url || '',
        info_source_url: p.info_source_url || '',
        is_allowed: p.is_allowed ?? false,
        target_diseases: p.target_diseases || [],
      };

      setFormData(initialData);
      setInitialFormData(initialData);
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  }, [productId]);

  useEffect(() => {
    loadProductData();
  }, [loadProductData]);

  // Gắn, gỡ bệnh ở tab 2 thì form tab 1 phải theo, nếu không lần lưu sau sẽ trả về danh sách cũ
  useEffect(() => {
    const codes = product?.target_diseases;
    if (!codes) return;
    setFormData((prev) => ({ ...prev, target_diseases: codes }));
    setInitialFormData((prev) => (prev ? { ...prev, target_diseases: codes } : prev));
  }, [product?.target_diseases]);

  // Ghi, xóa liều hoặc đổi bệnh xong thì số việc trên menu cũng đổi theo
  useEffect(() => {
    if (canLink && product) void queryClient.invalidateQueries({ queryKey: ['admin', 'stats', 'todo'] });
  }, [canLink, product, usageRules, queryClient]);

  // So sánh xem Tab 1 có thay đổi chưa lưu không
  const isDirty = useMemo(() => {
    if (!initialFormData || !isEditingInfo) return false;
    return (
      formData.name !== initialFormData.name ||
      formData.medicine_type !== initialFormData.medicine_type ||
      formData.active_ingredient !== initialFormData.active_ingredient ||
      formData.price !== initialFormData.price ||
      formData.stock_quantity !== initialFormData.stock_quantity ||
      formData.phi_days !== initialFormData.phi_days ||
      formData.availability !== initialFormData.availability ||
      formData.description !== initialFormData.description ||
      formData.image_url !== initialFormData.image_url ||
      formData.info_source_url !== initialFormData.info_source_url ||
      formData.is_allowed !== initialFormData.is_allowed ||
      (formData.target_diseases ?? []).join() !== (initialFormData.target_diseases ?? []).join()
    );
  }, [formData, initialFormData, isEditingInfo]);

  useUnsavedGuard(isDirty);

  // Chuyển tab an toàn
  const handleSelectTab = (targetTab: 'info' | 'diseases') => {
    if (targetTab === activeTab) return;
    if (isDirty && activeTab === 'info') {
      setPendingNavigationAction(() => () => {
        setSearchParams({ tab: targetTab });
        if (initialFormData) setFormData(initialFormData);
        setIsEditingInfo(false);
      });
      setConfirmDiscardOpen(true);
      return;
    }
    setSearchParams({ tab: targetTab });
  };

  // Nút quay lại danh sách kho
  const handleBackToInventory = () => {
    if (isDirty) {
      setPendingNavigationAction(() => () => navigate(listPath));
      setConfirmDiscardOpen(true);
      return;
    }
    // Liều đang ghi dở ở tab Bệnh & Liều
    if (confirmLeave()) navigate(listPath);
  };

  // Lưu Tab 1 (PATCH /medicines/{id})
  const handleSaveTab1 = async () => {
    if (!productId || !product) return;

    if (!formData.name.trim()) {
      toast.error('Tên sản phẩm không được để trống.');
      return;
    }

    const isSupply = formData.medicine_type === 'Vật tư canh tác';
    const numberError = firstNumberError({
      price: formData.price,
      stock_quantity: formData.stock_quantity,
      phi_days: isSupply ? '' : formData.phi_days,
    });
    if (numberError || formData.price === '' || formData.stock_quantity === '') {
      toast.error(numberError ?? 'Hãy nhập giá bán và tồn kho (chưa có thì ghi 0).');
      return;
    }

    if (!isSupply && formData.phi_days === '') {
      toast.error('Thuốc hóa học/sinh học bắt buộc có thời gian cách ly (PHI).');
      return;
    }

    setIsSaving(true);
    try {
      const isBanned =
        isIngredientBanned(formData.name) ||
        (formData.medicine_type !== 'Vật tư canh tác' && isIngredientBanned(formData.active_ingredient));

      const payload: Record<string, any> = {
        name: formData.name.trim(),
        medicine_type: formData.medicine_type,
        active_ingredient:
          formData.medicine_type === 'Vật tư canh tác' ? '' : formData.active_ingredient.trim(),
        price: formData.price,
        unit: formData.unit?.trim() || 'Chai',
        phi_days: formData.medicine_type === 'Vật tư canh tác' ? null : Number(formData.phi_days),
        availability: formData.availability,
        description: formData.description.trim(),
        image_url: formData.image_url.trim(),
        info_source_url: formData.info_source_url.trim(),
        is_allowed: isBanned ? false : formData.is_allowed,
      };

      // Chỉ gửi tồn kho khi admin thật sự sửa số, kèm số cũ để máy chủ từ chối nếu vừa có đơn trừ kho
      if (initialFormData && formData.stock_quantity !== initialFormData.stock_quantity) {
        payload.stock_quantity = formData.stock_quantity;
        payload.expected_stock_quantity = initialFormData.stock_quantity;
      }

      const updated = await updateProduct(productId, payload);

      setProduct((prev) => (prev ? { ...prev, ...updated } : updated));
      setInitialFormData(formData);
      setIsEditingInfo(false);
      toast.success('Đã lưu thông tin sản phẩm thành công!');
    } catch (err: unknown) {
      const latest = stockChangedLatest(err);
      if (latest !== null) {
        // Giữ các ô khác admin đang sửa, chỉ cập nhật mốc tồn kho để lần lưu sau so đúng số mới
        setInitialFormData((prev) => (prev ? { ...prev, stock_quantity: latest } : prev));
        setProduct((prev) => (prev ? { ...prev, stock_quantity: latest } : prev));
        toast.error(
          `Tồn kho vừa đổi thành ${latest} (có thể do đơn hàng mới). Chưa lưu gì: kiểm tra lại số tồn kho rồi bấm Lưu lần nữa.`,
          { duration: 8000 }
        );
        return;
      }
      toast.error('Lỗi khi lưu sản phẩm: ' + getErrorMessage(err));
    } finally {
      setIsSaving(false);
    }
  };

  // Hủy chỉnh sửa Tab 1
  const handleCancelEditTab1 = () => {
    if (isDirty) {
      if (confirm('Bạn có thay đổi chưa lưu. Bạn có chắc muốn hủy chỉnh sửa?')) {
        if (initialFormData) setFormData(initialFormData);
        setIsEditingInfo(false);
      }
    } else {
      setIsEditingInfo(false);
    }
  };

  // Gom nhóm căn cứ cho Tab 2
  const diseaseRows: GroupedDiseaseRow[] = useMemo(() => {
    if (!product) return [];
    return groupProductEvidence(product.diseases || [], evidences, { mode: 'admin' });
  }, [product, evidences]);

  // Lưu liều riêng cho một bệnh (1 dòng ProductUsageRules scope "disease" - TASK-22/29)
  const handleSaveDiseaseRule = async (modelClass: string, payload: SaveDiseaseRulePayload) => {
    if (!productId || !product) return;

    const existingRule = payload.ruleId
      ? usageRules.find((r) => r.id === payload.ruleId)
      : usageRules.find((r) => r.class_code?.toLowerCase() === modelClass.toLowerCase());

    try {
      if (existingRule) {
        const updated = await updateUsageRule(productId, existingRule.id, {
          dosage_instruction: payload.dosageInstruction ?? '',
          profile: payload.profile,
          action_group: payload.actionGroup,
          source_url: payload.sourceUrl,
        });
        setUsageRules((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      } else {
        const created = await createUsageRule(productId, {
          class_code: modelClass,
          dosage_instruction: payload.dosageInstruction,
          profile: payload.profile,
          action_group: payload.actionGroup,
          source_url: payload.sourceUrl,
        });
        setUsageRules((prev) => [...prev, created]);
      }

      // Tải lại sản phẩm để lấy bản xem liều theo cây / bệnh mới
      const refreshed = await getProduct(productId, true);
      setProduct(refreshed);
    } catch (err: unknown) {
      toast.error('Lỗi khi lưu liều lượng theo bệnh: ' + getErrorMessage(err));
      throw err;
    }
  };

  // TASK-29: liều chung của cây = 1 dòng ProductUsageRules (scope "plant"). Mọi bệnh của cây tự dùng liều này,
  // trừ bệnh có liều riêng. Chỉ tạo / sửa đúng dòng đó, không chép đè lên liều của bệnh nào.
  const handleSaveCropRule = async (plantName: string, payload: SaveDiseaseRulePayload) => {
    if (!productId || !product) return;
    const norm = (v?: string | null) => (v || '').trim().toLowerCase().replace(/^cây\s+/i, '');
    const existing = usageRules.find((r) => r.scope === 'plant' && norm(r.plant_name) === norm(plantName));
    try {
      if (existing) {
        const updated = await updateUsageRule(productId, existing.id, {
          dosage_instruction: payload.dosageInstruction ?? '',
          profile: payload.profile,
          source_url: payload.sourceUrl,
        });
        setUsageRules((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      } else {
        const created = await createUsageRule(productId, {
          plant_name: plantName,
          dosage_instruction: payload.dosageInstruction,
          profile: payload.profile,
          source_url: payload.sourceUrl,
        });
        setUsageRules((prev) => [...prev, created]);
      }
      const refreshed = await getProduct(productId, true);
      setProduct(refreshed);
      toast.success(`Đã lưu liều chung cho Cây ${plantName}.`);
    } catch (err: unknown) {
      toast.error('Lỗi khi lưu liều dùng theo cây: ' + getErrorMessage(err));
      throw err;
    }
  };

  // Chuyên gia ghi liều chung của sản phẩm (theo nhãn, bao bì)
  const handleSavePackageDose = async (dosage: string, profile: UsageProfile | null) => {
    if (!productId) return;
    try {
      await setPackageDose(productId, dosage, profile);
      setProduct(await getProduct(productId, true));
      toast.success(profile ? 'Đã lưu liều chung của sản phẩm.' : 'Đã xóa liều chung của sản phẩm.');
    } catch (err: unknown) {
      toast.error('Lỗi khi lưu liều chung: ' + getErrorMessage(err));
      throw err;
    }
  };

  // Khôi phục liều mặc định cho bệnh (xóa rule khỏi ProductUsageRules và DiseaseRules)
  const handleResetDiseaseRule = async (modelClass: string, ruleId?: number) => {
    if (!productId || !product) return;

    const targetRule = ruleId
      ? usageRules.find((r) => r.id === ruleId)
      : usageRules.find((r) => r.class_code?.toLowerCase() === modelClass.toLowerCase());

    try {
      if (!targetRule) {
        toast.info('Bệnh này không có liều riêng, đang dùng liều chung của cây.');
        return;
      }
      await deleteUsageRule(productId, targetRule.id);
      setUsageRules((prev) => prev.filter((r) => r.id !== targetRule.id));

      const refreshed = await getProduct(productId, true);
      setProduct(refreshed);
    } catch (err: unknown) {
      toast.error('Lỗi khi khôi phục liều mặc định: ' + getErrorMessage(err));
      throw err;
    }
  };

  // Thêm bệnh vào danh sách điều trị của thuốc
  const handleAddDisease = async (modelClass: string) => {
    if (!productId || !product) return;
    const currentCodes = (product.target_diseases || []).map((c) => c.toLowerCase());
    if (currentCodes.includes(modelClass.toLowerCase())) return;

    const nextCodes = [...(product.target_diseases || []), modelClass];
    try {
      await setProductDiseases(productId, nextCodes);

      const matchMeta = availableDiseases.find(
        (d) => d.classCode.toLowerCase() === modelClass.toLowerCase()
      );
      const newDiseases = [...(product.diseases || [])];
      newDiseases.push({
        class_code: modelClass,
        disease_name: matchMeta?.diseaseName || modelClass,
        plant_name: matchMeta?.plantName || 'Cây trồng',
      });

      setProduct((prev) =>
        prev
          ? {
              ...prev,
              target_diseases: nextCodes,
              diseases: newDiseases,
            }
          : null
      );
      toast.success(`Đã thêm bệnh ${matchMeta?.diseaseName || modelClass} vào danh mục điều trị.`);
    } catch (err: unknown) {
      toast.error('Lỗi khi thêm bệnh: ' + getErrorMessage(err));
    }
  };

  // Gỡ bệnh khỏi danh sách điều trị của thuốc
  const handleRemoveDisease = async (modelClass: string) => {
    if (!productId || !product) return;

    const nextCodes = (product.target_diseases || []).filter(
      (c) => c.toLowerCase() !== modelClass.toLowerCase()
    );

    try {
      await setProductDiseases(productId, nextCodes);

      const newDiseases = (product.diseases || []).filter(
        (d) => d.class_code.toLowerCase() !== modelClass.toLowerCase()
      );

      // Đồng thời dọn dẹp quy tắc ProductUsageRules nếu có
      const targetRule = usageRules.find(
        (r) => r.class_code?.toLowerCase() === modelClass.toLowerCase()
      );
      if (targetRule) {
        await deleteUsageRule(productId, targetRule.id);
        setUsageRules((prev) => prev.filter((r) => r.id !== targetRule.id));
      }

      // Bài báo còn gắn thì dòng bệnh vẫn hiện như chưa gỡ. Một lần gỡ trả về mọi đoạn cùng bài, nên gọi một lần cho mỗi bài
      const bySource = new Map(
        evidences
          .filter((ev) => ev.model_class?.toLowerCase() === modelClass.toLowerCase())
          .map((ev) => [ev.knowledge_source_id ?? ev.suggestion_id, ev.suggestion_id] as const)
      );
      for (const suggestionId of bySource.values()) await unlinkProductSuggestion(suggestionId);
      if (bySource.size > 0) setEvidences(await getProductEvidence(productId));

      // Tải lại để bản xem liều (usage_profile.disease_rules) bỏ bệnh vừa gỡ
      const refreshedAfterRemove = await getProduct(productId, true);
      setProduct({ ...refreshedAfterRemove, target_diseases: nextCodes, diseases: newDiseases });
      toast.success('Đã gỡ khỏi sản phẩm.');
    } catch (err: unknown) {
      toast.error('Lỗi khi gỡ bệnh: ' + getErrorMessage(err));
    }
  };

  // Gỡ liên kết gợi ý khỏi sản phẩm
  const handleUnlinkSnippet = async (suggestionId: number) => {
    setUnlinkingId(suggestionId);
    try {
      const res = await unlinkProductSuggestion(suggestionId);
      toast.success(res.message);

      if (productId) {
        const refreshedEv = await getProductEvidence(productId);
        setEvidences(refreshedEv);
      }
    } catch (err: unknown) {
      toast.error('Lỗi khi gỡ liên kết: ' + getErrorMessage(err));
    } finally {
      setUnlinkingId(null);
    }
  };

  // Dev AI Helpers
  const googleQueries = useMemo(() => {
    return buildGoogleQueries({
      name: formData.name,
      activeIngredient: formData.active_ingredient,
      kind: kindFromMedicineType(formData.medicine_type),
    });
  }, [formData.name, formData.active_ingredient, formData.medicine_type]);

  const handleCopyAiPrompt = () => {
    const researchEvidences: ResearchEvidence[] = evidences.map((ev) => ({
      text: ev.evidence_text,
      plantName: ev.plant_name,
      diseaseName: ev.disease_name,
      diseaseCode: ev.model_class,
      sourceTitle: ev.source_title,
      sourceUrl: ev.source_url,
    }));

    const researchDiseases: ResearchDisease[] = (diseases || []).map((d) => ({
      classCode: d.classCode,
      plantName: d.plantName,
      commonNameVi: d.commonNameVi,
    }));

    const promptText = buildProductResearchPrompt({
      mention: formData.name,
      // Hàm cần mã loại (CHEMICAL / BIOLOGICAL / SUPPLY), không phải nhãn tiếng Việt "Hóa học"...
      kind: kindFromMedicineType(formData.medicine_type),
      evidences: researchEvidences,
      diseases: researchDiseases,
      currentName: formData.name,
      activeIngredient: formData.active_ingredient,
      sourceUrl: formData.info_source_url,
      // Kết quả nạp vào tab Thông tin = liều BAO BÌ của sản phẩm → prompt tìm liều theo nhãn, không theo cây của căn cứ
      usageMode: 'package',
    });

    navigator.clipboard?.writeText(promptText);
    toast.success('Đã sao chép prompt AI vào bộ nhớ tạm.');
  };

  const handleApplyAiJson = () => {
    if (!devAiInput.trim()) return;
    try {
      const researchDiseases: ResearchDisease[] = (diseases || []).map((d) => ({
        classCode: d.classCode,
        plantName: d.plantName,
        commonNameVi: d.commonNameVi,
      }));

      const parsed = parseProductResearchJson(devAiInput, researchDiseases, [], evidences.map((ev) => ev.source_url));
      if (!parsed) {
        toast.error('Không tìm thấy JSON hợp lệ trong câu trả lời của AI.');
        return;
      }
      const data = parsed.data as Record<string, any>;
      const next = { ...formData };

      if (data.name && String(data.name).trim().length > 2) next.name = String(data.name).trim();
      if (data.active_ingredient) next.active_ingredient = String(data.active_ingredient).trim();
      if (data.price !== undefined && Number(data.price) > 0) next.price = Number(data.price);
      if (data.unit && String(data.unit).trim().length > 0) next.unit = String(data.unit).trim();
      if (data.phi_days !== undefined && data.phi_days !== null) {
        const phi = Number(data.phi_days);
        if (!isNaN(phi)) next.phi_days = phi;
      }
      if (data.image_url) next.image_url = String(data.image_url).trim();
      if (data.info_source_url || data.source_url)
        next.info_source_url = String(data.info_source_url || data.source_url).trim();
      if (data.description) next.description = String(data.description).trim();
      if (parsed.imageCandidates && parsed.imageCandidates.length > 0) {
        setAiImageCandidates(parsed.imageCandidates);
        if (!next.image_url) next.image_url = parsed.imageCandidates[0];
      }
      if (parsed.sourceUrls && parsed.sourceUrls.length > 0) {
        setAiSourceLinks(parsed.sourceUrls);
        if (!next.info_source_url) next.info_source_url = parsed.sourceUrls[0];
      }

      setFormData(next);
      setShowDevModal(false);
      setDevAiInput('');
      setIsEditingInfo(true);
      toast.success('Đã nạp thông số từ AI vào form.');
    } catch (err: unknown) {
      toast.error('Lỗi khi nạp dữ liệu AI: ' + getErrorMessage(err));
    }
  };

  // Hàm hiển thị mô tả sản phẩm dạng từng khối rõ ràng, có khoảng cách
  const renderFormattedDescription = (rawText: string) => {
    const text = (rawText || '').trim();
    if (!text) {
      return (
        <div className="p-4 rounded-xl border border-dashed border-border bg-muted/20 text-center text-xs text-muted-foreground italic">
          Chưa có mô tả chi tiết cho sản phẩm này.{canManage && ' Bấm "Chỉnh sửa thông tin" để cập nhật.'}
        </div>
      );
    }

    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);

    return (
      <div className="space-y-3">
        {lines.map((line, idx) => {
          const isBullet = /^[•\-*]|\d+\./.test(line);
          const cleanContent = isBullet ? line.replace(/^([•\-*]|\d+\.)\s*/, '') : line;
          const colonIdx = cleanContent.indexOf(':');
          const hasTitle = colonIdx > 0 && colonIdx < 60;

          const title = hasTitle ? cleanContent.slice(0, colonIdx).trim() : null;
          const body = hasTitle ? cleanContent.slice(colonIdx + 1).trim() : cleanContent;

          return (
            <div
              key={idx}
              className="flex items-start gap-3 p-3.5 rounded-xl bg-card border border-border/70 shadow-2xs hover:border-border transition-colors"
            >
              <span className="w-2 h-2 rounded-full bg-emerald-600 dark:bg-emerald-400 mt-1.5 shrink-0" />
              <div className="flex-1 text-xs sm:text-sm leading-relaxed text-foreground">
                {hasTitle ? (
                  <>
                    <strong className="font-bold text-foreground mr-1.5">
                      {title}:
                    </strong>
                    <span className="text-foreground/90">{body}</span>
                  </>
                ) : (
                  <span className="text-foreground/90">{cleanContent}</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  // Trạng thái đang tải / lỗi
  if (isLoading) {
    return (
      <div className="container mx-auto px-4 py-6 md:py-8 max-w-6xl space-y-6">
        <PageSkeleton variant="detail" />
      </div>
    );
  }

  if (isNotFound || !product) {
    return (
      <div className="container mx-auto px-4 py-12 max-w-4xl">
        <EmptyState
          title="Không tìm thấy sản phẩm"
          description="Sản phẩm bạn đang tìm kiếm không tồn tại, đã bị xóa hoặc đã dừng kinh doanh."
          actionText={canManage ? 'Về kho vật tư & thuốc' : 'Về danh sách liều'}
          actionHref={listPath}
        />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="container mx-auto px-4 py-12 max-w-4xl text-center space-y-4">
        <AlertTriangle className="w-10 h-10 text-destructive mx-auto" />
        <h2 className="text-lg font-bold text-foreground">Không thể tải thông tin sản phẩm</h2>
        <p className="text-xs text-muted-foreground">{loadError}</p>
        <Button onClick={loadProductData} size="sm" className="text-xs">
          Thử lại
        </Button>
      </div>
    );
  }

  const packageDose = (
    <PackageDoseCard
      profile={toPackageUsage(product.usage_profile)}
      dosage={productDosage}
      isSupply={product.medicine_type === 'Vật tư canh tác'}
      phiDays={product.phi_days ?? null}
      onSave={canLink ? handleSavePackageDose : undefined}
    />
  );

  return (
    <div className="container mx-auto px-4 py-6 md:py-8 max-w-6xl space-y-6">
      {/* 1. THANH ĐẦU TRANG */}
      <div>
        <button
          type="button"
          onClick={handleBackToInventory}
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground font-semibold transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{canManage ? 'Kho vật tư & thuốc' : 'Quản lý liều sản phẩm'}</span>
        </button>
      </div>

      {/* 2. THANH TAB CHUYỂN ĐỔI */}
      <div className="sticky top-0 z-10 bg-background/95 backdrop-blur-md border-b border-border flex items-center justify-between">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleSelectTab('info')}
            className={`px-4 py-2.5 text-xs sm:text-sm font-bold border-b-2 transition-all ${
              activeTab === 'info'
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <span>Thông tin sản phẩm</span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectTab('diseases')}
            className={`px-4 py-2.5 text-xs sm:text-sm font-bold border-b-2 transition-all flex items-center gap-1.5 ${
              activeTab === 'diseases'
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <span>Bệnh điều trị &amp; Liều lượng ({diseaseRows.filter((r) => r.isRecommended && !isHealthyClass(r.modelClass)).length})</span>
          </button>
        </div>
      </div>

      {/* 3. NỘI DUNG TAB */}
      <div className="pb-16">
        {activeTab === 'info' && (
          <div className="space-y-6">
            {/* VIEW MODE: XEM CHI TIẾT SẠCH SẼ ĐẸP MẮT */}
            {!canManage || !isEditingInfo ? (
              <div className="rounded-2xl border border-border bg-card p-5 sm:p-6 space-y-6 shadow-xs">
                {/* Header View Mode có thông tin sản phẩm và nút Edit & Trợ lý AI */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-border/60">
                  <div className="space-y-1">
                    <h1 className="text-xl sm:text-2xl font-extrabold text-foreground tracking-tight">
                      {product.name}
                    </h1>
                    <div className="flex items-center gap-2 flex-wrap text-xs text-muted-foreground">
                      <span>{product.medicine_type}</span>
                      <span>•</span>
                      <span>{product.active_ingredient || 'Không có hoạt chất'}</span>
                      <span>•</span>
                      <Badge
                        variant={product.is_allowed ? 'default' : 'secondary'}
                        className={`text-[10px] font-semibold py-0 ${
                          product.is_allowed
                            ? 'bg-status-ok-bg text-status-ok border border-status-ok/30'
                            : 'bg-muted text-muted-foreground'
                        }`}
                      >
                        {product.is_allowed ? '● Đang lưu hành' : '● Dừng lưu hành'}
                      </Badge>
                    </div>
                  </div>

                  {canManage && (
                    <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          const { description } = splitDescriptionDosage(product.dosage_instruction || '');
                          setFormData({
                            name: product.name || '',
                            medicine_type: product.medicine_type || 'Hóa học',
                            active_ingredient: product.active_ingredient || '',
                            price: product.price ?? 0,
                            unit: product.unit || 'Chai',
                            stock_quantity: product.stock_quantity ?? 0,
                            phi_days: product.phi_days === null || product.phi_days === undefined ? '' : product.phi_days,
                            availability: product.availability || 'IN_STOCK',
                            description,
                            image_url: product.image_url || '',
                            info_source_url: product.info_source_url || '',
                            is_allowed: product.is_allowed ?? false,
                            target_diseases: product.target_diseases || [],
                          });
                          setIsEditingInfo(true);
                        }}
                        className="h-8 text-xs font-semibold gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Chỉnh sửa thông tin</span>
                      </Button>
                    </div>
                  )}
                </div>

                {/* Bố cục 2 cột gọn gàng */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  {/* Cột trái: Ảnh sản phẩm & Thông số bán lẻ */}
                  <div className="lg:col-span-4 space-y-4">
                    <div className="rounded-xl border border-border bg-muted/20 p-4 flex flex-col items-center justify-center min-h-[220px]">
                      {product.image_url ? (
                        <img
                          src={product.image_url}
                          alt={product.name}
                          referrerPolicy="no-referrer"
                          className="max-h-[200px] w-full object-contain rounded-lg"
                        />
                      ) : (
                        <div className="text-center space-y-2 text-muted-foreground">
                          <Package className="w-12 h-12 mx-auto opacity-40" />
                          <span className="text-xs">Chưa có ảnh sản phẩm</span>
                        </div>
                      )}
                    </div>

                    {/* Lưới thông số nhỏ */}
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="p-3 bg-muted/20 rounded-xl border border-border/60 space-y-1">
                        <span className="text-[11px] text-muted-foreground flex items-center gap-1 font-medium">
                          <Tag className="w-3 h-3 text-primary" />
                          <span>Giá bán lẻ:</span>
                        </span>
                        <div className="font-bold text-foreground text-sm">
                          {formatVND(product.price)} {product.unit ? `/ ${product.unit}` : ''}
                        </div>
                      </div>

                      <div className="p-3 bg-muted/20 rounded-xl border border-border/60 space-y-1">
                        <span className="text-[11px] text-muted-foreground flex items-center gap-1 font-medium">
                          <Archive className="w-3 h-3 text-primary" />
                          <span>Tồn kho:</span>
                        </span>
                        <div className="font-bold text-foreground text-sm">
                          {product.stock_quantity} {product.unit || 'sản phẩm'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Cột phải: Chi tiết sản phẩm & Mô tả định dạng đẹp */}
                  <div className="lg:col-span-8 space-y-5">
                    {/* Bảng thuộc tính sản phẩm */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="p-3 rounded-xl border border-border/70 bg-card space-y-1">
                        <span className="text-[11px] text-muted-foreground">Phân loại sản phẩm</span>
                        <div className="font-semibold text-foreground">{product.medicine_type}</div>
                      </div>

                      <div className="p-3 rounded-xl border border-border/70 bg-card space-y-1">
                        <span className="text-[11px] text-muted-foreground">Hoạt chất chính</span>
                        <div className="font-semibold text-foreground">
                          {product.active_ingredient || (
                            <span className="text-muted-foreground italic">Không có hoạt chất</span>
                          )}
                        </div>
                      </div>

                      <div className="p-3 rounded-xl border border-border/70 bg-card space-y-1">
                        <span className="text-[11px] text-muted-foreground">Thời gian cách ly (PHI)</span>
                        <div className="font-semibold text-foreground">
                          {product.medicine_type === 'Vật tư canh tác'
                            ? 'Không áp dụng'
                            : product.phi_days !== null
                            ? `${product.phi_days} ngày`
                            : 'Chưa rõ'}
                        </div>
                      </div>

                      <div className="p-3 rounded-xl border border-border/70 bg-card space-y-1">
                        <span className="text-[11px] text-muted-foreground">Tình trạng phân phối</span>
                        <div className="font-semibold text-foreground">
                          {product.availability === 'IN_STOCK'
                            ? 'Đang có sẵn trong kho'
                            : product.availability === 'OUT_OF_STOCK'
                            ? 'Tạm hết hàng'
                            : 'Không kinh doanh'}
                        </div>
                      </div>
                    </div>

                    {/* Nguồn thông tin sản phẩm */}
                    {product.info_source_url && (
                      <div className="p-3 rounded-xl border border-border/70 bg-card text-xs flex items-center justify-between gap-2">
                        <div className="text-muted-foreground truncate">
                          <span className="font-semibold text-foreground">Trang thông tin nguồn: </span>
                          <span className="font-mono text-[11px]">{product.info_source_url}</span>
                        </div>
                        <a
                          href={safeHref(product.info_source_url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-primary hover:underline font-semibold flex items-center gap-1 shrink-0 text-xs"
                        >
                          <span>Xem gốc</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    )}
                  </div>
                </div>

                {/* KHỐI RIÊNG BIỆT BÊN DƯỚI: MÔ TẢ CÔNG DỤNG & ĐẶC TÍNH SẢN PHẨM */}
                <div className="rounded-2xl border border-border bg-muted/10 p-5 sm:p-6 space-y-4">
                  <div className="flex items-center justify-between pb-3 border-b border-border/60">
                    <div className="flex items-center gap-2">
                      <FileText className="w-4 h-4 text-primary" />
                      <h4 className="font-bold text-foreground text-sm sm:text-base">
                        Mô tả công dụng &amp; đặc tính sản phẩm
                      </h4>
                    </div>
                    <span className="text-[11px] text-muted-foreground font-medium">
                      Tổng quan kỹ thuật
                    </span>
                  </div>

                  {renderFormattedDescription(productDescription)}
                </div>

                {/* Chuyên gia ghi liều chung ở tab Liều nên không lặp lại ở đây */}
                {canManage && packageDose}
              </div>
            ) : (
              /* EDIT MODE: HIỆN FORM CHỈNH SỬA VỚI NÚT LƯU & HỦY */
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 bg-muted/20 border border-border rounded-xl">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Pencil className="w-4 h-4 text-primary shrink-0" />
                    <span className="font-bold text-xs sm:text-sm text-foreground">
                      Chế độ chỉnh sửa thông tin sản phẩm
                    </span>
                    {isDirty && (
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/50 px-2 py-0.5 rounded-full">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                        Chưa lưu
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {/* NÚT CHẾ ĐỘ DEV </> TINH GỌN NHƯ LÚC THÊM MỚI */}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setShowDevModal(true)}
                      className="h-8 w-8 p-0 font-mono font-bold transition-colors flex items-center justify-center shrink-0 bg-background hover:bg-blue-50 dark:hover:bg-blue-950/30 text-blue-700 dark:text-blue-400 border-border"
                      title="Chế độ Dev: Prompt AI & Nạp JSON"
                    >
                      <Code2 className="w-4 h-4" />
                    </Button>

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleCancelEditTab1}
                      className="h-8 text-xs"
                    >
                      Hủy bỏ
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={isSaving}
                      onClick={handleSaveTab1}
                      className="h-8 text-xs font-bold gap-1.5"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{isSaving ? 'Đang lưu...' : 'Lưu thay đổi'}</span>
                    </Button>
                  </div>
                </div>

                <ProductFormFields
                  data={formData}
                  onChange={setFormData}
                  aiImageCandidates={aiImageCandidates}
                  aiSourceLinks={aiSourceLinks}
                  aiNotes={aiNotes}
                  googleQueries={googleQueries}
                />

              </div>
            )}
          </div>
        )}

        {/* TAB 2: BỆNH ĐIỀU TRỊ & LIỀU LƯỢNG. Với chuyên gia chỉ ẩn khi sang tab Thông tin, để liều đang ghi dở không mất */}
        {(canLink || activeTab === 'diseases') && (
          <div className={activeTab === 'diseases' ? 'space-y-5' : 'hidden'}>
          {!canManage && (
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-foreground sm:text-2xl">{product.name}</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {[
                  product.medicine_type,
                  product.active_ingredient,
                  product.phi_days != null ? `Cách ly ${product.phi_days} ngày` : null,
                  product.is_allowed ? null : 'Dừng lưu hành',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          )}
          {canLink && packageDose}
          <DiseaseEvidenceList
            rows={diseaseRows}
            mode="admin"
            productName={product.name}
            defaultProfile={product.usage_profile}
            defaultDosage={productDosage}
            diseaseRules={product.usage_profile?.disease_rules}
            plantRules={product.usage_profile?.plant_rules}
            usageRules={usageRules}
            isSupply={product.medicine_type === 'Vật tư canh tác'}
            phiDays={product.phi_days}
            medicineType={product.medicine_type}
            activeIngredient={product.active_ingredient}
            onSaveDiseaseRule={canLink ? handleSaveDiseaseRule : undefined}
            onSaveCropRule={canLink ? handleSaveCropRule : undefined}
            onResetDiseaseRule={canLink ? handleResetDiseaseRule : undefined}
            onRemoveDisease={canLink ? handleRemoveDisease : undefined}
            onAddDisease={canLink ? handleAddDisease : undefined}
            onUnlinkSnippet={canLink ? handleUnlinkSnippet : undefined}
            unlinkingId={unlinkingId}
            availableClasses={availableDiseases}
          />
          </div>
        )}
      </div>

      {/* MODAL DEV AI: TRỢ LÝ AI NGHIÊN CỨU & NẠP JSON */}
      <Dialog open={showDevModal} onOpenChange={setShowDevModal}>
        <DialogContent className="max-w-2xl p-5 rounded-2xl max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-foreground flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-500" />
              <span>Trợ lý AI nghiên cứu thuốc &amp; Nạp JSON</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Sao chép prompt được cấu hình sẵn để hỏi Gemini/ChatGPT, sau đó dán kết quả JSON vào đây để tự động điền form.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 my-2 flex-1 overflow-y-auto">
            <div className="flex items-center justify-between p-3 rounded-xl border border-border bg-muted/20">
              <div className="space-y-0.5">
                <div className="font-bold text-xs text-foreground">1. Sao chép Prompt cho AI</div>
                <div className="text-[11px] text-muted-foreground">
                  Bao gồm tên thuốc, danh sách bệnh và các đoạn trích liên quan.
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleCopyAiPrompt}
                className="h-8 text-xs gap-1.5 font-semibold text-primary"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Sao chép Prompt</span>
              </Button>
            </div>

            <div className="space-y-1.5">
              <label className="font-bold text-xs text-foreground block">
                2. Dán kết quả JSON từ AI vào đây:
              </label>
              <Textarea
                placeholder="Dán toàn bộ câu trả lời chứa khối ```json ... ``` của AI vào đây..."
                value={devAiInput}
                onChange={(e) => setDevAiInput(e.target.value)}
                rows={8}
                className="font-mono text-xs"
              />
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0 pt-3 border-t border-border mt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowDevModal(false)}
              className="text-xs"
            >
              Đóng
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!devAiInput.trim()}
              onClick={handleApplyAiJson}
              className="text-xs font-bold gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Nạp thông số vào form</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DIALOG XÁC NHẬN RỜI TRANG KHI FORM DIRTY */}
      <Dialog open={confirmDiscardOpen} onOpenChange={setConfirmDiscardOpen}>
        <DialogContent className="max-w-md p-5 rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-foreground">
              Bỏ các thay đổi chưa lưu?
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground mt-1.5 leading-relaxed">
              Bạn đang có thông tin sản phẩm đã chỉnh sửa nhưng chưa lưu. Nếu rời đi bây giờ, các thay đổi sẽ bị mất.
            </DialogDescription>
          </DialogHeader>

          <DialogFooter className="gap-2 sm:gap-0 pt-3 border-t border-border mt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setConfirmDiscardOpen(false);
                setPendingNavigationAction(null);
              }}
              className="text-xs"
            >
              Ở lại trang
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => {
                setConfirmDiscardOpen(false);
                if (pendingNavigationAction) {
                  pendingNavigationAction();
                  setPendingNavigationAction(null);
                }
              }}
              className="text-xs font-bold"
            >
              Bỏ thay đổi
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AdminProductDetailPage;

