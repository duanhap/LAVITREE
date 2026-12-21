using System.IO;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Application.DTOs;

namespace Lavitree.Application.Interfaces;

public interface IAiVisionService
{
    Task<AiPredictionResponse> PredictAsync(Stream imageStream, string fileName, bool includeHeatmap = true, CancellationToken cancellationToken = default, string? plant = null);

    /// <summary>TASK-44: GET /health của ai-service. Ném lỗi nếu không trả lời; người gọi tự đặt timeout.</summary>
    Task<AiHealthResponse> GetHealthAsync(CancellationToken cancellationToken = default);
}
