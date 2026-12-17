using Lavitree.Domain.Entities;

namespace Lavitree.Application.Interfaces.Repositories;

public interface IProductSuggestionRepository
{
    /// <summary>Cặp (mã bệnh, cụm từ) Admin đã bỏ qua, chỉ đọc.</summary>
    Task<List<(string ModelClass, string MentionText)>> GetDismissedMentionsAsync(
        IReadOnlyCollection<string> modelClasses, CancellationToken cancellationToken);

    void Add(ProductSuggestion suggestion);
}
