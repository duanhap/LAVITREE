import apiClient from '@/lib/api-client';
import type { UsageProfile } from '@/features/admin/lib/usage-profile';
import type {
  ProductDetailResponse,
  ProductEvidenceItem,
  ProductUsageRuleItem,
  CreateUsageRulePayload,
  UpdateUsageRulePayload,
  ProductDoseCoverage,
} from './types';

/** `includePending`: trang quản trị lấy cả liều cũ cần xem lại; Core chỉ cho chuyên gia và quản trị viên. */
export async function getProduct(id: number, includePending = false): Promise<ProductDetailResponse> {
  const res = await apiClient.get<ProductDetailResponse>(`/medicines/${id}`, { params: { includePending: includePending || undefined } });
  return res.data;
}

export async function getProductEvidence(
  id: number,
  diseaseCode?: string
): Promise<ProductEvidenceItem[]> {
  const params: Record<string, any> = {};
  if (diseaseCode) {
    params.diseaseCode = diseaseCode;
  }
  const res = await apiClient.get<ProductEvidenceItem[]>(`/medicines/${id}/evidence`, { params });
  return res.data;
}

export async function unlinkProductSuggestion(
  suggestionId: number
): Promise<{ message: string; remaining_evidence_for_disease: number }> {
  const res = await apiClient.post<{ message: string; remaining_evidence_for_disease: number }>(
    `/knowledge/product-suggestions/${suggestionId}/unlink`
  );
  return res.data;
}

export async function updateProduct(
  id: number,
  payload: Record<string, any>
): Promise<any> {
  const res = await apiClient.patch(`/medicines/${id}`, payload);
  return res.data;
}

/** Chuyên gia chọn thuốc này trị những bệnh nào (thay toàn bộ danh sách). */
export async function setProductDiseases(id: number, classCodes: string[]): Promise<void> {
  await apiClient.put(`/medicines/${id}/diseases`, { target_diseases: classCodes });
}

export async function getUsageRules(productId: number): Promise<ProductUsageRuleItem[]> {
  const res = await apiClient.get<ProductUsageRuleItem[]>(`/medicines/${productId}/usage-rules`);
  return res.data;
}

/** Tình trạng liều của mọi sản phẩm (trang Quản lý liều sản phẩm). */
export async function getDoseCoverage(): Promise<ProductDoseCoverage[]> {
  return (await apiClient.get<ProductDoseCoverage[]>('/medicines/doses')).data;
}

/** Chuyên gia ghi liều chung của sản phẩm theo nhãn, bao bì. Cả hai trống = xóa. */
export async function setPackageDose(id: number, dosage: string, profile: UsageProfile | null): Promise<void> {
  await apiClient.put(`/medicines/${id}/package-dose`, { dosage_instruction: dosage, usage_profile: profile });
}

export async function createUsageRule(
  productId: number,
  payload: CreateUsageRulePayload
): Promise<ProductUsageRuleItem> {
  const res = await apiClient.post<ProductUsageRuleItem>(
    `/medicines/${productId}/usage-rules`,
    payload
  );
  return res.data;
}

export async function updateUsageRule(
  productId: number,
  ruleId: number,
  payload: UpdateUsageRulePayload
): Promise<ProductUsageRuleItem> {
  const res = await apiClient.patch<ProductUsageRuleItem>(
    `/medicines/${productId}/usage-rules/${ruleId}`,
    payload
  );
  return res.data;
}

export async function deleteUsageRule(productId: number, ruleId: number): Promise<void> {
  await apiClient.delete(`/medicines/${productId}/usage-rules/${ruleId}`);
}
