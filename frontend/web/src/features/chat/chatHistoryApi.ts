import apiClient from '@/lib/api-client';
import type { ChatMessage, ChatSession, FarmerProfile } from './types';

interface ServerSessionSummaryDto {
  conversation_id: string;
  title: string;
  summary?: string | null;
  disease_code?: string | null;
  location?: string | null;
  harvest_days_left?: number | null;
  turn_count: number;
  created_at: string;
  updated_at: string;
  last_message_at: string;
}

interface ServerMessageDto {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  metadata?: {
    trace_id?: string;
    citations?: ChatMessage['citations'];
    reference_images?: ChatMessage['reference_images'];
    suggested_products?: ChatMessage['suggested_products'];
    plan_updates?: ChatMessage['plan_updates'];
    plan_proposals?: ChatMessage['plan_proposals'];
    guardrail_triggered?: string | null;
    is_offline_fallback?: boolean;
  } | null;
  expert_review?: ChatMessage['expert_review'];
  sequence_number: number;
  created_at: string;
}

interface ServerSessionDetailDto extends ServerSessionSummaryDto {
  messages: ServerMessageDto[];
}

function mapSummaryToSession(dto: ServerSessionSummaryDto): ChatSession {
  return {
    id: dto.conversation_id,
    title: dto.title || 'Cuộc trò chuyện',
    createdAt: dto.created_at,
    updatedAt: dto.last_message_at || dto.updated_at || dto.created_at,
    messages: [],
    contextParams: {
      location: dto.location || '',
      harvest_days_left: dto.harvest_days_left ?? null,
      current_disease_code: dto.disease_code || null,
    },
    // Core đã trừ số ngày đến thời điểm trả lời
    harvestAsOf: new Date().toISOString(),
    fromServer: true,
    turnCount: dto.turn_count,
    summary: dto.summary ?? null,
  };
}

function mapServerMessage(dto: ServerMessageDto, conversationId: string): ChatMessage {
  const meta = dto.metadata || {};
  return {
    id: dto.id,
    role: dto.role,
    content: dto.content,
    conversation_id: conversationId,
    trace_id: meta.trace_id,
    citations: meta.citations,
    reference_images: meta.reference_images,
    suggested_products: meta.suggested_products,
    plan_updates: meta.plan_updates,
    plan_proposals: meta.plan_proposals,
    guardrail_triggered: meta.guardrail_triggered ?? null,
    is_offline_fallback: Boolean(meta.is_offline_fallback),
    timestamp: dto.created_at,
    receivedFinal: dto.role === 'assistant',
    expert_review: dto.expert_review ?? null,
  };
}

export async function fetchServerSessions(limit = 30): Promise<ChatSession[]> {
  const res = await apiClient.get<{ total: number; items: ServerSessionSummaryDto[] }>('/chat/sessions', {
    params: { limit },
  });
  return (res.data?.items || []).map(mapSummaryToSession);
}

export async function fetchServerSessionDetail(conversationId: string): Promise<ChatSession> {
  const res = await apiClient.get<ServerSessionDetailDto>(
    `/chat/sessions/${encodeURIComponent(conversationId)}`
  );
  const dto = res.data;
  return {
    ...mapSummaryToSession(dto),
    messages: (dto.messages || []).map(m => mapServerMessage(m, dto.conversation_id)),
  };
}

export async function deleteServerSession(conversationId: string): Promise<void> {
  await apiClient.delete(`/chat/sessions/${encodeURIComponent(conversationId)}`);
}

export async function fetchFarmerProfile(): Promise<FarmerProfile> {
  const res = await apiClient.get<FarmerProfile>('/chat/profile');
  return res.data;
}

export async function updateFarmerProfile(payload: {
  default_location: string | null;
  primary_crops: string[];
  is_vietgap: boolean;
  is_organic: boolean;
  farm_notes: string | null;
}): Promise<FarmerProfile> {
  const res = await apiClient.put<FarmerProfile>('/chat/profile', payload);
  return res.data;
}
