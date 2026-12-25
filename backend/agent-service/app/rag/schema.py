from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field

class KnowledgeRecord(BaseModel):
    """Bản ghi tri thức khuyến nông từ CSDL PostgreSQL (SSOT) hoặc CSV seed."""
    id: str
    model_class: str
    plant_name: str = ""
    disease_name: str = ""
    source_title: str = ""
    organization: str = ""
    source_url: str = ""
    evidence_text: str
    unit_type: str = "SUMMARY"
    is_verbatim: bool = False
    is_manual_approved: bool = True
    source_scope: str = ""
    published_date: str = ""

class RetrievalChunk(BaseModel):
    """Một đoạn tri thức trích dẫn được xếp hạng từ Hybrid RAG."""
    source_id: str
    text: str
    source_title: str
    organization: str
    source_url: str
    model_class: str = ""
    plant_name: str = ""
    disease_name: str = ""
    unit_type: str = "SUMMARY"
    is_verbatim: bool = False
    rrf_score: float = 0.0
    rerank_score: Optional[float] = None
    # Tài liệu có cùng nội dung với đoạn Sổ tay này: không đưa cho mô hình đọc, chỉ hiện link kèm
    also_sources: List["RetrievalChunk"] = Field(default_factory=list)
    bm25_rank: Optional[int] = None
    vector_rank: Optional[int] = None
    source_scope: str = ""
    published_date: str = ""

class RetrievalResult(BaseModel):
    """Kết quả trả về chuẩn của Facade RAG phục vụ FastMCP Tool lookup_disease_knowledge."""
    disease_code: str
    disease_name: str
    top_chunks: List[RetrievalChunk] = Field(default_factory=list)
    low_confidence_retrieval: bool = False
    diagnostics: Optional[Dict[str, Any]] = None

class ParagraphItem(BaseModel):
    id: str = Field(..., min_length=1, max_length=50, description="Mã định danh đoạn trích")
    text: str = Field(..., min_length=1, max_length=5000, description="Nội dung văn bản đoạn trích (tối đa 5000 ký tự, khớp bộ lọc của Core)")

class MentionItem(BaseModel):
    text: str = Field(..., max_length=200, description="Cụm từ nguyên văn xuất hiện trong đoạn")
    kind: str = Field(..., description="CHEMICAL | BIOLOGICAL | SUPPLY | PRACTICE")

class SuggestedParagraph(BaseModel):
    id: str
    unit_type: str  # SYMPTOMS | CAUSE_CONDITIONS | PREVENTION | TREATMENT
    mentions: List[MentionItem] = Field(default_factory=list)

class SuggestedMetadata(BaseModel):
    model_class: Optional[str] = None
    source_title: Optional[str] = None
    organization: Optional[str] = None
    published_date: Optional[str] = None

class LabelParagraphsRequest(BaseModel):
    model_class: Optional[str] = Field(default=None, max_length=100, description="Mã bệnh (tùy chọn, ví dụ: Tomato___Late_blight)")
    paragraphs: List[ParagraphItem] = Field(..., min_length=1, max_length=200, description="Danh sách đoạn văn bản cần gán nhãn (tối đa 200 đoạn)")

class LabelParagraphsResponse(BaseModel):
    suggestions: List[SuggestedParagraph] = Field(default_factory=list)
    metadata: Optional[SuggestedMetadata] = None
    ai_suggestion_available: bool = True

class SegmentItem(BaseModel):
    id: str = Field(..., description="Mã định danh đoạn P1, P2...")
    text: str = Field(..., min_length=1, max_length=10000, description="Nội dung đoạn trích hoàn chỉnh")
    unit_type: str = Field(default="SUMMARY", description="SYMPTOMS | CAUSE_CONDITIONS | PREVENTION | TREATMENT | SUMMARY")
    model_class: Optional[str] = Field(default=None, description="Bệnh mà riêng đoạn này nói tới (bài có thể gồm nhiều bệnh)")
    mentions: List[MentionItem] = Field(default_factory=list)

class SegmentArticleRequest(BaseModel):
    article_text: str = Field(..., min_length=10, max_length=50000, description="Toàn bộ nội dung văn bản bài báo thô hoặc markdown")
    model_class: Optional[str] = Field(default=None, max_length=100, description="Mã bệnh (tùy chọn)")
    source_url: Optional[str] = Field(default=None, max_length=1000, description="URL bài viết gốc")

class SegmentArticleResponse(BaseModel):
    segments: List[SegmentItem] = Field(default_factory=list)
    metadata: Optional[SuggestedMetadata] = None
    ai_available: bool = True
