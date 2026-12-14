using System;
using System.Collections.Generic;
using System.Text.Json.Serialization;

namespace Lavitree.Application.DTOs;

// =============================================================================
// TASK-49: DTOs bộ lập lịch Kế hoạch chăm vườn
// =============================================================================

public class CareScheduleBusyDateDto
{
    [JsonPropertyName("date")]
    public DateOnly Date { get; set; }

    [JsonPropertyName("note")]
    public string? Note { get; set; }
}

public class CareSchedulePreferencesDto
{
    /// <summary>Thứ bận cố định: 1 = Thứ 2 … 7 = Chủ nhật.</summary>
    [JsonPropertyName("busy_weekdays")]
    public List<int> BusyWeekdays { get; set; } = new();

    /// <summary>Ngày bận cụ thể (chỉ trả về ngày từ hôm nay trở đi).</summary>
    [JsonPropertyName("busy_dates")]
    public List<CareScheduleBusyDateDto> BusyDates { get; set; } = new();

    [JsonPropertyName("max_sprays_per_day")]
    public int MaxSpraysPerDay { get; set; } = 1;

    /// <summary>SANG_SOM | CHIEU_MAT | null.</summary>
    [JsonPropertyName("preferred_time_of_day")]
    public string? PreferredTimeOfDay { get; set; }
}

public class SchedulePreviewRequest
{
    [JsonPropertyName("product_ids")]
    public List<int> ProductIds { get; set; } = new();

    /// <summary>Mặc định hôm nay (giờ Việt Nam).</summary>
    [JsonPropertyName("start_date")]
    public DateOnly? StartDate { get; set; }
}

public class ScheduleApplyRequest : SchedulePreviewRequest
{
    /// <summary>Mã bản nháp đã xem. Server tính lại; khác thì 409 SCHEDULE_STALE.</summary>
    [JsonPropertyName("fingerprint")]
    public string Fingerprint { get; set; } = string.Empty;

    [JsonPropertyName("row_version")]
    public uint? RowVersion { get; set; }
}

public class InternalScheduleProposalRequest : SchedulePreviewRequest
{
    /// <summary>Ngày bận người dùng vừa nói trong chat, chỉ dùng cho lần gợi ý này, không lưu (tối đa 14 ngày).</summary>
    [JsonPropertyName("extra_busy_dates")]
    public List<DateOnly>? ExtraBusyDates { get; set; }

    [JsonPropertyName("trace_id")]
    public string TraceId { get; set; } = string.Empty;

    [JsonPropertyName("conversation_id")]
    public string ConversationId { get; set; } = string.Empty;

    [JsonPropertyName("idempotency_key")]
    public string? IdempotencyKey { get; set; }
}

public class ScheduleStepDto
{
    [JsonPropertyName("step_type")]
    public string StepType { get; set; } = "SPRAY";

    [JsonPropertyName("scheduled_date")]
    public DateOnly ScheduledDate { get; set; }

    [JsonPropertyName("time_of_day")]
    public string? TimeOfDay { get; set; }

    [JsonPropertyName("product_id")]
    public int? ProductId { get; set; }

    [JsonPropertyName("product_name")]
    public string? ProductName { get; set; }

    [JsonPropertyName("dosage_text")]
    public string? DosageText { get; set; }

    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    /// <summary>Mã lý do cố định, VD "MOVED_RAIN:2026-12-14→2026-12-15", "LATE_INTERVAL".</summary>
    [JsonPropertyName("reasons")]
    public List<string> Reasons { get; set; } = new();

    [JsonPropertyName("forecast_available")]
    public bool? ForecastAvailable { get; set; }
}

public class ScheduleWarningDto
{
    [JsonPropertyName("code")]
    public string Code { get; set; } = string.Empty;

    [JsonPropertyName("product_id")]
    public int? ProductId { get; set; }

    [JsonPropertyName("product_name")]
    public string? ProductName { get; set; }

    [JsonPropertyName("detail")]
    public string? Detail { get; set; }
}

public class ScheduleWeatherInfoDto
{
    /// <summary>Có dự báo dùng được để xét mưa.</summary>
    [JsonPropertyName("available")]
    public bool Available { get; set; }

    [JsonPropertyName("is_simulated")]
    public bool IsSimulated { get; set; }

    /// <summary>Kế hoạch chưa có địa điểm nên không lấy được dự báo.</summary>
    [JsonPropertyName("missing_location")]
    public bool MissingLocation { get; set; }

    /// <summary>TASK-69: openweather | openmeteo | simulated. Open-Meteo thì web phải ghi nguồn.</summary>
    [JsonPropertyName("provider")]
    public string? Provider { get; set; }

    [JsonPropertyName("forecast_until")]
    public DateTime? ForecastUntil { get; set; }
}

public class SchedulePreviewResponse
{
    [JsonPropertyName("plan_id")]
    public Guid PlanId { get; set; }

    [JsonPropertyName("start_date")]
    public DateOnly StartDate { get; set; }

    [JsonPropertyName("harvest_date")]
    public DateOnly? HarvestDate { get; set; }

    [JsonPropertyName("steps")]
    public List<ScheduleStepDto> Steps { get; set; } = new();

    [JsonPropertyName("warnings")]
    public List<ScheduleWarningDto> Warnings { get; set; } = new();

    [JsonPropertyName("last_safe_spray_date")]
    public DateOnly? LastSafeSprayDate { get; set; }

    [JsonPropertyName("weather")]
    public ScheduleWeatherInfoDto Weather { get; set; } = new();

    [JsonPropertyName("fingerprint")]
    public string Fingerprint { get; set; } = string.Empty;

    [JsonPropertyName("row_version")]
    public uint RowVersion { get; set; }
}

public class ScheduleApplyResponse
{
    [JsonPropertyName("added_step_count")]
    public int AddedStepCount { get; set; }

    [JsonPropertyName("plan")]
    public CarePlanResponse Plan { get; set; } = new();
}

public class InternalScheduleProposalResponse
{
    /// <summary>Null khi bản nháp không có bước nào (VD mọi sản phẩm thiếu phiếu liều).</summary>
    [JsonPropertyName("proposal")]
    public CarePlanProposalResponse? Proposal { get; set; }

    [JsonPropertyName("preview")]
    public SchedulePreviewResponse Preview { get; set; } = new();
}

/// <summary>Cảnh báo quy tắc lịch trên kế hoạch (người dùng tự sửa vẫn lưu được, chỉ hiện cảnh báo).</summary>
public class CarePlanScheduleWarningDto
{
    [JsonPropertyName("code")]
    public string Code { get; set; } = string.Empty;

    [JsonPropertyName("step_id")]
    public Guid StepId { get; set; }

    [JsonPropertyName("step_title")]
    public string? StepTitle { get; set; }

    [JsonPropertyName("detail")]
    public string? Detail { get; set; }

    /// <summary>Câu tiếng Việt dựng sẵn bằng code để hiển thị.</summary>
    [JsonPropertyName("message")]
    public string Message { get; set; } = string.Empty;
}

/// <summary>Bản nháp đã cũ so với dữ liệu hiện tại (409 SCHEDULE_STALE), kèm bản nháp mới.</summary>
public class ScheduleStaleException : Exception
{
    public SchedulePreviewResponse Preview { get; }

    public ScheduleStaleException(SchedulePreviewResponse preview)
        : base("Lịch gợi ý đã thay đổi do dữ liệu mới (kế hoạch khác, thời tiết hoặc ngày bận). Hãy xem lại bản nháp mới trước khi áp dụng.")
    {
        Preview = preview;
    }
}

// =============================================================================
// Thời tiết theo buổi trên lịch tuần (chỉ đọc): mưa buổi sáng / buổi chiều từng ngày
// =============================================================================

public class PartOfDayWeatherDto
{
    /// <summary>Khả năng mưa cao nhất trong buổi (%).</summary>
    [JsonPropertyName("rain_probability_percent")]
    public int RainProbabilityPercent { get; set; }

    /// <summary>Tổng lượng mưa dự báo trong buổi (mm).</summary>
    [JsonPropertyName("rain_mm")]
    public double RainMm { get; set; }
}

public class DayWeatherDto
{
    /// <summary>Ngày theo giờ Việt Nam, YYYY-MM-DD.</summary>
    [JsonPropertyName("date")]
    public DateOnly Date { get; set; }

    /// <summary>Buổi sáng 05:00–11:00; null nếu không có khung dự báo nào phủ buổi này.</summary>
    [JsonPropertyName("morning")]
    public PartOfDayWeatherDto? Morning { get; set; }

    /// <summary>Buổi chiều 13:00–19:00; null nếu không có khung dự báo nào phủ buổi này.</summary>
    [JsonPropertyName("afternoon")]
    public PartOfDayWeatherDto? Afternoon { get; set; }
}

public class PlanWeatherSlotsResponse
{
    [JsonPropertyName("plan_id")]
    public Guid PlanId { get; set; }

    [JsonPropertyName("location")]
    public string? Location { get; set; }

    /// <summary>Kế hoạch chưa có địa điểm nên không lấy được dự báo.</summary>
    [JsonPropertyName("missing_location")]
    public bool MissingLocation { get; set; }

    /// <summary>Có dự báo dùng được.</summary>
    [JsonPropertyName("available")]
    public bool Available { get; set; }

    [JsonPropertyName("is_simulated")]
    public bool IsSimulated { get; set; }

    /// <summary>Hết khung dự báo cuối cùng (giờ Việt Nam).</summary>
    /// <summary>TASK-69: openweather | openmeteo | simulated.</summary>
    [JsonPropertyName("provider")]
    public string? Provider { get; set; }

    [JsonPropertyName("forecast_until")]
    public DateTime? ForecastUntil { get; set; }

    [JsonPropertyName("days")]
    public List<DayWeatherDto> Days { get; set; } = new();
}

/// <summary>TASK-69: kết quả kiểm tra lại mưa cho một bước phun.</summary>
public class RainRecheckItemDto
{
    [JsonPropertyName("plan_id")]
    public Guid PlanId { get; set; }

    [JsonPropertyName("plan_title")]
    public string PlanTitle { get; set; } = string.Empty;

    [JsonPropertyName("step_id")]
    public Guid StepId { get; set; }

    [JsonPropertyName("step_title")]
    public string StepTitle { get; set; } = string.Empty;

    [JsonPropertyName("scheduled_date")]
    public DateOnly ScheduledDate { get; set; }

    [JsonPropertyName("time_of_day")]
    public string TimeOfDay { get; set; } = string.Empty;

    /// <summary>MOVE | NO_SAFE_DATE | DRY | UNKNOWN | SIMULATED | NOT_NEEDED | INVALID</summary>
    [JsonPropertyName("outcome")]
    public string Outcome { get; set; } = string.Empty;

    [JsonPropertyName("new_date")]
    public DateOnly? NewDate { get; set; }

    [JsonPropertyName("proposal_id")]
    public Guid? ProposalId { get; set; }
}

public class RainRecheckRunResponse
{
    [JsonPropertyName("checked_steps")]
    public int CheckedSteps { get; set; }

    [JsonPropertyName("created")]
    public int Created { get; set; }

    [JsonPropertyName("kept")]
    public int Kept { get; set; }

    [JsonPropertyName("expired")]
    public int Expired { get; set; }

    [JsonPropertyName("items")]
    public List<RainRecheckItemDto> Items { get; set; } = new();

    /// <summary>Thẻ dời vì mưa đang chờ của MỌI kế hoạch của người dùng (chỉ có ở GET).</summary>
    [JsonPropertyName("pending")]
    public List<RainRecheckPendingDto> Pending { get; set; } = new();
}

/// <summary>TASK-69: một thẻ "dời vì dự báo mưa" đang chờ người dùng bấm Dời / Giữ ngày cũ.</summary>
public class RainRecheckPendingDto
{
    [JsonPropertyName("proposal_id")]
    public Guid ProposalId { get; set; }

    [JsonPropertyName("plan_id")]
    public Guid PlanId { get; set; }

    [JsonPropertyName("plan_title")]
    public string PlanTitle { get; set; } = string.Empty;

    [JsonPropertyName("step_id")]
    public Guid StepId { get; set; }

    [JsonPropertyName("step_title")]
    public string StepTitle { get; set; } = string.Empty;

    [JsonPropertyName("time_of_day")]
    public string? TimeOfDay { get; set; }

    [JsonPropertyName("from_date")]
    public DateOnly FromDate { get; set; }

    [JsonPropertyName("to_date")]
    public DateOnly ToDate { get; set; }

    [JsonPropertyName("summary")]
    public string Summary { get; set; } = string.Empty;

    [JsonPropertyName("expires_at")]
    public DateTime ExpiresAt { get; set; }
}

// =============================================================================
// TASK-70: lịch chung mọi kế hoạch của người dùng (trang Tài khoản)
// =============================================================================

/// <summary>Dự báo theo buổi của một địa điểm, dùng chung cho mọi kế hoạch ở địa điểm đó.</summary>
public class LocationWeatherDto
{
    [JsonPropertyName("location")]
    public string Location { get; set; } = string.Empty;

    [JsonPropertyName("plan_ids")]
    public List<Guid> PlanIds { get; set; } = new();

    [JsonPropertyName("available")]
    public bool Available { get; set; }

    [JsonPropertyName("is_simulated")]
    public bool IsSimulated { get; set; }

    [JsonPropertyName("provider")]
    public string? Provider { get; set; }

    [JsonPropertyName("forecast_until")]
    public DateTime? ForecastUntil { get; set; }

    [JsonPropertyName("days")]
    public List<DayWeatherDto> Days { get; set; } = new();
}

public class CarePlanCalendarResponse
{
    [JsonPropertyName("from")]
    public DateOnly From { get; set; }

    [JsonPropertyName("to")]
    public DateOnly To { get; set; }

    /// <summary>Kế hoạch ACTIVE; bước chỉ gồm bước trong khoảng ngày và bước chưa có ngày.</summary>
    [JsonPropertyName("plans")]
    public List<CarePlanResponse> Plans { get; set; } = new();

    [JsonPropertyName("weather")]
    public List<LocationWeatherDto> Weather { get; set; } = new();
}

