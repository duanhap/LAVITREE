using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Lavitree.Infrastructure.Services;

/// <summary>
/// TASK-44: giám sát Nhận diện ảnh (phiếu mục 2.4).
///
/// ĐỊNH NGHĨA SỐ LIỆU:
/// - Kỳ: [now − hours, now). Tỷ lệ outcome = số lượt outcome / tổng lượt trong kỳ.
/// - Tỷ lệ lỗi (error_rate_pct): AI_UNAVAILABLE + STORAGE_ERROR + INTERNAL_ERROR (lỗi phía hệ thống).
///   INVALID_IMAGE (4xx, ảnh/đầu vào sai) báo riêng, không tính là lỗi, giống "4 tín hiệu vàng" Day 13.
/// - low_vegetation_rate_pct: VegetationRatio &lt; 0,05 trên số lượt CÓ VegetationRatio (ảnh đã tới model).
/// - Phân vị: percentile_cont của Postgres. inference_* = số ai-service báo; total_* = Core đo cho cả request.
/// - "Nhận diện được" = Outcome CONFIDENT hoặc UNCERTAIN. median_confidence, histogram, phân bố lớp, drift chỉ tính
///   các lượt này (không tính OOD, lỗi lưu ảnh hay lỗi nội bộ dù có Confidence). Tổng histogram = recognized,
///   phần dưới ngưỡng 0,70 = số UNCERTAIN = uncertain_of_recognized_pct.
/// - class_distribution: top 15 lớp trong kỳ, baseline = 4 tuần (28 ngày) ngay trước đầu kỳ.
/// - drift: luôn tính theo "bây giờ": tuần 0 = 7 ngày qua, tuần 1..4 = 4 tuần trước đó.
///   baseline_median_confidence = TRUNG BÌNH các trung vị tuần 1..4 (tuần nào có ≥ MinDriftSamples lượt).
///   class_shift_score = Jensen–Shannon divergence log2 (0 = giống hệt, 1 = khác hoàn toàn):
///     JS(P,Q) = ½·KL(P‖M) + ½·KL(Q‖M), M = ½(P+Q), KL(P‖M) = Σ p_i·log2(p_i / m_i) (bỏ hạng p_i = 0).
///   Thiếu dữ liệu (tuần 0 hoặc baseline &lt; MinDriftSamples) thì trả null.
/// - expert_accuracy: các DiagnosisRecord chưa xóa có ExpertVerdict, ExpertReviewedAt trong max(hours, 30 ngày)
///   (window_hours). Thẻ KPI, biểu đồ theo lớp, bảng nhầm lẫn và cảnh báo độ chính xác dùng chung một đối tượng.
///   accuracy_pct = correct / (correct + incorrect); INCONCLUSIVE không tính. Dưới 10 ca thì low_sample = true.
/// - Bucket: biên theo giờ VN (UTC+7), auto giống TASK-43 (≤6h→5m, ≤48h→1h, ≤7 ngày→6h, còn lại→1d).
/// HIỆU NĂNG: mọi phép đếm, phân vị, gom nhóm chạy trong PostgreSQL; chỉ trả vài trăm dòng tổng hợp.
/// </summary>
public class VisionStatsService
{
    public const int MaxHours = 24 * 90;
    /// <summary>Cửa sổ tối thiểu của độ chính xác theo chuyên gia: 30 ngày.</summary>
    public const int ExpertAccuracyMinHours = 24 * 30;
    public const int MaxPoints = 400;
    public const int TopClassLimit = 15;
    public const int ConfusionLimit = 10;
    public const int LowSampleThreshold = 10;
    public const int MinDriftSamples = 20;
    // Phải khớp UNCERTAINTY_THRESHOLD ở ai-service (ood_filter.py). TASK-58 nâng 0,70 lên 0,90 cùng lúc đổi model.
    public const double UncertaintyThreshold = 0.90;
    public const double LowVegetationThreshold = 0.05;
    private const int VnOffsetSeconds = 7 * 3600;
    private static readonly TimeSpan HealthTimeout = TimeSpan.FromSeconds(3);

    public static readonly IReadOnlyDictionary<string, int> BucketSeconds = new Dictionary<string, int>
    {
        ["5m"] = 300, ["15m"] = 900, ["1h"] = 3600, ["6h"] = 21600, ["1d"] = 86400,
    };

    private readonly LavitreeDbContext _db;
    private readonly IAiVisionService _ai;
    private readonly ILogger<VisionStatsService> _logger;

    public VisionStatsService(LavitreeDbContext db, IAiVisionService ai, ILogger<VisionStatsService> logger)
    {
        _db = db;
        _ai = ai;
        _logger = logger;
    }

    public static int SloLatencyMs =>
        int.TryParse(Environment.GetEnvironmentVariable("VISION_SLO_LATENCY_MS"), out var v) && v > 0 ? v : 5000;

    // ------------------------------------------------------------------ tham số
    public static string ResolveBucket(int hours, string? bucket)
    {
        if (!string.IsNullOrWhiteSpace(bucket) && bucket != "auto")
        {
            if (!BucketSeconds.ContainsKey(bucket)) throw new ArgumentException($"bucket không hợp lệ: {bucket}. Dùng auto, 5m, 15m, 1h, 6h hoặc 1d.");
            return bucket;
        }
        if (hours <= 6) return "5m";
        if (hours <= 48) return "1h";
        if (hours <= 24 * 7) return "6h";
        return "1d";
    }

    public static double ToEpoch(DateTime utc) => (DateTime.SpecifyKind(utc, DateTimeKind.Utc) - DateTime.UnixEpoch).TotalSeconds;
    public static DateTime FromEpoch(double epoch) => DateTime.UnixEpoch.AddSeconds(epoch);

    public static double AlignVn(double epoch, int size) =>
        Math.Floor((epoch + VnOffsetSeconds) / size) * size - VnOffsetSeconds;

    public static string IsoVn(double epoch) =>
        DateTimeOffset.FromUnixTimeMilliseconds((long)Math.Round(epoch * 1000)).ToOffset(TimeSpan.FromHours(7))
            .ToString("yyyy-MM-dd'T'HH:mm:sszzz", CultureInfo.InvariantCulture);

    private static double? Pct(int part, int whole) => whole > 0 ? Math.Round(part * 100.0 / whole, 2) : null;
    private static double? R(double? v, int digits) => v.HasValue ? Math.Round(v.Value, digits) : null;

    // ------------------------------------------------------------------ API chính
    public async Task<VisionStatsDto> GetStatsAsync(int hours, string? bucket, DateTime nowUtc, CancellationToken ct)
    {
        var resolved = ResolveBucket(hours, bucket);
        var size = BucketSeconds[resolved];
        var points = Math.Max(1, (int)Math.Ceiling(hours * 3600.0 / size));
        if (points > MaxPoints)
            throw new ArgumentException($"Quá {MaxPoints} điểm ({points}) với hours={hours}, bucket={resolved}. Hãy chọn bucket lớn hơn.");

        var nowEpoch = ToEpoch(nowUtc);
        var fromUtc = nowUtc.AddHours(-hours);
        var seriesStart = AlignVn(nowEpoch, size) - (points - 1) * size;
        var seriesEnd = seriesStart + points * (double)size;

        var dto = new VisionStatsDto
        {
            Hours = hours,
            Bucket = resolved,
            BucketSeconds = size,
            FromEpoch = ToEpoch(fromUtc),
            ToEpoch = nowEpoch,
            SloLatencyMs = SloLatencyMs,
            UncertaintyThreshold = UncertaintyThreshold,
            LowVegetationThreshold = LowVegetationThreshold,
        };

        // DbContext không chạy song song: các câu SQL đi tuần tự; health gọi HTTP chạy song song với SQL.
        var healthTask = GetHealthAsync(ct);

        dto.Kpis = await GetKpisAsync(fromUtc, nowUtc, ct);
        dto.Timeseries = await GetTimeseriesAsync(seriesStart, size, points, ct);
        dto.ConfidenceHistogram = await GetHistogramAsync(fromUtc, nowUtc, ct);
        dto.ClassDistribution = await GetClassDistributionAsync(fromUtc, nowUtc, ct);
        dto.Drift = await GetDriftAsync(nowUtc, ct);
        // Ca chuyên gia ít, nên độ chính xác luôn tính tối thiểu 30 ngày (cùng cửa sổ với cảnh báo VisionExpertAccuracyLow).
        dto.ExpertAccuracy = await GetExpertAccuracyAsync(hours >= ExpertAccuracyMinHours ? fromUtc : nowUtc.AddHours(-ExpertAccuracyMinHours), nowUtc, ct);
        dto.Health = await healthTask;
        return dto;
    }

    // ------------------------------------------------------------------ KPI
    private async Task<VisionKpisDto> GetKpisAsync(DateTime fromUtc, DateTime toUtc, CancellationToken ct)
    {
        var row = (await _db.Database.SqlQuery<KpiRow>($@"
            SELECT
              COUNT(*)::int AS ""Requests"",
              (COUNT(*) FILTER (WHERE ""Outcome"" = 'CONFIDENT'))::int AS ""Confident"",
              (COUNT(*) FILTER (WHERE ""Outcome"" = 'UNCERTAIN'))::int AS ""Uncertain"",
              (COUNT(*) FILTER (WHERE ""Outcome"" = 'OOD'))::int AS ""Ood"",
              (COUNT(*) FILTER (WHERE ""Outcome"" = 'INVALID_IMAGE'))::int AS ""InvalidImage"",
              (COUNT(*) FILTER (WHERE ""Outcome"" = 'AI_UNAVAILABLE'))::int AS ""AiUnavailable"",
              (COUNT(*) FILTER (WHERE ""Outcome"" = 'STORAGE_ERROR'))::int AS ""StorageError"",
              (COUNT(*) FILTER (WHERE ""Outcome"" = 'INTERNAL_ERROR'))::int AS ""InternalError"",
              (COUNT(*) FILTER (WHERE ""VegetationRatio"" IS NOT NULL))::int AS ""VegKnown"",
              (COUNT(*) FILTER (WHERE ""VegetationRatio"" < {LowVegetationThreshold}))::int AS ""LowVeg"",
              (COUNT(*) FILTER (WHERE ""UserId"" IS NULL))::int AS ""Guests"",
              percentile_cont(0.5) WITHIN GROUP (ORDER BY ""InferenceMs""::float8) AS ""InfP50"",
              percentile_cont(0.95) WITHIN GROUP (ORDER BY ""InferenceMs""::float8) AS ""InfP95"",
              percentile_cont(0.5) WITHIN GROUP (ORDER BY ""TotalMs""::float8) AS ""TotP50"",
              percentile_cont(0.95) WITHIN GROUP (ORDER BY ""TotalMs""::float8) AS ""TotP95"",
              percentile_cont(0.99) WITHIN GROUP (ORDER BY ""TotalMs""::float8) AS ""TotP99"",
              percentile_cont(0.5) WITHIN GROUP (ORDER BY ""Confidence""::float8) FILTER (WHERE ""Outcome"" IN ('CONFIDENT', 'UNCERTAIN')) AS ""MedianConf""
            FROM ""VisionInferenceLogs""
            WHERE ""CreatedAt"" >= {fromUtc} AND ""CreatedAt"" < {toUtc}").ToListAsync(ct)).Single();

        var versions = await _db.Database.SqlQuery<VersionRow>($@"
            SELECT ""ModelVersion"" AS ""ModelVersion"", COUNT(*)::int AS ""Requests""
            FROM ""VisionInferenceLogs""
            WHERE ""CreatedAt"" >= {fromUtc} AND ""CreatedAt"" < {toUtc} AND ""ModelVersion"" IS NOT NULL
            GROUP BY ""ModelVersion""
            ORDER BY 2 DESC
            LIMIT 10").ToListAsync(ct);

        var errors = row.AiUnavailable + row.StorageError + row.InternalError;
        var n = row.Requests;
        return new VisionKpisDto
        {
            Requests = n,
            Outcomes = new VisionOutcomeCountsDto
            {
                Confident = row.Confident, Uncertain = row.Uncertain, Ood = row.Ood, InvalidImage = row.InvalidImage,
                AiUnavailable = row.AiUnavailable, StorageError = row.StorageError, InternalError = row.InternalError,
            },
            ConfidentRatePct = Pct(row.Confident, n),
            UncertainRatePct = Pct(row.Uncertain, n),
            Recognized = row.Confident + row.Uncertain,
            UncertainOfRecognizedPct = Pct(row.Uncertain, row.Confident + row.Uncertain),
            OodRatePct = Pct(row.Ood, n),
            InvalidImageRatePct = Pct(row.InvalidImage, n),
            AiUnavailableRatePct = Pct(row.AiUnavailable, n),
            StorageErrorRatePct = Pct(row.StorageError, n),
            InternalErrorRatePct = Pct(row.InternalError, n),
            ErrorRatePct = Pct(errors, n),
            LowVegetationRatePct = Pct(row.LowVeg, row.VegKnown),
            InferenceP50Ms = R(row.InfP50, 1),
            InferenceP95Ms = R(row.InfP95, 1),
            TotalP50Ms = R(row.TotP50, 1),
            TotalP95Ms = R(row.TotP95, 1),
            TotalP99Ms = R(row.TotP99, 1),
            MedianConfidence = R(row.MedianConf, 4),
            GuestSharePct = Pct(row.Guests, n),
            ModelVersions = versions.Select(v => new VisionModelVersionDto { ModelVersion = v.ModelVersion, Requests = v.Requests }).ToList(),
        };
    }

    // ------------------------------------------------------------------ chuỗi thời gian
    private async Task<List<VisionTimeseriesPointDto>> GetTimeseriesAsync(double startEpoch, int size, int points, CancellationToken ct)
    {
        var startUtc = FromEpoch(startEpoch);
        var endUtc = FromEpoch(startEpoch + points * (double)size);
        var rows = await _db.Database.SqlQuery<SeriesRow>($@"
            SELECT
              floor((extract(epoch FROM ""CreatedAt"")::float8 - {startEpoch}) / {size})::int AS ""Idx"",
              COUNT(*)::int AS ""Requests"",
              (COUNT(*) FILTER (WHERE ""Outcome"" = 'CONFIDENT'))::int AS ""Confident"",
              (COUNT(*) FILTER (WHERE ""Outcome"" = 'UNCERTAIN'))::int AS ""Uncertain"",
              (COUNT(*) FILTER (WHERE ""Outcome"" = 'OOD'))::int AS ""Ood"",
              (COUNT(*) FILTER (WHERE ""Outcome"" = 'INVALID_IMAGE'))::int AS ""InvalidImage"",
              (COUNT(*) FILTER (WHERE ""Outcome"" = 'AI_UNAVAILABLE'))::int AS ""AiUnavailable"",
              (COUNT(*) FILTER (WHERE ""Outcome"" = 'STORAGE_ERROR'))::int AS ""StorageError"",
              (COUNT(*) FILTER (WHERE ""Outcome"" = 'INTERNAL_ERROR'))::int AS ""InternalError"",
              percentile_cont(0.95) WITHIN GROUP (ORDER BY ""TotalMs""::float8) AS ""TotP95"",
              percentile_cont(0.95) WITHIN GROUP (ORDER BY ""InferenceMs""::float8) AS ""InfP95"",
              percentile_cont(0.5) WITHIN GROUP (ORDER BY ""Confidence""::float8) FILTER (WHERE ""Outcome"" IN ('CONFIDENT', 'UNCERTAIN')) AS ""MedianConf""
            FROM ""VisionInferenceLogs""
            WHERE ""CreatedAt"" >= {startUtc} AND ""CreatedAt"" < {endUtc}
            GROUP BY 1").ToListAsync(ct);

        var byIdx = rows.Where(r => r.Idx >= 0 && r.Idx < points).ToDictionary(r => r.Idx);
        var series = new List<VisionTimeseriesPointDto>(points);
        for (var i = 0; i < points; i++)
        {
            var from = startEpoch + i * (double)size;
            var p = new VisionTimeseriesPointDto { BucketStart = IsoVn(from), FromEpoch = from, ToEpoch = from + size };
            if (byIdx.TryGetValue(i, out var r))
            {
                p.Requests = r.Requests;
                p.Confident = r.Confident; p.Uncertain = r.Uncertain; p.Ood = r.Ood; p.InvalidImage = r.InvalidImage;
                p.AiUnavailable = r.AiUnavailable; p.StorageError = r.StorageError; p.InternalError = r.InternalError;
                p.Errors = r.AiUnavailable + r.StorageError + r.InternalError;
                p.TotalP95Ms = R(r.TotP95, 1);
                p.InferenceP95Ms = R(r.InfP95, 1);
                p.MedianConfidence = R(r.MedianConf, 4);
            }
            series.Add(p);
        }
        return series;
    }

    // ------------------------------------------------------------------ histogram
    private async Task<List<VisionHistogramBinDto>> GetHistogramAsync(DateTime fromUtc, DateTime toUtc, CancellationToken ct)
    {
        // Ngăn theo confidence. Riêng giá trị nằm đúng biên ngưỡng thì xếp theo Outcome: Core lưu real nên 0,90 thành
        // 0,8999999 khi đổi sang float8 và rơi nhầm ngăn. Chỉ ép quanh biên, vì log cũ theo ngưỡng 0,70 (trước TASK-58)
        // vẫn phải nằm đúng ngăn confidence của nó.
        var edge = (int)Math.Round(UncertaintyThreshold * 10);
        var rows = await _db.Database.SqlQuery<BinRow>($@"
            SELECT (CASE WHEN ABS(""Confidence""::float8 - {UncertaintyThreshold}) < 0.00001
                         THEN CASE WHEN ""Outcome"" = 'UNCERTAIN' THEN {edge} ELSE {edge + 1} END
                         ELSE GREATEST(LEAST(width_bucket(""Confidence""::float8, 0, 1, 10), 10), 1) END) AS ""Bin"",
                   COUNT(*)::int AS ""Count""
            FROM ""VisionInferenceLogs""
            WHERE ""CreatedAt"" >= {fromUtc} AND ""CreatedAt"" < {toUtc} AND ""Outcome"" IN ('CONFIDENT', 'UNCERTAIN')
            GROUP BY 1").ToListAsync(ct);
        var dict = rows.ToDictionary(r => r.Bin, r => r.Count);
        return Enumerable.Range(1, 10).Select(b => new VisionHistogramBinDto
        {
            From = Math.Round((b - 1) / 10.0, 1),
            To = Math.Round(b / 10.0, 1),
            Count = dict.TryGetValue(b, out var c) ? c : 0,
        }).ToList();
    }

    // ------------------------------------------------------------------ phân bố lớp
    private async Task<VisionClassDistributionDto> GetClassDistributionAsync(DateTime fromUtc, DateTime toUtc, CancellationToken ct)
    {
        var baselineFrom = fromUtc.AddDays(-28);
        var rows = await _db.Database.SqlQuery<ClassCountRow>($@"
            SELECT ""Top1ClassCode"" AS ""ClassCode"",
              (COUNT(*) FILTER (WHERE ""CreatedAt"" >= {fromUtc}))::int AS ""Current"",
              (COUNT(*) FILTER (WHERE ""CreatedAt"" < {fromUtc}))::int AS ""Baseline""
            FROM ""VisionInferenceLogs""
            WHERE ""CreatedAt"" >= {baselineFrom} AND ""CreatedAt"" < {toUtc}
              AND ""Top1ClassCode"" IS NOT NULL AND ""Outcome"" IN ('CONFIDENT', 'UNCERTAIN')
            GROUP BY 1").ToListAsync(ct);

        var total = rows.Sum(r => r.Current);
        var baseTotal = rows.Sum(r => r.Baseline);
        var top = rows.Where(r => r.Current > 0)
            .OrderByDescending(r => r.Current).ThenByDescending(r => r.Baseline).ThenBy(r => r.ClassCode)
            .Take(TopClassLimit).ToList();
        var names = await DiseaseNamesAsync(top.Select(t => t.ClassCode), ct);

        return new VisionClassDistributionDto
        {
            Total = total,
            BaselineTotal = baseTotal,
            BaselineFromEpoch = ToEpoch(baselineFrom),
            BaselineToEpoch = ToEpoch(fromUtc),
            Classes = top.Select(r =>
            {
                var pct = Math.Round(r.Current * 100.0 / Math.Max(total, 1), 2);
                double? basePct = baseTotal > 0 ? Math.Round(r.Baseline * 100.0 / baseTotal, 2) : null;
                names.TryGetValue(r.ClassCode, out var nm);
                return new VisionClassShareDto
                {
                    ClassCode = r.ClassCode,
                    DiseaseName = nm.Disease,
                    PlantName = nm.Plant,
                    Count = r.Current,
                    Pct = pct,
                    BaselineCount = r.Baseline,
                    BaselinePct = basePct,
                    DeltaPct = basePct.HasValue ? Math.Round(pct - basePct.Value, 2) : null,
                };
            }).ToList(),
        };
    }

    private async Task<Dictionary<string, (string? Disease, string? Plant)>> DiseaseNamesAsync(IEnumerable<string> codes, CancellationToken ct)
    {
        var list = codes.Distinct().ToList();
        if (list.Count == 0) return new();
        var rows = await _db.Diseases.AsNoTracking()
            .Where(d => list.Contains(d.ClassCode))
            .Select(d => new { d.ClassCode, d.CommonNameVi, Plant = d.Plant.Name })
            .ToListAsync(ct);
        return rows.GroupBy(r => r.ClassCode)
            .ToDictionary(g => g.Key, g => ((string?)g.First().CommonNameVi, (string?)g.First().Plant));
    }

    // ------------------------------------------------------------------ drift
    public async Task<VisionDriftDto> GetDriftAsync(DateTime nowUtc, CancellationToken ct)
    {
        var from = nowUtc.AddDays(-35);
        var weekStart = nowUtc.AddDays(-7);
        var weekRows = await _db.Database.SqlQuery<WeekRow>($@"
            SELECT floor(extract(epoch FROM ({nowUtc} - ""CreatedAt""))::float8 / 604800)::int AS ""WeeksAgo"",
              COUNT(*)::int AS ""Requests"",
              percentile_cont(0.5) WITHIN GROUP (ORDER BY ""Confidence""::float8) AS ""Median""
            FROM ""VisionInferenceLogs""
            WHERE ""CreatedAt"" >= {from} AND ""CreatedAt"" < {nowUtc} AND ""Outcome"" IN ('CONFIDENT', 'UNCERTAIN')
            GROUP BY 1").ToListAsync(ct);

        var classRows = await _db.Database.SqlQuery<ClassCountRow>($@"
            SELECT ""Top1ClassCode"" AS ""ClassCode"",
              (COUNT(*) FILTER (WHERE ""CreatedAt"" >= {weekStart}))::int AS ""Current"",
              (COUNT(*) FILTER (WHERE ""CreatedAt"" < {weekStart}))::int AS ""Baseline""
            FROM ""VisionInferenceLogs""
            WHERE ""CreatedAt"" >= {from} AND ""CreatedAt"" < {nowUtc}
              AND ""Top1ClassCode"" IS NOT NULL AND ""Outcome"" IN ('CONFIDENT', 'UNCERTAIN')
            GROUP BY 1").ToListAsync(ct);

        return BuildDrift(weekRows.Select(w => (w.WeeksAgo, w.Requests, w.Median)).ToList(),
            classRows.Select(c => (c.ClassCode, c.Current, c.Baseline)).ToList(), nowUtc);
    }

    public static VisionDriftDto BuildDrift(
        List<(int WeeksAgo, int Requests, double? Median)> weeks,
        List<(string ClassCode, int Current, int Baseline)> classes,
        DateTime nowUtc)
    {
        var nowEpoch = ToEpoch(nowUtc);
        var dto = new VisionDriftDto { MinSamples = MinDriftSamples };
        for (var k = 0; k <= 4; k++)
        {
            var w = weeks.FirstOrDefault(x => x.WeeksAgo == k);
            dto.Weeks.Add(new VisionWeeklyMedianDto
            {
                WeeksAgo = k,
                FromEpoch = nowEpoch - (k + 1) * 604800.0,
                ToEpoch = nowEpoch - k * 604800.0,
                Requests = w.Requests,
                MedianConfidence = w.Requests > 0 ? R(w.Median, 4) : null,
            });
        }
        var week0 = dto.Weeks[0];
        dto.WeekRequests = week0.Requests;
        var baseWeeks = dto.Weeks.Skip(1).Where(w => w.Requests >= MinDriftSamples && w.MedianConfidence.HasValue).ToList();
        if (week0.Requests >= MinDriftSamples && week0.MedianConfidence.HasValue && baseWeeks.Count > 0)
        {
            dto.WeekMedianConfidence = week0.MedianConfidence;
            dto.BaselineMedianConfidence = Math.Round(baseWeeks.Average(w => w.MedianConfidence!.Value), 4);
            dto.Delta = Math.Round(dto.WeekMedianConfidence.Value - dto.BaselineMedianConfidence.Value, 4);
            dto.BaselineBandMin = baseWeeks.Min(w => w.MedianConfidence);
            dto.BaselineBandMax = baseWeeks.Max(w => w.MedianConfidence);
        }

        var cur = classes.Sum(c => c.Current);
        var bas = classes.Sum(c => c.Baseline);
        if (cur >= MinDriftSamples && bas >= MinDriftSamples)
        {
            dto.ClassShiftScore = Math.Round(JensenShannon(
                classes.Select(c => c.Current / (double)cur).ToArray(),
                classes.Select(c => c.Baseline / (double)bas).ToArray()), 4);
        }
        return dto;
    }

    /// <summary>Jensen–Shannon divergence, log cơ số 2 (kết quả trong [0, 1]). p, q là phân bố cùng thứ tự lớp.</summary>
    public static double JensenShannon(double[] p, double[] q)
    {
        double kl(double[] a, double[] m)
        {
            double s = 0;
            for (var i = 0; i < a.Length; i++)
                if (a[i] > 0) s += a[i] * Math.Log2(a[i] / m[i]);
            return s;
        }
        var mid = p.Select((v, i) => (v + q[i]) / 2.0).ToArray();
        return Math.Clamp(0.5 * kl(p, mid) + 0.5 * kl(q, mid), 0.0, 1.0);
    }

    // ------------------------------------------------------------------ độ chính xác theo chuyên gia
    public async Task<VisionExpertAccuracyDto> GetExpertAccuracyAsync(DateTime fromUtc, DateTime toUtc, CancellationToken ct)
    {
        var perClass = await _db.Database.SqlQuery<AccuracyRow>($@"
            SELECT d.""ClassCode"" AS ""ClassCode"", d.""CommonNameVi"" AS ""DiseaseName"",
              (COUNT(*) FILTER (WHERE r.""ExpertVerdict"" = 'CORRECT'))::int AS ""Correct"",
              (COUNT(*) FILTER (WHERE r.""ExpertVerdict"" = 'INCORRECT'))::int AS ""Incorrect"",
              (COUNT(*) FILTER (WHERE r.""ExpertVerdict"" = 'INCONCLUSIVE'))::int AS ""Inconclusive""
            FROM ""DiagnosisRecords"" r
            JOIN ""Diseases"" d ON d.""Id"" = r.""DiseaseId""
            WHERE NOT r.""IsDeleted"" AND r.""ExpertVerdict"" IS NOT NULL
              AND r.""ExpertReviewedAt"" >= {fromUtc} AND r.""ExpertReviewedAt"" < {toUtc}
            GROUP BY d.""ClassCode"", d.""CommonNameVi""").ToListAsync(ct);

        var confusions = await _db.Database.SqlQuery<ConfusionRow>($@"
            SELECT d.""ClassCode"" AS ""PredictedClassCode"", d.""CommonNameVi"" AS ""PredictedName"",
              e.""Id"" AS ""ExpertDiseaseId"", e.""ClassCode"" AS ""ExpertClassCode"", e.""CommonNameVi"" AS ""ExpertName"",
              COUNT(*)::int AS ""Count""
            FROM ""DiagnosisRecords"" r
            JOIN ""Diseases"" d ON d.""Id"" = r.""DiseaseId""
            JOIN ""Diseases"" e ON e.""Id"" = r.""ExpertDiseaseId""
            WHERE NOT r.""IsDeleted"" AND r.""ExpertVerdict"" = 'INCORRECT'
              AND r.""ExpertReviewedAt"" >= {fromUtc} AND r.""ExpertReviewedAt"" < {toUtc}
            GROUP BY d.""ClassCode"", d.""CommonNameVi"", e.""Id"", e.""ClassCode"", e.""CommonNameVi""
            ORDER BY 6 DESC, 1, 4
            LIMIT {ConfusionLimit}").ToListAsync(ct);

        var others = await _db.Database.SqlQuery<OtherDiseaseRow>($@"
            SELECT MIN(COALESCE(r.""ExpertOtherPlant"", '')) AS ""PlantName"", MIN(r.""ExpertOtherDisease"") AS ""DiseaseName"", COUNT(*)::int AS ""Count""
            FROM ""DiagnosisRecords"" r
            WHERE NOT r.""IsDeleted"" AND r.""ExpertVerdict"" = 'INCORRECT' AND r.""ExpertOtherDisease"" IS NOT NULL
              AND r.""ExpertReviewedAt"" >= {fromUtc} AND r.""ExpertReviewedAt"" < {toUtc}
            GROUP BY LOWER(COALESCE(r.""ExpertOtherPlant"", '')), LOWER(r.""ExpertOtherDisease"")
            ORDER BY 3 DESC, 1, 2
            LIMIT {ConfusionLimit}").ToListAsync(ct);

        var acc = BuildAccuracy(perClass, confusions);
        acc.OtherDiseases = others.Select(o => new VisionOtherDiseaseDto
        {
            PlantName = o.PlantName, DiseaseName = o.DiseaseName, Count = o.Count,
        }).ToList();
        acc.WindowHours = (int)Math.Round((toUtc - fromUtc).TotalHours);
        return acc;
    }

    private static VisionExpertAccuracyDto BuildAccuracy(List<AccuracyRow> perClass, List<ConfusionRow> confusions)
    {
        var correct = perClass.Sum(r => r.Correct);
        var incorrect = perClass.Sum(r => r.Incorrect);
        var inconclusive = perClass.Sum(r => r.Inconclusive);
        var reviewed = correct + incorrect + inconclusive;
        return new VisionExpertAccuracyDto
        {
            Reviewed = reviewed,
            Correct = correct,
            Incorrect = incorrect,
            Inconclusive = inconclusive,
            AccuracyPct = Pct(correct, correct + incorrect),
            LowSample = reviewed < LowSampleThreshold,
            MinSample = LowSampleThreshold,
            PerClass = perClass
                .Select(r => new VisionClassAccuracyDto
                {
                    ClassCode = r.ClassCode,
                    DiseaseName = r.DiseaseName,
                    Cases = r.Correct + r.Incorrect + r.Inconclusive,
                    Correct = r.Correct,
                    Incorrect = r.Incorrect,
                    Inconclusive = r.Inconclusive,
                    AccuracyPct = Pct(r.Correct, r.Correct + r.Incorrect),
                })
                .OrderByDescending(r => r.Cases).ThenBy(r => r.ClassCode)
                .ToList(),
            Confusions = confusions.Select(c => new VisionConfusionDto
            {
                PredictedClassCode = c.PredictedClassCode,
                PredictedName = c.PredictedName,
                ExpertDiseaseId = c.ExpertDiseaseId,
                ExpertClassCode = c.ExpertClassCode,
                ExpertName = c.ExpertName,
                Count = c.Count,
            }).ToList(),
        };
    }

    // ------------------------------------------------------------------ health ai-service
    /// <summary>GET /health của ai-service, timeout 3 s. Không bao giờ ném lỗi (trừ khi request bị hủy).</summary>
    public async Task<VisionHealthDto> GetHealthAsync(CancellationToken ct)
    {
        var dto = new VisionHealthDto { CheckedAt = IsoVn(ToEpoch(DateTime.UtcNow)) };
        var sw = Stopwatch.StartNew();
        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(HealthTimeout);
            var h = await _ai.GetHealthAsync(cts.Token);
            dto.Reachable = true;
            dto.ModelLoaded = h.ModelLoaded;
            dto.ModelVersion = h.ModelVersion;
            dto.OodThreshold = h.OodThreshold;
            dto.NumClasses = h.NumClasses;
            dto.LatencyMs = Math.Round(sw.Elapsed.TotalMilliseconds, 1);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            dto.Reachable = false;
            _logger.LogWarning("[VisionStats] ai-service /health không trả lời: {Error}", ex.Message);
        }
        return dto;
    }

    // ------------------------------------------------------------------ cảnh báo
    public static string RunbookBaseUrl()
    {
        var raw = Environment.GetEnvironmentVariable("VISION_RUNBOOK_BASE_URL");
        if (string.IsNullOrWhiteSpace(raw)) raw = Environment.GetEnvironmentVariable("AGENT_RUNBOOK_BASE_URL");
        if (string.IsNullOrWhiteSpace(raw)) raw = "https://github.com/duanhap/LAVITREE/blob/main/docs/runbooks/";
        raw = raw.Trim();
        return raw.EndsWith('/') ? raw : raw + "/";
    }

    public async Task<VisionAlertsResponseDto> GetAlertsAsync(DateTime nowUtc, CancellationToken ct)
    {
        var healthTask = GetHealthAsync(ct);
        var windowStart = nowUtc.AddMinutes(-30);
        var tenMinAgo = nowUtc.AddMinutes(-10);
        var slo = SloLatencyMs;

        var w = (await _db.Database.SqlQuery<WindowRow>($@"
            SELECT
              COUNT(*)::int AS ""Requests"",
              (COUNT(*) FILTER (WHERE ""Outcome"" IN ('AI_UNAVAILABLE', 'STORAGE_ERROR', 'INTERNAL_ERROR')))::int AS ""Errors"",
              (COUNT(*) FILTER (WHERE ""Outcome"" = 'OOD'))::int AS ""Ood"",
              (COUNT(*) FILTER (WHERE ""TotalMs"" > {slo}))::int AS ""Slow"",
              (COUNT(*) FILTER (WHERE ""Outcome"" = 'AI_UNAVAILABLE' AND ""CreatedAt"" >= {tenMinAgo}))::int AS ""AiDown10m"",
              percentile_cont(0.95) WITHIN GROUP (ORDER BY ""TotalMs""::float8) AS ""TotP95""
            FROM ""VisionInferenceLogs""
            WHERE ""CreatedAt"" >= {windowStart} AND ""CreatedAt"" < {nowUtc}").ToListAsync(ct)).Single();

        var firstBucketEpoch = AlignVn(ToEpoch(windowStart), 300);
        var firstBucketUtc = FromEpoch(firstBucketEpoch);
        var buckets = await _db.Database.SqlQuery<WindowBucketRow>($@"
            SELECT
              floor((extract(epoch FROM ""CreatedAt"")::float8 - {firstBucketEpoch}) / 300)::int AS ""Idx"",
              COUNT(*)::int AS ""Requests"",
              (COUNT(*) FILTER (WHERE ""Outcome"" IN ('AI_UNAVAILABLE', 'STORAGE_ERROR', 'INTERNAL_ERROR')))::int AS ""Errors"",
              (COUNT(*) FILTER (WHERE ""Outcome"" = 'OOD'))::int AS ""Ood"",
              (COUNT(*) FILTER (WHERE ""Outcome"" = 'AI_UNAVAILABLE'))::int AS ""AiDown"",
              percentile_cont(0.95) WITHIN GROUP (ORDER BY ""TotalMs""::float8) AS ""TotP95""
            FROM ""VisionInferenceLogs""
            WHERE ""CreatedAt"" >= {firstBucketUtc} AND ""CreatedAt"" < {nowUtc}
            GROUP BY 1
            ORDER BY 1").ToListAsync(ct);

        var drift = await GetDriftAsync(nowUtc, ct);
        var acc30 = await GetExpertAccuracyAsync(nowUtc.AddHours(-ExpertAccuracyMinHours), nowUtc, ct);
        var health = await healthTask;

        var input = new VisionAlertInput
        {
            NowUtc = nowUtc,
            SloLatencyMs = slo,
            Requests = w.Requests,
            Errors = w.Errors,
            Ood = w.Ood,
            Slow = w.Slow,
            TotalP95Ms = w.TotP95,
            AiUnavailable10m = w.AiDown10m,
            Buckets = buckets.Select(b => new VisionAlertBucket
            {
                FromEpoch = firstBucketEpoch + b.Idx * 300.0,
                Requests = b.Requests, Errors = b.Errors, Ood = b.Ood, AiUnavailable = b.AiDown, TotalP95Ms = b.TotP95,
            }).ToList(),
            HealthReachable = health.Reachable,
            ModelLoaded = health.ModelLoaded,
            Drift = drift,
            Accuracy30d = acc30,
        };

        return new VisionAlertsResponseDto
        {
            EvaluatedAtEpoch = Math.Round(ToEpoch(nowUtc), 3),
            Health = health,
            Alerts = EvaluateAlerts(input, RunbookBaseUrl()),
        };
    }

    public sealed class VisionAlertBucket
    {
        public double FromEpoch { get; set; }
        public int Requests { get; set; }
        public int Errors { get; set; }
        public int Ood { get; set; }
        public int AiUnavailable { get; set; }
        public double? TotalP95Ms { get; set; }
    }

    public sealed class VisionAlertInput
    {
        public DateTime NowUtc { get; set; }
        public int SloLatencyMs { get; set; }
        public int Requests { get; set; }
        public int Errors { get; set; }
        public int Ood { get; set; }
        public int Slow { get; set; }
        public double? TotalP95Ms { get; set; }
        public int AiUnavailable10m { get; set; }
        public List<VisionAlertBucket> Buckets { get; set; } = new();
        public bool HealthReachable { get; set; }
        public bool? ModelLoaded { get; set; }
        public VisionDriftDto Drift { get; set; } = new();
        public VisionExpertAccuracyDto Accuracy30d { get; set; } = new();
    }

    public const int AlertWindowMinutes = 30;
    public const int AlertMinRequests = 10;
    public const double ErrorRateThresholdPct = 5.0;
    public const double OodRateThresholdPct = 30.0;
    public const int AiUnavailableThreshold = 3;
    public const double DriftDropThreshold = 0.10;
    public const int DriftMinWeekRequests = 50;
    public const double AccuracyThresholdPct = 70.0;
    public const int AccuracyMinReviewed = 20;

    private static string Vn(double v, int digits = 1) =>
        v.ToString("F" + digits, CultureInfo.InvariantCulture).Replace('.', ',');

    /// <summary>
    /// Bảng quy tắc (phiếu mục 2.4). Cửa sổ 30 phút, chỉ xét khi ≥ 10 request, trừ VisionServiceDown.
    /// `since` = bucket 5 phút (giờ VN) đầu tiên trong cửa sổ vượt ngưỡng, để ổn định giữa các lần làm mới.
    /// </summary>
    public static List<VisionAlertDto> EvaluateAlerts(VisionAlertInput x, string runbookBase)
    {
        var alerts = new List<VisionAlertDto>();
        var nowEpoch = ToEpoch(x.NowUtc);
        var windowStartEpoch = nowEpoch - AlertWindowMinutes * 60;
        var firstBucket = AlignVn(windowStartEpoch, 300);
        var link = "/admin/traces?service=vision&hours=1";

        string SinceWhere(Func<VisionAlertBucket, bool> pred)
        {
            var b = x.Buckets.Where(b => b.Requests > 0).OrderBy(b => b.FromEpoch).FirstOrDefault(pred);
            return IsoVn(b?.FromEpoch ?? firstBucket);
        }

        VisionAlertDto Make(string name, string severity, string summary, string description, double value, double threshold,
            int windowMinutes, int requests, string since, string runbook, string tracesLink) => new()
        {
            Name = name, Severity = severity, Summary = summary, Description = description,
            Value = Math.Round(value, 4), Threshold = threshold, WindowMinutes = windowMinutes, Requests = requests,
            Since = since, RunbookUrl = runbookBase + runbook, TracesLink = tracesLink,
        };

        // 1. VisionServiceDown: /health không trả lời (hoặc model chưa nạp) HOẶC ≥ 3 lượt AI_UNAVAILABLE trong 10 phút
        var healthDown = !x.HealthReachable || x.ModelLoaded == false;
        if (healthDown || x.AiUnavailable10m >= AiUnavailableThreshold)
        {
            string summary;
            if (x.AiUnavailable10m > 0)
            {
                summary = $"{x.AiUnavailable10m} lượt chẩn đoán ảnh thất bại vì dịch vụ nhận diện không trả lời (10 phút qua)";
                if (!x.HealthReachable) summary += "; /health cũng không trả lời";
            }
            else if (!x.HealthReachable)
            {
                summary = "Dịch vụ nhận diện ảnh không trả lời kiểm tra sức khỏe: nông dân gửi ảnh sẽ không nhận được kết quả";
            }
            else
            {
                summary = "Model nhận diện ảnh chưa được nạp: nông dân gửi ảnh sẽ không nhận được kết quả";
            }
            var since = x.AiUnavailable10m > 0
                ? SinceWhere(b => b.AiUnavailable > 0)
                : IsoVn(AlignVn(nowEpoch, 300));
            alerts.Add(Make("VisionServiceDown", "critical", summary,
                "ai-service /health không trả lời hoặc ≥ 3 lượt AI_UNAVAILABLE trong 10 phút",
                x.AiUnavailable10m, AiUnavailableThreshold, 10, x.Requests, since, "vision-service-down.md", link));
        }

        if (x.Requests >= AlertMinRequests)
        {
            // 2. Tỷ lệ lỗi
            var errPct = x.Errors * 100.0 / x.Requests;
            if (errPct > ErrorRateThresholdPct)
            {
                alerts.Add(Make("VisionHighErrorRate", "critical",
                    $"{Vn(errPct, 0)}% lượt chẩn đoán ảnh bị lỗi, nông dân không nhận được kết quả ({AlertWindowMinutes} phút qua)",
                    "Tỷ lệ outcome lỗi (AI_UNAVAILABLE, STORAGE_ERROR, INTERNAL_ERROR) trong 30 phút > 5%",
                    errPct, ErrorRateThresholdPct, AlertWindowMinutes, x.Requests,
                    SinceWhere(b => b.Errors * 100.0 / b.Requests > ErrorRateThresholdPct), "vision-high-error-rate.md", link));
            }

            // 3. Độ trễ P95
            if (x.TotalP95Ms.HasValue && x.TotalP95Ms.Value > x.SloLatencyMs)
            {
                var slowPct = x.Slow * 100.0 / x.Requests;
                alerts.Add(Make("VisionHighLatencyP95", "warning",
                    $"{Vn(slowPct, 0)}% nông dân phải chờ quá {Vn(x.SloLatencyMs / 1000.0)} s để có kết quả chẩn đoán ({AlertWindowMinutes} phút qua, P95 {Vn(x.TotalP95Ms.Value / 1000.0)} s)",
                    "P95 tổng thời gian chẩn đoán (đo ở Core) trong 30 phút > VISION_SLO_LATENCY_MS",
                    x.TotalP95Ms.Value, x.SloLatencyMs, AlertWindowMinutes, x.Requests,
                    SinceWhere(b => b.TotalP95Ms > x.SloLatencyMs), "vision-high-latency.md", link));
            }

            // 4. OOD tăng vọt
            var oodPct = x.Ood * 100.0 / x.Requests;
            if (oodPct > OodRateThresholdPct)
            {
                alerts.Add(Make("VisionOodSpike", "warning",
                    $"{Vn(oodPct, 0)}% ảnh nông dân gửi bị từ chối vì không nhận ra lá cây ({AlertWindowMinutes} phút qua)",
                    "Tỷ lệ OOD trong 30 phút > 30%",
                    oodPct, OodRateThresholdPct, AlertWindowMinutes, x.Requests,
                    SinceWhere(b => b.Ood * 100.0 / b.Requests > OodRateThresholdPct), "vision-ood-spike.md", link));
            }
        }

        // 5. Drift confidence 7 ngày (cần ≥ 50 lượt có confidence trong 7 ngày)
        var d = x.Drift;
        if (d.WeekRequests >= DriftMinWeekRequests && d.WeekMedianConfidence.HasValue && d.BaselineMedianConfidence.HasValue)
        {
            var drop = d.BaselineMedianConfidence.Value - d.WeekMedianConfidence.Value;
            if (drop > DriftDropThreshold)
            {
                var weekStart = nowEpoch - 7 * 86400.0;
                alerts.Add(Make("VisionConfidenceDrift", "warning",
                    $"Độ tin cậy trung vị 7 ngày qua giảm {Vn(drop, 2)} so với 4 tuần trước ({Vn(d.WeekMedianConfidence.Value, 2)} so với {Vn(d.BaselineMedianConfidence.Value, 2)}): nhiều nông dân nhận kết quả \"chưa chắc chắn\" hơn",
                    "Confidence trung vị 7 ngày thấp hơn trung bình 4 tuần trước > 0,10 (≥ 50 lượt trong 7 ngày)",
                    drop, DriftDropThreshold, 7 * 24 * 60, d.WeekRequests,
                    IsoVn(AlignVn(weekStart, 300)), "vision-confidence-drift.md", "/admin/traces?service=vision&hours=720"));
            }
        }

        // 6. Độ chính xác theo chuyên gia 30 ngày (cần ≥ 20 ca đã duyệt)
        var a = x.Accuracy30d;
        if (a.Reviewed >= AccuracyMinReviewed && a.AccuracyPct.HasValue && a.AccuracyPct.Value < AccuracyThresholdPct)
        {
            alerts.Add(Make("VisionExpertAccuracyLow", "warning",
                $"Chuyên gia xác nhận model chỉ đúng {Vn(a.AccuracyPct.Value, 0)}% trên {a.Correct + a.Incorrect} ca (30 ngày qua): nông dân có thể nhận chẩn đoán sai",
                "Độ chính xác theo kết luận chuyên gia 30 ngày < 70% (≥ 20 ca đã duyệt)",
                a.AccuracyPct.Value, AccuracyThresholdPct, 30 * 24 * 60, a.Reviewed,
                IsoVn(AlignVn(nowEpoch - 30 * 86400.0, 300)), "vision-expert-accuracy-low.md", "/admin/traces?service=vision&hours=720"));
        }

        var order = new Dictionary<string, int> { ["critical"] = 0, ["warning"] = 1, ["info"] = 2 };
        return alerts.OrderBy(al => order.GetValueOrDefault(al.Severity, 9)).ThenBy(al => al.Name).ToList();
    }

    // ------------------------------------------------------------------ hàng SQL
    private sealed class KpiRow
    {
        public int Requests { get; set; }
        public int Confident { get; set; }
        public int Uncertain { get; set; }
        public int Ood { get; set; }
        public int InvalidImage { get; set; }
        public int AiUnavailable { get; set; }
        public int StorageError { get; set; }
        public int InternalError { get; set; }
        public int VegKnown { get; set; }
        public int LowVeg { get; set; }
        public int Guests { get; set; }
        public double? InfP50 { get; set; }
        public double? InfP95 { get; set; }
        public double? TotP50 { get; set; }
        public double? TotP95 { get; set; }
        public double? TotP99 { get; set; }
        public double? MedianConf { get; set; }
    }

    private sealed class VersionRow
    {
        public string ModelVersion { get; set; } = string.Empty;
        public int Requests { get; set; }
    }

    private sealed class SeriesRow
    {
        public int Idx { get; set; }
        public int Requests { get; set; }
        public int Confident { get; set; }
        public int Uncertain { get; set; }
        public int Ood { get; set; }
        public int InvalidImage { get; set; }
        public int AiUnavailable { get; set; }
        public int StorageError { get; set; }
        public int InternalError { get; set; }
        public double? TotP95 { get; set; }
        public double? InfP95 { get; set; }
        public double? MedianConf { get; set; }
    }

    private sealed class BinRow
    {
        public int Bin { get; set; }
        public int Count { get; set; }
    }

    private sealed class ClassCountRow
    {
        public string ClassCode { get; set; } = string.Empty;
        public int Current { get; set; }
        public int Baseline { get; set; }
    }

    private sealed class WeekRow
    {
        public int WeeksAgo { get; set; }
        public int Requests { get; set; }
        public double? Median { get; set; }
    }

    private sealed class AccuracyRow
    {
        public string ClassCode { get; set; } = string.Empty;
        public string? DiseaseName { get; set; }
        public int Correct { get; set; }
        public int Incorrect { get; set; }
        public int Inconclusive { get; set; }
    }

    private sealed class OtherDiseaseRow
    {
        public string PlantName { get; set; } = string.Empty;
        public string DiseaseName { get; set; } = string.Empty;
        public int Count { get; set; }
    }

    private sealed class ConfusionRow
    {
        public string PredictedClassCode { get; set; } = string.Empty;
        public string? PredictedName { get; set; }
        public int ExpertDiseaseId { get; set; }
        public string ExpertClassCode { get; set; } = string.Empty;
        public string? ExpertName { get; set; }
        public int Count { get; set; }
    }

    private sealed class WindowRow
    {
        public int Requests { get; set; }
        public int Errors { get; set; }
        public int Ood { get; set; }
        public int Slow { get; set; }
        public int AiDown10m { get; set; }
        public double? TotP95 { get; set; }
    }

    private sealed class WindowBucketRow
    {
        public int Idx { get; set; }
        public int Requests { get; set; }
        public int Errors { get; set; }
        public int Ood { get; set; }
        public int AiDown { get; set; }
        public double? TotP95 { get; set; }
    }
}
