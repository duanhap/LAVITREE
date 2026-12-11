using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Application.DTOs;
using Lavitree.Application.Services;
using Lavitree.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Services;

/// <summary>Kỳ thống kê đã kiểm tra hợp lệ. Ngày là ngày lịch Việt Nam, đầu và cuối đều tính.</summary>
public sealed record StatsPeriod(DateOnly From, DateOnly To)
{
    public int Days => To.DayNumber - From.DayNumber + 1;
    public DateOnly PrevTo => From.AddDays(-1);
    public DateOnly PrevFrom => From.AddDays(-Days);
}

/// <summary>
/// Thống kê kinh doanh cho trang Tổng quan Admin (TASK-42, phiếu mục 2.1 và 2.2).
///
/// ĐỊNH NGHĨA SỐ LIỆU (giữ đúng phiếu, sửa ở đây thì sửa cả phiếu và tooltip trên web):
/// - Doanh thu: tổng TotalAmount của đơn COMPLETED, chưa xóa, gom theo NGÀY ĐẶT (CreatedAt, giờ VN).
///   Bảng Orders không có CompletedAt, UpdatedAt đổi mỗi lần sửa đơn nên không dùng được.
/// - Doanh thu chờ: tổng TotalAmount đơn CONFIRMED + SHIPPING đặt trong kỳ. Không cộng vào doanh thu.
/// - Số đơn: mọi đơn chưa xóa đặt trong kỳ, kể cả CANCELLED.
/// - AOV: doanh thu / số đơn COMPLETED; không có đơn COMPLETED thì null (không trả 0).
/// - Tỷ lệ hủy: đơn CANCELLED / số đơn; kỳ không có đơn thì null.
/// - Nông dân mới: User Role = FARMER tạo trong kỳ.
/// - Nông dân hoạt động: số UserId (FARMER) khác nhau có đặt đơn, tạo DiagnosisRecord, hoặc có
///   ChatSession với LastMessageAt trong kỳ. ChatSession chỉ lưu tin nhắn cuối, nên phiên chat kéo dài
///   qua nhiều kỳ chỉ được tính ở kỳ có tin nhắn cuối.
/// - Lượt chẩn đoán: DiagnosisRecord chưa xóa tạo trong kỳ. Ca OOD không lưu bản ghi nên không tính.
/// - Tỷ lệ cần chuyên gia: RequiresExpert / lượt chẩn đoán; không có lượt nào thì null.
/// - Thời gian chuyên gia xử lý: trung vị (ExpertReviewedAt − CreatedAt) theo giờ, các ca được duyệt
///   (ExpertReviewedAt) trong kỳ. Chưa có ca nào thì null.
/// - Kỳ trước: cùng số ngày, ngay trước kỳ đang xem.
///
/// MÚI GIỜ: biên kỳ là nửa đêm giờ VN, đổi sang UTC để so với cột timestamptz. Gom theo ngày dùng
/// AT TIME ZONE 'Asia/Ho_Chi_Minh' ngay trong SQL, nên đơn 23:30 UTC ngày D nằm ở ngày D+1.
///
/// HIỆU NĂNG: mọi phép cộng / đếm / gom chạy trong PostgreSQL (raw SQL có tham số hoặc LINQ dịch ra SQL).
/// Không tải danh sách đơn về RAM. Kết quả trả về chỉ vài trăm dòng tổng hợp.
/// </summary>
public class AdminStatsService
{
    public const string TimeZoneId = "Asia/Ho_Chi_Minh";
    public const int MaxRangeDays = 366;
    public const int DefaultRangeDays = 30;
    private const int TopProductLimit = 10;
    private const int TopDiseaseLimit = 8;
    private const int LowStockListLimit = 20;

    /// <summary>Thứ tự phễu đơn hàng; CANCELLED để cuối, web tách màu riêng.</summary>
    public static readonly string[] FunnelStatuses = { "PENDING", "CONFIRMED", "SHIPPING", "COMPLETED", "CANCELLED" };

    private static readonly Regex RangePattern = new(@"^(\d{1,3})d$", RegexOptions.Compiled | RegexOptions.IgnoreCase);

    private readonly LavitreeDbContext _db;

    public AdminStatsService(LavitreeDbContext db)
    {
        _db = db;
    }

    public static TimeZoneInfo VietnamTimeZone { get; } = ResolveVietnamTimeZone();

    private static TimeZoneInfo ResolveVietnamTimeZone()
    {
        try { return TimeZoneInfo.FindSystemTimeZoneById(TimeZoneId); }
        catch (TimeZoneNotFoundException)
        {
            // Windows không có ICU: dùng tên múi giờ Windows tương đương (UTC+7, không đổi giờ mùa hè)
            return TimeZoneInfo.FindSystemTimeZoneById("SE Asia Standard Time");
        }
    }

    public static DateOnly TodayInVietnam(DateTime utcNow) =>
        DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utcNow, DateTimeKind.Utc), VietnamTimeZone));

    /// <summary>Nửa đêm (00:00 giờ VN) của một ngày, đổi ra UTC.</summary>
    public static DateTime VietnamMidnightUtc(DateOnly day) =>
        DateTime.SpecifyKind(
            TimeZoneInfo.ConvertTimeToUtc(day.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified), VietnamTimeZone),
            DateTimeKind.Utc);

    /// <summary>
    /// Đọc tham số kỳ. Ưu tiên from/to (YYYY-MM-DD); không có thì range=Nd (vd 7d, 30d, 90d); mặc định 30 ngày
    /// tính đến hôm nay giờ VN. Trả thông báo lỗi tiếng Việt nếu sai.
    /// </summary>
    public static bool TryResolvePeriod(string? range, string? from, string? to, DateOnly todayVn,
        out StatsPeriod period, out string error)
    {
        period = new StatsPeriod(todayVn, todayVn);
        error = string.Empty;

        var hasFrom = !string.IsNullOrWhiteSpace(from);
        var hasTo = !string.IsNullOrWhiteSpace(to);
        DateOnly start, end;

        if (hasFrom || hasTo)
        {
            if (!hasFrom || !hasTo)
            {
                error = "Cần nhập cả ngày bắt đầu (from) và ngày kết thúc (to).";
                return false;
            }
            if (!DateOnly.TryParseExact(from!.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out start)
                || !DateOnly.TryParseExact(to!.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out end))
            {
                error = "Ngày không đúng định dạng YYYY-MM-DD (ví dụ 2026-12-10).";
                return false;
            }
        }
        else
        {
            var days = DefaultRangeDays;
            if (!string.IsNullOrWhiteSpace(range))
            {
                var m = RangePattern.Match(range.Trim());
                if (!m.Success || !int.TryParse(m.Groups[1].Value, out days) || days < 1)
                {
                    error = "Tham số range không hợp lệ. Dùng dạng 7d, 30d hoặc 90d.";
                    return false;
                }
            }
            end = todayVn;
            start = todayVn.AddDays(-(days - 1));
        }

        if (start > end)
        {
            error = "Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.";
            return false;
        }
        if (end.DayNumber - start.DayNumber + 1 > MaxRangeDays)
        {
            error = $"Kỳ thống kê tối đa {MaxRangeDays} ngày.";
            return false;
        }

        period = new StatsPeriod(start, end);
        return true;
    }

    public async Task<AdminOverviewStatsDto> GetOverviewAsync(StatsPeriod period, CancellationToken ct)
    {
        var fromUtc = VietnamMidnightUtc(period.From);
        var toUtc = VietnamMidnightUtc(period.To.AddDays(1)); // biên trên loại trừ
        var prevFromUtc = VietnamMidnightUtc(period.PrevFrom);

        // DbContext không chạy song song được, nên các truy vấn đi tuần tự (mỗi cái là một câu SQL tổng hợp).
        var orderKpi = (await _db.Database.SqlQuery<OrderKpiRow>($@"
            SELECT
              COALESCE(SUM(o.amt) FILTER (WHERE o.cur AND o.st = 'COMPLETED'), 0) AS ""Revenue"",
              COALESCE(SUM(o.amt) FILTER (WHERE NOT o.cur AND o.st = 'COMPLETED'), 0) AS ""RevenuePrev"",
              COALESCE(SUM(o.amt) FILTER (WHERE o.cur AND o.st IN ('CONFIRMED', 'SHIPPING')), 0) AS ""PendingRevenue"",
              (COUNT(*) FILTER (WHERE o.cur))::int AS ""Orders"",
              (COUNT(*) FILTER (WHERE NOT o.cur))::int AS ""OrdersPrev"",
              (COUNT(*) FILTER (WHERE o.cur AND o.st = 'COMPLETED'))::int AS ""Completed"",
              (COUNT(*) FILTER (WHERE NOT o.cur AND o.st = 'COMPLETED'))::int AS ""CompletedPrev"",
              (COUNT(*) FILTER (WHERE o.cur AND o.st = 'CANCELLED'))::int AS ""Cancelled"",
              (COUNT(*) FILTER (WHERE NOT o.cur AND o.st = 'CANCELLED'))::int AS ""CancelledPrev""
            FROM (
              SELECT ""TotalAmount"" AS amt, UPPER(""Status"") AS st, (""CreatedAt"" >= {fromUtc}) AS cur
              FROM ""Orders""
              WHERE NOT ""IsDeleted"" AND ""CreatedAt"" >= {prevFromUtc} AND ""CreatedAt"" < {toUtc}
            ) o").ToListAsync(ct)).Single();

        var revenueRows = await _db.Database.SqlQuery<DailyRevenueRow>($@"
            SELECT
              to_char((""CreatedAt"" AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, 'YYYY-MM-DD') AS ""Day"",
              COALESCE(SUM(""TotalAmount"") FILTER (WHERE UPPER(""Status"") = 'COMPLETED' AND UPPER(""PaymentMethod"") <> 'VIETQR'), 0) AS ""Cod"",
              COALESCE(SUM(""TotalAmount"") FILTER (WHERE UPPER(""Status"") = 'COMPLETED' AND UPPER(""PaymentMethod"") = 'VIETQR'), 0) AS ""Vietqr"",
              COUNT(*)::int AS ""Orders""
            FROM ""Orders""
            WHERE NOT ""IsDeleted"" AND ""CreatedAt"" >= {fromUtc} AND ""CreatedAt"" < {toUtc}
            GROUP BY 1").ToListAsync(ct);

        var funnelRows = await _db.Database.SqlQuery<StatusCountRow>($@"
            SELECT UPPER(""Status"") AS ""Status"", COUNT(*)::int AS ""Count""
            FROM ""Orders""
            WHERE NOT ""IsDeleted"" AND ""CreatedAt"" >= {fromUtc} AND ""CreatedAt"" < {toUtc}
            GROUP BY 1").ToListAsync(ct);

        // Doanh thu theo giá lúc đặt (OrderItems.UnitPrice), không theo Products.Price hiện tại.
        var productRows = await _db.Database.SqlQuery<TopProductRow>($@"
            SELECT p.""Id"" AS ""ProductId"", p.""Name"" AS ""Name"",
                   SUM(i.""Quantity"")::int AS ""Quantity"",
                   SUM(i.""Quantity"" * i.""UnitPrice"") AS ""Revenue"",
                   p.""StockQuantity"" AS ""StockQuantity"", p.""IsAllowed"" AS ""IsAllowed"",
                   p.""Availability"" AS ""Availability"", p.""Price"" AS ""Price""
            FROM ""OrderItems"" i
            JOIN ""Orders"" o ON o.""Id"" = i.""OrderId""
            JOIN ""Products"" p ON p.""Id"" = i.""ProductId""
            WHERE NOT o.""IsDeleted"" AND UPPER(o.""Status"") = 'COMPLETED'
              AND o.""CreatedAt"" >= {fromUtc} AND o.""CreatedAt"" < {toUtc}
            GROUP BY p.""Id"", p.""Name"", p.""StockQuantity"", p.""IsAllowed"", p.""Availability"", p.""Price""
            ORDER BY ""Revenue"" DESC, ""Quantity"" DESC, p.""Id""
            LIMIT {TopProductLimit}").ToListAsync(ct);

        var diagKpi = (await _db.Database.SqlQuery<DiagnosisKpiRow>($@"
            SELECT
              (COUNT(*) FILTER (WHERE ""CreatedAt"" >= {fromUtc}))::int AS ""Diagnoses"",
              (COUNT(*) FILTER (WHERE ""CreatedAt"" < {fromUtc}))::int AS ""DiagnosesPrev"",
              (COUNT(*) FILTER (WHERE ""CreatedAt"" >= {fromUtc} AND ""RequiresExpert""))::int AS ""RequiresExpert""
            FROM ""DiagnosisRecords""
            WHERE NOT ""IsDeleted"" AND ""CreatedAt"" >= {prevFromUtc} AND ""CreatedAt"" < {toUtc}").ToListAsync(ct)).Single();

        var diagnosisRows = await _db.Database.SqlQuery<DailyDiagnosisRow>($@"
            SELECT
              to_char((""CreatedAt"" AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, 'YYYY-MM-DD') AS ""Day"",
              COUNT(*)::int AS ""Count"",
              (COUNT(*) FILTER (WHERE ""IsUncertain""))::int AS ""Uncertain"",
              (COUNT(*) FILTER (WHERE ""RequiresExpert""))::int AS ""RequiresExpert""
            FROM ""DiagnosisRecords""
            WHERE NOT ""IsDeleted"" AND ""CreatedAt"" >= {fromUtc} AND ""CreatedAt"" < {toUtc}
            GROUP BY 1").ToListAsync(ct);

        var diseaseRows = await _db.Database.SqlQuery<TopDiseaseRow>($@"
            SELECT d.""Id"" AS ""DiseaseId"", d.""CommonNameVi"" AS ""Name"", pc.""Name"" AS ""PlantName"", COUNT(*)::int AS ""Count""
            FROM ""DiagnosisRecords"" r
            JOIN ""Diseases"" d ON d.""Id"" = r.""DiseaseId""
            LEFT JOIN ""PlantCategories"" pc ON pc.""Id"" = d.""PlantId""
            WHERE NOT r.""IsDeleted"" AND r.""CreatedAt"" >= {fromUtc} AND r.""CreatedAt"" < {toUtc}
            GROUP BY d.""Id"", d.""CommonNameVi"", pc.""Name""
            ORDER BY ""Count"" DESC, d.""Id""
            LIMIT {TopDiseaseLimit}").ToListAsync(ct);

        var expertMedian = (await _db.Database.SqlQuery<NullableDoubleRow>($@"
            SELECT (percentile_cont(0.5) WITHIN GROUP (
                     ORDER BY EXTRACT(EPOCH FROM (""ExpertReviewedAt"" - ""CreatedAt"")) / 3600.0))::double precision AS ""Value""
            FROM ""DiagnosisRecords""
            WHERE NOT ""IsDeleted"" AND ""RequiresExpert"" AND ""ExpertReviewedAt"" IS NOT NULL
              AND ""ExpertReviewedAt"" >= {fromUtc} AND ""ExpertReviewedAt"" < {toUtc}").ToListAsync(ct)).Single().Value;

        var farmerKpi = (await _db.Database.SqlQuery<FarmerKpiRow>($@"
            SELECT
              (SELECT COUNT(*) FROM ""Users"" u
                 WHERE u.""Role"" = 'FARMER' AND NOT u.""IsDeleted"" AND u.""CreatedAt"" >= {fromUtc} AND u.""CreatedAt"" < {toUtc})::int AS ""NewFarmers"",
              (SELECT COUNT(*) FROM ""Users"" u
                 WHERE u.""Role"" = 'FARMER' AND NOT u.""IsDeleted"" AND u.""CreatedAt"" >= {prevFromUtc} AND u.""CreatedAt"" < {fromUtc})::int AS ""NewFarmersPrev"",
              (COUNT(DISTINCT a.uid) FILTER (WHERE a.at >= {fromUtc}))::int AS ""Active"",
              (COUNT(DISTINCT a.uid) FILTER (WHERE a.at < {fromUtc}))::int AS ""ActivePrev""
            FROM (
              SELECT ""UserId"" AS uid, ""CreatedAt"" AS at FROM ""Orders""
                WHERE NOT ""IsDeleted"" AND ""CreatedAt"" >= {prevFromUtc} AND ""CreatedAt"" < {toUtc}
              UNION ALL
              SELECT ""UserId"", ""CreatedAt"" FROM ""DiagnosisRecords""
                WHERE ""UserId"" IS NOT NULL AND NOT ""IsDeleted"" AND ""CreatedAt"" >= {prevFromUtc} AND ""CreatedAt"" < {toUtc}
              UNION ALL
              SELECT ""UserId"", ""LastMessageAt"" FROM ""ChatSessions""
                WHERE NOT ""IsDeleted"" AND ""LastMessageAt"" >= {prevFromUtc} AND ""LastMessageAt"" < {toUtc}
            ) a
            JOIN ""Users"" u ON u.""Id"" = a.uid AND u.""Role"" = 'FARMER' AND NOT u.""IsDeleted""").ToListAsync(ct)).Single();

        var pendingEscalations = await _db.DiagnosisRecords.AsNoTracking()
            .CountAsync(r => !r.IsDeleted && r.RequiresExpert && r.ExpertReviewedAt == null, ct);

        var pendingKnowledge = await _db.KnowledgeSources.AsNoTracking()
            .CountAsync(s => !s.IsDeleted && !s.IsManualApproved, ct);

        // Cùng điều kiện với InventoryRules.IsLowStock, viết dạng EF để lọc trong SQL.
        var lowStockQuery = _db.Products.AsNoTracking()
            .Where(p => !p.IsDeleted
                        && p.IsAllowed
                        && p.Availability.Trim().ToUpper() != InventoryRules.NotSoldAvailability
                        && p.Price > 0
                        && p.StockQuantity < InventoryRules.LowStockThreshold);
        var lowStockCount = await lowStockQuery.CountAsync(ct);
        var lowStockItems = await lowStockQuery
            .OrderBy(p => p.StockQuantity).ThenBy(p => p.Name)
            .Take(LowStockListLimit)
            .Select(p => new LowStockItemDto { ProductId = p.Id, Name = p.Name, StockQuantity = p.StockQuantity })
            .ToListAsync(ct);

        // ---- Ghép kết quả (chỉ trên các dòng đã tổng hợp) ----
        var revenueByDay = revenueRows.ToDictionary(r => r.Day);
        var diagnosisByDay = diagnosisRows.ToDictionary(r => r.Day);
        var dailyRevenue = new List<DailyRevenuePointDto>(period.Days);
        var dailyDiagnoses = new List<DailyDiagnosisPointDto>(period.Days);
        for (var day = period.From; day <= period.To; day = day.AddDays(1))
        {
            var key = FormatDay(day);
            // Ngày không có dữ liệu vẫn có điểm 0 để biểu đồ không nối thẳng qua chỗ trống.
            revenueByDay.TryGetValue(key, out var rv);
            diagnosisByDay.TryGetValue(key, out var dg);
            dailyRevenue.Add(new DailyRevenuePointDto
            {
                Date = key,
                CodRevenue = rv?.Cod ?? 0,
                VietqrRevenue = rv?.Vietqr ?? 0,
                Orders = rv?.Orders ?? 0,
            });
            dailyDiagnoses.Add(new DailyDiagnosisPointDto
            {
                Date = key,
                Count = dg?.Count ?? 0,
                Uncertain = dg?.Uncertain ?? 0,
                RequiresExpert = dg?.RequiresExpert ?? 0,
            });
        }

        var funnelByStatus = funnelRows.ToDictionary(r => r.Status, r => r.Count);

        return new AdminOverviewStatsDto
        {
            Range = new StatsRangeDto
            {
                From = FormatDay(period.From),
                To = FormatDay(period.To),
                PrevFrom = FormatDay(period.PrevFrom),
                PrevTo = FormatDay(period.PrevTo),
                Days = period.Days,
                Timezone = TimeZoneId,
            },
            Kpis = new OverviewKpisDto
            {
                Revenue = orderKpi.Revenue,
                RevenuePrev = orderKpi.RevenuePrev,
                PendingRevenue = orderKpi.PendingRevenue,
                Orders = orderKpi.Orders,
                OrdersPrev = orderKpi.OrdersPrev,
                CompletedOrders = orderKpi.Completed,
                CancelledOrders = orderKpi.Cancelled,
                CancelledOrdersPrev = orderKpi.CancelledPrev,
                Aov = orderKpi.Completed > 0 ? Math.Round(orderKpi.Revenue / orderKpi.Completed, 0) : null,
                AovPrev = orderKpi.CompletedPrev > 0 ? Math.Round(orderKpi.RevenuePrev / orderKpi.CompletedPrev, 0) : null,
                CancelRatePct = Pct(orderKpi.Cancelled, orderKpi.Orders),
                CancelRatePctPrev = Pct(orderKpi.CancelledPrev, orderKpi.OrdersPrev),
                NewFarmers = farmerKpi.NewFarmers,
                NewFarmersPrev = farmerKpi.NewFarmersPrev,
                ActiveFarmers = farmerKpi.Active,
                ActiveFarmersPrev = farmerKpi.ActivePrev,
                Diagnoses = diagKpi.Diagnoses,
                DiagnosesPrev = diagKpi.DiagnosesPrev,
                ExpertRequiredPct = Pct(diagKpi.RequiresExpert, diagKpi.Diagnoses),
                PendingEscalations = pendingEscalations,
                ExpertMedianHours = expertMedian.HasValue ? Math.Round(expertMedian.Value, 1) : null,
                PendingKnowledgeSources = pendingKnowledge,
            },
            DailyRevenue = dailyRevenue,
            OrderFunnel = FunnelStatuses
                .Select(s => new OrderFunnelItemDto { Status = s, Count = funnelByStatus.GetValueOrDefault(s) })
                .ToList(),
            TopProducts = productRows.Select(p => new TopProductDto
            {
                ProductId = p.ProductId,
                Name = p.Name,
                Quantity = p.Quantity,
                Revenue = p.Revenue,
                StockQuantity = p.StockQuantity,
                LowStock = InventoryRules.IsLowStock(p.IsAllowed, p.Availability, p.Price, p.StockQuantity),
            }).ToList(),
            DailyDiagnoses = dailyDiagnoses,
            TopDiseases = diseaseRows.Select(d => new TopDiseaseDto { DiseaseId = d.DiseaseId, Name = d.Name, PlantName = d.PlantName, Count = d.Count }).ToList(),
            Inventory = new InventoryAlertDto
            {
                LowStockThreshold = InventoryRules.LowStockThreshold,
                LowStockCount = lowStockCount,
                LowStockItems = lowStockItems,
            },
        };
    }

    private static string FormatDay(DateOnly d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    /// <summary>Tỷ lệ % làm tròn 1 chữ số; mẫu số 0 thì null (không chia cho 0).</summary>
    private static double? Pct(int numerator, int denominator) =>
        denominator > 0 ? Math.Round(numerator * 100.0 / denominator, 1) : null;

    // Kiểu dòng cho SqlQuery: tên thuộc tính khớp tên cột trong câu SELECT.
    private sealed class OrderKpiRow
    {
        public decimal Revenue { get; set; }
        public decimal RevenuePrev { get; set; }
        public decimal PendingRevenue { get; set; }
        public int Orders { get; set; }
        public int OrdersPrev { get; set; }
        public int Completed { get; set; }
        public int CompletedPrev { get; set; }
        public int Cancelled { get; set; }
        public int CancelledPrev { get; set; }
    }

    private sealed class DailyRevenueRow
    {
        public string Day { get; set; } = string.Empty;
        public decimal Cod { get; set; }
        public decimal Vietqr { get; set; }
        public int Orders { get; set; }
    }

    private sealed class StatusCountRow
    {
        public string Status { get; set; } = string.Empty;
        public int Count { get; set; }
    }

    private sealed class TopProductRow
    {
        public int ProductId { get; set; }
        public string Name { get; set; } = string.Empty;
        public int Quantity { get; set; }
        public decimal Revenue { get; set; }
        public int StockQuantity { get; set; }
        public bool IsAllowed { get; set; }
        public string? Availability { get; set; }
        public decimal Price { get; set; }
    }

    private sealed class DiagnosisKpiRow
    {
        public int Diagnoses { get; set; }
        public int DiagnosesPrev { get; set; }
        public int RequiresExpert { get; set; }
    }

    private sealed class DailyDiagnosisRow
    {
        public string Day { get; set; } = string.Empty;
        public int Count { get; set; }
        public int Uncertain { get; set; }
        public int RequiresExpert { get; set; }
    }

    private sealed class TopDiseaseRow
    {
        public int DiseaseId { get; set; }
        public string Name { get; set; } = string.Empty;
        public string? PlantName { get; set; }
        public int Count { get; set; }
    }

    private sealed class NullableDoubleRow
    {
        public double? Value { get; set; }
    }

    private sealed class FarmerKpiRow
    {
        public int NewFarmers { get; set; }
        public int NewFarmersPrev { get; set; }
        public int Active { get; set; }
        public int ActivePrev { get; set; }
    }
}
