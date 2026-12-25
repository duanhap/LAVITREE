namespace Lavitree.Application.Interfaces;

/// <summary>Ý kiến thứ hai về cây trong ảnh (Gemini, qua agent-service). Chỉ nói cây, không nói bệnh.</summary>
public interface IPlantCheckService
{
    /// <summary>
    /// Mã cây trong <c>PlantHints</c>, "other" (cây ngoài danh sách), "not_plant" hoặc "unsure".
    /// null khi đang tắt, lỗi hoặc quá hạn chờ: người gọi giữ kết quả như cũ. Chỉ ném lỗi khi người dùng tự hủy.
    /// </summary>
    Task<string?> IdentifyAsync(byte[] image, string mimeType, CancellationToken cancellationToken = default);
}
