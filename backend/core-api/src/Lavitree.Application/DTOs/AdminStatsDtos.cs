using System.Collections.Generic;

namespace Lavitree.Application.DTOs;

/// <summary>
/// Phản hồi GET /api/v1/admin/stats/overview (TASK-42). Định nghĩa từng số: xem AdminStatsService.
/// Không chứa thông tin cá nhân (tên, email, SĐT, địa chỉ): chỉ có số đếm, tổng tiền, tên thuốc, tên bệnh.
/// </summary>
public class AdminOverviewStatsDto
{
    public StatsRangeDto Range { get; set; } = new();
    public OverviewKpisDto Kpis { get; set; } = new();
    public List<DailyRevenuePointDto> DailyRevenue { get; set; } = new();
    public List<OrderFunnelItemDto> OrderFunnel { get; set; } = new();
    public List<TopProductDto> TopProducts { get; set; } = new();
    public List<DailyDiagnosisPointDto> DailyDiagnoses { get; set; } = new();
    public List<TopDiseaseDto> TopDiseases { get; set; } = new();
    public InventoryAlertDto Inventory { get; set; } = new();
}

public class StatsRangeDto
{
    public string From { get; set; } = string.Empty;
    public string To { get; set; } = string.Empty;
    public string PrevFrom { get; set; } = string.Empty;
    public string PrevTo { get; set; } = string.Empty;
    public int Days { get; set; }
    public string Timezone { get; set; } = "Asia/Ho_Chi_Minh";
}

public class OverviewKpisDto
{
    public decimal Revenue { get; set; }
    public decimal RevenuePrev { get; set; }
    public decimal PendingRevenue { get; set; }
    public int Orders { get; set; }
    public int OrdersPrev { get; set; }
    public int CompletedOrders { get; set; }
    public int CancelledOrders { get; set; }
    public int CancelledOrdersPrev { get; set; }
    /// <summary>null khi không có đơn COMPLETED (không trả 0 giả).</summary>
    public decimal? Aov { get; set; }
    public decimal? AovPrev { get; set; }
    /// <summary>null khi kỳ không có đơn nào.</summary>
    public double? CancelRatePct { get; set; }
    public double? CancelRatePctPrev { get; set; }
    public int NewFarmers { get; set; }
    public int NewFarmersPrev { get; set; }
    public int ActiveFarmers { get; set; }
    public int ActiveFarmersPrev { get; set; }
    public int Diagnoses { get; set; }
    public int DiagnosesPrev { get; set; }
    /// <summary>null khi kỳ không có lượt chẩn đoán.</summary>
    public double? ExpertRequiredPct { get; set; }
    /// <summary>Số ca đang chờ chuyên gia tại thời điểm gọi (không phụ thuộc kỳ).</summary>
    public int PendingEscalations { get; set; }
    /// <summary>null khi trong kỳ chưa có ca nào được chuyên gia duyệt.</summary>
    public double? ExpertMedianHours { get; set; }
    /// <summary>Đoạn tri thức chưa duyệt (tại thời điểm gọi), để trang tổng quan khỏi tải toàn bộ danh sách chỉ để đếm.</summary>
    public int PendingKnowledgeSources { get; set; }
}

public class DailyRevenuePointDto
{
    public string Date { get; set; } = string.Empty;
    public decimal CodRevenue { get; set; }
    public decimal VietqrRevenue { get; set; }
    public int Orders { get; set; }
}

public class OrderFunnelItemDto
{
    public string Status { get; set; } = string.Empty;
    public int Count { get; set; }
}

public class TopProductDto
{
    public int ProductId { get; set; }
    public string Name { get; set; } = string.Empty;
    public int Quantity { get; set; }
    public decimal Revenue { get; set; }
    public int StockQuantity { get; set; }
    public bool LowStock { get; set; }
}

public class DailyDiagnosisPointDto
{
    public string Date { get; set; } = string.Empty;
    public int Count { get; set; }
    public int Uncertain { get; set; }
    public int RequiresExpert { get; set; }
}

public class TopDiseaseDto
{
    public int DiseaseId { get; set; }
    public string Name { get; set; } = string.Empty;
    /// <summary>Tên cây, để phân biệt các lớp trùng tên (vd nhiều lớp "Cây khỏe mạnh").</summary>
    public string? PlantName { get; set; }
    public int Count { get; set; }
}

public class InventoryAlertDto
{
    public int LowStockThreshold { get; set; }
    public int LowStockCount { get; set; }
    public List<LowStockItemDto> LowStockItems { get; set; } = new();
}

public class LowStockItemDto
{
    public int ProductId { get; set; }
    public string Name { get; set; } = string.Empty;
    public int StockQuantity { get; set; }
}

/// <summary>
/// Số việc đang chờ admin, không phụ thuộc kỳ thống kê. Dùng cho số trên menu trái và "Việc cần làm".
/// </summary>
public class AdminTodoCountsDto
{
    /// <summary>Đơn ở trạng thái PENDING (chờ xác nhận).</summary>
    public int? PendingOrders { get; set; }
    /// <summary>Thuốc đang bán có tồn dưới ngưỡng (cùng điều kiện InventoryRules.IsLowStock).</summary>
    public int? LowStockCount { get; set; }
    public int LowStockThreshold { get; set; }
    /// <summary>Đoạn tri thức chưa được duyệt.</summary>
    public int PendingKnowledgeSources { get; set; }
    /// <summary>Bài sổ tay bị đánh dấu NEEDS_REVIEW (nguồn thay đổi).</summary>
    public int HandbookNeedsReview { get; set; }
    /// <summary>Thuốc còn thiếu liều hoặc có liều cần xem lại; null với quản trị viên vì liều là việc của chuyên gia.</summary>
    public int? ProductsNeedingDose { get; set; }
    /// <summary>Vật tư trong bài báo chờ chuyên gia gắn hoặc bỏ qua.</summary>
    public int PendingProductSuggestions { get; set; }
    /// <summary>Thuốc chuyên gia nhờ thêm vào kho; null với người không quản lý kho.</summary>
    public int? ProductRequests { get; set; }
    /// <summary>Ca khám ảnh cần chuyên gia mà chưa thẩm định.</summary>
    public int PendingEscalations { get; set; }
}
