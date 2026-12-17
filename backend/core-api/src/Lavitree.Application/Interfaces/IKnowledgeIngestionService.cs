using Lavitree.Application.Common;
using Lavitree.Application.DTOs;

namespace Lavitree.Application.Interfaces;

/// <summary>Nhập bài báo vào kho tri thức theo hai bước: dán bài rồi tick chọn đoạn nguyên văn để duyệt.</summary>
public interface IKnowledgeIngestionService
{
    /// <summary>Bước 1: cắt bài thành đoạn (Agent, lỗi thì theo quy tắc), gán nhãn, lưu phiên tạm 1 giờ.</summary>
    Task<ServiceResult<IngestArticleResponseDto>> IngestAsync(IngestArticleRequestDto dto, CancellationToken cancellationToken);

    /// <summary>
    /// Bước 2: kiểm tra nguyên văn và hạn mức trích dẫn, lưu các đoạn đã chọn vào KnowledgeSources,
    /// lưu gợi ý vật tư vào ProductSuggestions trong cùng giao dịch, rồi báo Agent đánh chỉ mục lại.
    /// </summary>
    Task<ServiceResult<CommitIngestionResponseDto>> CommitAsync(
        string ingestionId, CommitIngestionRequestDto dto, CancellationToken cancellationToken);
}
