namespace Lavitree.Domain.Entities;

/// <summary>
/// Trạng thái của một gợi ý vật tư. Chuyên gia quyết định thuốc nào trị bệnh nào, quản trị viên chỉ thêm thuốc vào kho:
/// PENDING → (kho chưa có) REQUESTED → quản trị viên thêm: STOCKED, hoặc không nhập: DECLINED → chuyên gia gắn: LINKED.
/// </summary>
public static class ProductSuggestionStatus
{
    public const string Pending = "PENDING";
    /// <summary>Chuyên gia nhờ thêm thuốc này vào kho, đang chờ quản trị viên.</summary>
    public const string Requested = "REQUESTED";
    /// <summary>Quản trị viên đã thêm vào kho, đang chờ chuyên gia gắn với bệnh.</summary>
    public const string Stocked = "STOCKED";
    /// <summary>Quản trị viên không nhập thuốc này; chuyên gia gắn thuốc khác hoặc bỏ qua.</summary>
    public const string Declined = "DECLINED";
    public const string Linked = "LINKED";
    /// <summary>Dữ liệu cũ: sản phẩm tạo thẳng từ gợi ý và gắn luôn bệnh.</summary>
    public const string Added = "ADDED";
    public const string Dismissed = "DISMISSED";

    /// <summary>Chưa gắn cũng chưa bỏ qua.</summary>
    public static readonly string[] Open = { Pending, Requested, Stocked, Declined };

    /// <summary>Đang chờ chuyên gia làm.</summary>
    public static readonly string[] WaitingForExpert = { Pending, Stocked, Declined };
}
