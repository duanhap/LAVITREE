import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Bold,
  ClipboardPaste,
  Copy,
  ExternalLink,
  Heading2,
  Heading3,
  Italic,
  List,
  Plus,
  Quote,
  Save,
  Send,
  Sparkles,
  Table as TableIcon,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import apiClient, { getErrorMessage } from '@/lib/api-client';
import { cn, safeHref } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ErrorState } from '@/components/common/ErrorState';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { FormattedSnippet } from '@/components/common/FormattedSnippet';
import { HandbookPreview } from '@/features/handbook/components/HandbookPreview';
import { ReviewNotice } from '@/features/handbook/components/ReviewNotice';
import { normalizeHandbookMarkdown } from '@/features/handbook/articleMarkdown';
import { buildAiPrompt, parseAiDraft, starterMarkdown } from '@/features/handbook/aiDraft';
import { DoseConflictList } from '@/features/handbook/components/DoseConflictList';
import { doseConflictsOf, publishedMessage, type DoseConflict } from '@/features/handbook/laviSync';
import type { Passage } from '@/features/handbook/relatedPassages';
import type { ApprovedKnowledgeSnippet, FaqItem, HandbookArticleData, WithdrawnSnippet } from '@/features/handbook/types';

const DEFAULT_AUTHOR = 'Ban Chuyên môn BVTV Lavitree';

const STATUS: Record<string, { label: string; className: string }> = {
  PUBLISHED: { label: 'Đã đăng', className: 'bg-status-ok-bg text-status-ok' },
  NEEDS_REVIEW: { label: 'Cần rà soát', className: 'bg-status-confusion-bg text-status-confusion' },
  DRAFT: { label: 'Bản nháp', className: 'bg-muted text-foreground' },
  NONE: { label: 'Chưa có bài', className: 'bg-muted text-muted-foreground' },
};

const UNIT_LABELS: Record<string, string> = {
  SYMPTOMS: 'Triệu chứng',
  CAUSE_CONDITIONS: 'Nguyên nhân',
  PREVENTION: 'Phòng ngừa',
  TREATMENT: 'Điều trị',
  SUMMARY: 'Tổng quan',
};

interface Form {
  title: string;
  author: string;
  summary: string;
  content: string;
  faq: FaqItem[];
}

interface AdminArticleResponse {
  disease_info: { common_name_vi: string; plant_name: string };
  article: HandbookArticleData | null;
  approved_knowledge_sources: ApprovedKnowledgeSnippet[];
  withdrawn_knowledge_sources: WithdrawnSnippet[];
}

const parseFaq = (json?: string): FaqItem[] => {
  try {
    const list = JSON.parse(json || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

const toForm = (res: AdminArticleResponse, classCode: string): Form => {
  const { common_name_vi: disease, plant_name: plant } = res.disease_info;
  const a = res.article;
  return a
    ? {
        title: a.title,
        author: a.author_name || DEFAULT_AUTHOR,
        summary: a.summary || '',
        content: normalizeHandbookMarkdown(a.content_markdown, classCode),
        faq: parseFaq(a.faq_json),
      }
    : {
        title: `Cẩm nang nhận biết và phòng trị ${disease} trên cây ${plant}`,
        author: DEFAULT_AUTHOR,
        summary: '',
        content: starterMarkdown(disease, plant),
        faq: [],
      };
};

const copyText = async (text: string, done: string) => {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
  } catch {
    toast.error('Trình duyệt không cho sao chép. Hãy cấp quyền bộ nhớ tạm rồi thử lại.');
  }
};

/** Trang soạn bài sổ tay của một bệnh: viết bên trái, xem trước và căn cứ bên phải. */
export const AdminHandbookEditorPage: React.FC = () => {
  const { classCode = '' } = useParams();
  const [data, setData] = useState<AdminArticleResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState<'DRAFT' | 'PUBLISHED' | 'ACK' | null>(null);
  const [tab, setTab] = useState('preview');
  const [aiOpen, setAiOpen] = useState(false);
  const [aiText, setAiText] = useState('');
  const [conflicts, setConflicts] = useState<DoseConflict[] | null>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  const apiPath = `/handbook/admin/articles/${encodeURIComponent(classCode)}`;

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = (await apiClient.get<AdminArticleResponse>(apiPath)).data;
      const next = toForm(res, classCode);
      setData(res);
      setForm(next);
      setSaved(JSON.stringify(next));
    } catch (err) {
      setLoadError(getErrorMessage(err));
    }
  }, [apiPath, classCode]);

  useEffect(() => {
    setData(null);
    setForm(null);
    void load();
  }, [load]);

  const dirty = !!form && JSON.stringify(form) !== saved;

  // Đang sửa dở mà đóng tab hoặc bấm sang trang khác thì hỏi trước, tránh mất bài
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.('a[href]');
      if (!link || link.getAttribute('target') === '_blank' || e.ctrlKey || e.metaKey) return;
      if (!window.confirm('Bài chưa lưu. Rời trang và bỏ phần đang sửa?')) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty]);

  const preview = useMemo(() => normalizeHandbookMarkdown(form?.content, classCode), [form?.content, classCode]);

  if (loadError && !form) return <ErrorState title="Không tải được bài" message={loadError} onRetry={() => void load()} />;
  if (!data || !form) return <PageSkeleton variant="detail" />;

  const { common_name_vi: diseaseName, plant_name: plantName } = data.disease_info;
  const approved = data.approved_knowledge_sources;
  const status = data.article?.status ?? 'NONE';
  const isLive = status === 'PUBLISHED' || status === 'NEEDS_REVIEW';
  const patch = (next: Partial<Form>) => setForm((f) => f && { ...f, ...next });

  const insert = (prefix: string, suffix = '', placeholder = '') => {
    const el = editorRef.current;
    if (!el) return;
    const { selectionStart: start, selectionEnd: end, value } = el;
    const picked = value.slice(start, end) || placeholder;
    patch({ content: value.slice(0, start) + prefix + picked + suffix + value.slice(end) });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + prefix.length, start + prefix.length + picked.length);
    });
  };

  const jumpTo = (p: Passage) => {
    const el = editorRef.current;
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    el.focus({ preventScroll: true });
    el.setSelectionRange(p.start, p.start + p.text.length);
    el.scrollTop = (p.start / Math.max(el.value.length, 1)) * el.scrollHeight - el.clientHeight / 3;
  };

  const save = async (target: 'DRAFT' | 'PUBLISHED', confirmed = false) => {
    if (!form.title.trim()) {
      toast.error('Bài chưa có tiêu đề.');
      return;
    }
    if (target === 'PUBLISHED' && !form.content.trim()) {
      toast.error('Bài chưa có nội dung nên chưa đăng được.');
      return;
    }
    if (target === 'DRAFT' && isLive && !window.confirm('Chuyển về bản nháp thì nông dân và Lavi tạm thời không đọc được bài này. Tiếp tục?')) return;
    setBusy(target);
    try {
      const { data: saved } = await apiClient.put<{ reindex_status?: string }>(apiPath, {
        title: form.title.trim(),
        summary: form.summary.trim() || null,
        content_markdown: normalizeHandbookMarkdown(form.content, classCode),
        author_name: form.author.trim() || DEFAULT_AUTHOR,
        faq_json: JSON.stringify(form.faq.filter((f) => f.question.trim() || f.answer.trim())),
        status: target,
        ...(confirmed ? { confirm_conflicts: true } : {}),
      });
      setConflicts(null);
      toast.success(target === 'PUBLISHED' ? publishedMessage(saved.reindex_status) : 'Đã lưu bản nháp.');
      await load();
    } catch (err) {
      const found = doseConflictsOf(err);
      if (found) setConflicts(found);
      else toast.error('Chưa lưu được bài: ' + getErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const acknowledge = async () => {
    setBusy('ACK');
    try {
      await apiClient.post(`${apiPath}/review-ack`);
      toast.success('Đã xác nhận bài vẫn đúng.');
      await load();
    } catch (err) {
      toast.error('Chưa xác nhận được: ' + getErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const applyAi = () => {
    try {
      const draft = parseAiDraft(aiText, classCode);
      if (!draft || !Object.values(draft).some(Boolean)) {
        toast.error('Không đọc được bài trong nội dung vừa dán. Hãy dán nguyên câu trả lời của AI.');
        return;
      }
      patch({
        ...(draft.title && { title: draft.title }),
        ...(draft.summary && { summary: draft.summary }),
        ...(draft.content && { content: draft.content }),
        ...(draft.faq && { faq: draft.faq }),
      });
      setAiOpen(false);
      setAiText('');
      toast.success('Đã điền bài từ kết quả AI. Đọc lại rồi hãy đăng.');
    } catch {
      toast.error('Kết quả AI bị thiếu hoặc hỏng. Hãy sao chép lại toàn bộ câu trả lời rồi dán.');
    }
  };

  const badge = STATUS[status] ?? STATUS.NONE;
  const fieldLabel = 'text-sm font-medium text-foreground';
  const tools = [
    { icon: Bold, label: 'In đậm', run: () => insert('**', '**', 'chữ đậm') },
    { icon: Italic, label: 'In nghiêng', run: () => insert('*', '*', 'chữ nghiêng') },
    { icon: Heading2, label: 'Tiêu đề mục', run: () => insert('\n## ', '\n', 'Tiêu đề mục') },
    { icon: Heading3, label: 'Tiêu đề mục con', run: () => insert('\n### ', '\n', 'Mục con') },
    { icon: List, label: 'Danh sách', run: () => insert('\n- ', '\n', 'Ý chính') },
    { icon: TableIcon, label: 'Bảng', run: () => insert('\n| Cột 1 | Cột 2 |\n|---|---|\n| ', ' | |\n', 'Nội dung') },
    { icon: Quote, label: 'Khung lưu ý', run: () => insert('\n> **Lưu ý:** ', '\n', 'Nội dung lưu ý') },
  ];

  return (
    <div className="min-w-0 space-y-5">
      <header className="z-20 -mx-3 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-background/95 px-3 pb-3 backdrop-blur-sm sm:-mx-5 sm:px-5 lg:sticky lg:top-0 lg:-mx-6 lg:px-6 lg:pt-3">
        <div className="flex min-w-0 items-center gap-3">
          <Button asChild variant="outline" size="icon" className="h-10 w-10 shrink-0">
            <Link to="/admin/handbook" aria-label="Về sổ tay bệnh" title="Về sổ tay bệnh">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div className="min-w-0">
            <h1 className="text-xl font-bold leading-tight text-foreground">{diseaseName}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              Bài sổ tay · cây {plantName}
              <span className={cn('rounded-full px-2 py-0.5 font-semibold', badge.className)}>{badge.label}</span>
              {dirty && <span className="font-semibold text-status-confusion">Chưa lưu</span>}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isLive && (
            <Button asChild variant="ghost" className="h-10 gap-1.5">
              <a href={`/handbook/${encodeURIComponent(classCode)}`} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-4 w-4" /> Xem trên web
              </a>
            </Button>
          )}
          <Button variant="outline" className="h-10 gap-1.5" disabled={!!busy} onClick={() => void save('DRAFT')}>
            <Save className="h-4 w-4" /> {busy === 'DRAFT' ? 'Đang lưu...' : isLive ? 'Chuyển về nháp' : 'Lưu nháp'}
          </Button>
          <Button className="h-10 gap-1.5" disabled={!!busy || (status === 'PUBLISHED' && !dirty)} onClick={() => void save('PUBLISHED')}>
            <Send className="h-4 w-4" /> {busy === 'PUBLISHED' ? 'Đang đăng...' : 'Đăng bài'}
          </Button>
        </div>
      </header>

      {status === 'NEEDS_REVIEW' && (
        <ReviewNotice
          withdrawn={data.withdrawn_knowledge_sources ?? []}
          approved={approved}
          article={form.content}
          dirty={dirty}
          acking={busy === 'ACK'}
          onJump={jumpTo}
          onAck={() => void acknowledge()}
        />
      )}

      <div className="grid min-w-0 items-start gap-5 lg:grid-cols-2">
        <div className="min-w-0 space-y-5 rounded-2xl border border-border bg-card p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-secondary/60 p-3">
            <p className="min-w-0 basis-full text-sm text-foreground">
              <strong className="font-semibold">Soạn bằng AI:</strong> sao chép câu lệnh, dán vào Gemini hoặc Claude, rồi dán kết quả về đây.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 gap-1.5"
              disabled={approved.length === 0}
              onClick={() => void copyText(buildAiPrompt(approved, diseaseName, plantName), 'Đã sao chép câu lệnh kèm các đoạn trích đã duyệt.')}
            >
              <Sparkles className="h-4 w-4" /> Sao chép câu lệnh
            </Button>
            <Button type="button" variant="outline" size="sm" className="h-9 gap-1.5" onClick={() => setAiOpen(true)}>
              <ClipboardPaste className="h-4 w-4" /> Dán kết quả
            </Button>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="hb-title" className={fieldLabel}>Tiêu đề</label>
            <Input id="hb-title" value={form.title} onChange={(e) => patch({ title: e.target.value })} className="h-10 text-sm" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="hb-summary" className={fieldLabel}>Tóm tắt (1 đến 2 câu)</label>
            <Textarea id="hb-summary" rows={3} value={form.summary} onChange={(e) => patch({ summary: e.target.value })} className="resize-y text-sm" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="hb-author" className={fieldLabel}>Người biên soạn</label>
            <Input id="hb-author" value={form.author} onChange={(e) => patch({ author: e.target.value })} className="h-10 text-sm" />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="hb-content" className={fieldLabel}>Nội dung</label>
            <div className="overflow-hidden rounded-lg border border-input focus-within:ring-1 focus-within:ring-ring">
              <div role="toolbar" aria-label="Định dạng" className="flex flex-wrap gap-1 border-b border-border bg-muted/50 p-1.5">
                {tools.map(({ icon: Icon, label, run }) => (
                  <Button key={label} type="button" variant="ghost" size="icon" className="h-9 w-9" aria-label={label} title={label} onClick={run}>
                    <Icon className="h-4 w-4" />
                  </Button>
                ))}
              </div>
              <Textarea
                id="hb-content"
                ref={editorRef}
                value={form.content}
                onChange={(e) => patch({ content: e.target.value })}
                className="min-h-[34rem] resize-y rounded-none border-0 bg-background p-4 text-sm leading-relaxed shadow-none focus-visible:ring-0"
              />
            </div>
          </div>

          <section aria-label="Câu hỏi thường gặp" className="space-y-3 border-t border-border pt-4">
            <h2 className="text-sm font-bold text-foreground">Câu hỏi thường gặp ({form.faq.length})</h2>
            {form.faq.map((item, i) => {
              const update = (next: Partial<FaqItem>) => patch({ faq: form.faq.map((f, k) => (k === i ? { ...f, ...next } : f)) });
              return (
                <div key={i} className="space-y-2 rounded-xl border border-border p-3">
                  <div className="flex items-center gap-2">
                    <Input
                      aria-label={`Câu hỏi ${i + 1}`}
                      placeholder="Câu hỏi"
                      value={item.question}
                      onChange={(e) => update({ question: e.target.value })}
                      className="h-10 text-sm font-medium"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-10 w-10 shrink-0 text-muted-foreground hover:text-destructive"
                      aria-label={`Xóa câu hỏi ${i + 1}`}
                      title="Xóa câu hỏi"
                      onClick={() => patch({ faq: form.faq.filter((_, k) => k !== i) })}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                  <Textarea
                    aria-label={`Trả lời ${i + 1}`}
                    placeholder="Câu trả lời"
                    rows={2}
                    value={item.answer}
                    onChange={(e) => update({ answer: e.target.value })}
                    className="resize-y text-sm"
                  />
                </div>
              );
            })}
            <Button type="button" variant="outline" size="sm" className="h-9 gap-1.5" onClick={() => patch({ faq: [...form.faq, { question: '', answer: '' }] })}>
              <Plus className="h-4 w-4" /> Thêm câu hỏi
            </Button>
          </section>
        </div>

        <Tabs
          value={tab}
          onValueChange={setTab}
          className="min-w-0 rounded-2xl border border-border bg-card lg:sticky lg:top-24 lg:flex lg:max-h-[calc(100vh-7rem)] lg:flex-col"
        >
          <div className="border-b border-border p-3">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="preview">Xem trước</TabsTrigger>
              <TabsTrigger value="sources">Căn cứ ({approved.length})</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="preview" className="m-0 min-h-0 overflow-y-auto p-4 sm:p-5">
            <HandbookPreview title={form.title} author={form.author} plantName={plantName} summary={form.summary} markdown={preview} faq={form.faq} />
          </TabsContent>
          <TabsContent value="sources" className="m-0 min-h-0 space-y-3 overflow-y-auto p-4 sm:p-5">
            {approved.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Bệnh này chưa có đoạn trích nào được duyệt.{' '}
                <Link to={`/admin/knowledge?classCode=${encodeURIComponent(classCode)}`} className="text-primary underline">
                  Mở trang duyệt tri thức
                </Link>
              </p>
            ) : (
              approved.map((s) => (
                <article key={s.id} className="min-w-0 space-y-2 rounded-xl border border-border p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold text-primary">
                        {UNIT_LABELS[s.unitType] ?? 'Tài liệu'}
                      </span>
                      <p className="mt-1.5 text-sm font-semibold leading-snug text-foreground">{s.sourceTitle}</p>
                      {s.organization && <p className="text-xs text-muted-foreground">{s.organization}</p>}
                    </div>
                    <div className="flex shrink-0 gap-1">
                      {safeHref(s.sourceUrl) && (
                        <Button asChild variant="ghost" size="icon" className="h-9 w-9">
                          <a href={safeHref(s.sourceUrl)} target="_blank" rel="noopener noreferrer" aria-label="Mở bài gốc" title="Mở bài gốc">
                            <ExternalLink className="h-4 w-4" />
                          </a>
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9"
                        aria-label="Sao chép đoạn này"
                        title="Sao chép đoạn này"
                        onClick={() => void copyText(s.evidenceText, 'Đã sao chép đoạn trích.')}
                      >
                        <Copy className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                  <FormattedSnippet text={s.evidenceText} />
                </article>
              ))
            )}
          </TabsContent>
        </Tabs>
      </div>

      <Dialog open={conflicts !== null} onOpenChange={(open) => !open && setConflicts(null)}>
        <DialogContent className="max-h-[85vh] w-[calc(100%-1.5rem)] max-w-lg overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Con số khác với nguồn khác</DialogTitle>
            <DialogDescription>Bài chưa được đăng. Xem số nào đúng rồi hãy đăng, vì nông dân và Lavi sẽ làm theo bài này.</DialogDescription>
          </DialogHeader>
          {conflicts && <DoseConflictList conflicts={conflicts} />}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" disabled={!!busy} onClick={() => void save('PUBLISHED', true)}>
              Bài đúng, vẫn đăng
            </Button>
            <Button type="button" onClick={() => setConflicts(null)}>
              Sửa lại bài
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={aiOpen} onOpenChange={setAiOpen}>
        <DialogContent className="w-[calc(100%-1.5rem)] max-w-xl">
          <DialogHeader>
            <DialogTitle>Dán kết quả từ AI</DialogTitle>
            <DialogDescription>Dán nguyên câu trả lời của AI. Tiêu đề, tóm tắt, nội dung và câu hỏi sẽ thay cho phần đang soạn.</DialogDescription>
          </DialogHeader>
          <Textarea aria-label="Kết quả từ AI" rows={12} value={aiText} onChange={(e) => setAiText(e.target.value)} className="text-sm" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setAiOpen(false)}>
              Hủy
            </Button>
            <Button type="button" disabled={!aiText.trim()} onClick={applyAi}>
              Điền vào bài
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AdminHandbookEditorPage;
