using Lavitree.Domain.Entities;

namespace Lavitree.Application.Interfaces;

public interface IVisionInferenceLogWriter
{
    /// <summary>Ghi 1 dòng log. KHÔNG BAO GIỜ ném lỗi: lỗi chỉ LogWarning để không làm hỏng request của nông dân.</summary>
    Task WriteAsync(VisionInferenceLog log);
}
