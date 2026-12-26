namespace Lavitree.Application.Services;

/// <summary>
/// Quy tắc "thuốc sắp hết hàng" dùng chung (TASK-42). Trang tổng quan Admin đọc ngưỡng từ API
/// (inventory.lowStockThreshold), nên con số chỉ nằm ở đây, không chép sang web.
/// </summary>
public static class InventoryRules
{
    /// <summary>Tồn kho dưới ngưỡng này thì cảnh báo sắp hết.</summary>
    public const int LowStockThreshold = 10;

    public const string NotSoldAvailability = "NOT_SOLD";

    /// <summary>Trần chống gõ nhầm (UAT 26/12: giá 20 chữ số vẫn lưu được). Khớp productNumbers.ts ở web.</summary>
    public const decimal MaxPrice = 1_000_000_000;
    public const int MaxStock = 1_000_000;

    public static string? PriceError(decimal price) =>
        price is < 0 or > MaxPrice ? "Giá bán phải từ 0 đến 1.000.000.000 đồng." : null;

    public static string? StockError(int stock) =>
        stock is < 0 or > MaxStock ? "Tồn kho phải từ 0 đến 1.000.000." : null;

    /// <summary>
    /// Sắp hết khi: đang được phép bán, không phải hàng "không bán" (NOT_SOLD), có giá &gt; 0
    /// (giá 0 là vật tư kỹ thuật / chỉ tư vấn) và tồn kho dưới ngưỡng.
    /// Truy vấn EF trong AdminStatsService viết lại đúng các điều kiện này để chạy trong SQL.
    /// </summary>
    public static bool IsLowStock(bool isAllowed, string? availability, decimal price, int stockQuantity) =>
        isAllowed
        && !string.Equals(availability?.Trim(), NotSoldAvailability, System.StringComparison.OrdinalIgnoreCase)
        && price > 0
        && stockQuantity < LowStockThreshold;
}
