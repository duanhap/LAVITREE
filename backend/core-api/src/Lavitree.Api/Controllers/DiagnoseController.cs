using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Lavitree.Api.Security;
using Lavitree.Application.DTOs;
using Lavitree.Application.Services;
using Lavitree.Application.Interfaces;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Persistence;
using Lavitree.Infrastructure.Services;

namespace Lavitree.Api.Controllers;

[ApiController]
[Route("api/v1/[controller]")]
public class DiagnoseController : ControllerBase
{
    private readonly IAiVisionService _aiVisionService;
    private readonly IMinioStorageService _minioStorageService;
    private readonly LavitreeDbContext _dbContext;
    private readonly ILogger<DiagnoseController> _logger;
    private readonly IVisionInferenceLogWriter _visionLog;

    private static readonly HashSet<string> AllowedExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".jpg", ".jpeg", ".png", ".webp", ".bmp"
    };

    private static string GetSafeContentType(string extension) => extension.ToLowerInvariant() switch
    {
        ".jpg" or ".jpeg" => "image/jpeg",
        ".png" => "image/png",
        ".webp" => "image/webp",
        ".bmp" => "image/bmp",
        _ => "application/octet-stream"
    };

    private const long MaxFileSize = 10 * 1024 * 1024; // 10MB
    private const string BucketName = "lavitree-diagnoses";

    public DiagnoseController(
        IAiVisionService aiVisionService,
        IMinioStorageService minioStorageService,
        LavitreeDbContext dbContext,
        ILogger<DiagnoseController> logger,
        IVisionInferenceLogWriter visionLog)
    {
        _visionLog = visionLog;
        _aiVisionService = aiVisionService;
        _minioStorageService = minioStorageService;
        _dbContext = dbContext;
        _logger = logger;
    }

    /// <summary>
    /// POST /api/v1/diagnose - Khám lá toàn trình khép kín (SSOT: api-contracts.md Mục 3.1)
    /// </summary>
    [HttpPost]
    [Route("")]
    [EnableRateLimiting("diagnose_policy")]
    [RequestSizeLimit(MaxFileSize)]
    [ProducesResponseType(typeof(DiagnoseResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> DiagnoseLeaf(
        [FromForm] IFormFile? image,
        [FromForm] string? notes,
        CancellationToken cancellationToken,
        [FromForm(Name = "harvest_days_left")] int? harvestDaysLeft = null,
        [FromForm(Name = "care_plan_id")] Guid? carePlanId = null)
    {
        var stopwatch = Stopwatch.StartNew();
        var receivedAtUtc = DateTime.UtcNow;

        // 0. Trích xuất userId an toàn từ JWT Token (Fix IDOR: Không nhận userId từ form-data)
        Guid? authenticatedUserId = null;
        if (User.Identity?.IsAuthenticated == true)
        {
            var subClaim = User.FindFirst(ClaimTypes.NameIdentifier)?.Value
                ?? User.FindFirst("sub")?.Value;
            if (Guid.TryParse(subClaim, out var parsedGuid))
            {
                authenticatedUserId = parsedGuid;
            }
        }
        else if (Request.Headers.TryGetValue("Authorization", out var authHeaderValues))
        {
            var authHeader = authHeaderValues.ToString();
            if (authHeader.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(authHeader["Bearer ".Length..]))
            {
                // Client gửi Bearer Token nhưng không hợp lệ hoặc đã hết hạn: trả về 401 chứ không âm thầm coi là Guest
                // Không ghi VisionInferenceLog: lỗi xác thực, request chưa phải một lượt nhận diện
                return Unauthorized(new { detail = "Phiên đăng nhập đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại." });
            }
        }

        // TASK-44: mọi request đi vào tới đây đều có ĐÚNG 1 dòng VisionInferenceLog (chỉ metadata, không ảnh).
        // Ghi trong finally bằng DbContext riêng; lỗi khi ghi log không làm hỏng request (xem VisionInferenceLogWriter).
        var visionLog = new VisionInferenceLog
        {
            CreatedAt = receivedAtUtc,
            UserId = authenticatedUserId,
            ImageBytes = image == null ? null : (int)Math.Min(image.Length, int.MaxValue),
        };
        try
        {
            return await DiagnoseLeafCoreAsync(image, notes, authenticatedUserId, visionLog, cancellationToken, harvestDaysLeft, carePlanId);
        }
        catch (Exception ex)
        {
            visionLog.Outcome = VisionOutcomes.InternalError;
            visionLog.ErrorCode ??= cancellationToken.IsCancellationRequested ? "CLIENT_CANCELLED" : Truncate(ex.GetType().Name, 64);
            throw;
        }
        finally
        {
            visionLog.TotalMs = (int)Math.Min(stopwatch.ElapsedMilliseconds, int.MaxValue);
            await _visionLog.WriteAsync(visionLog);
        }
    }

    private static string? Truncate(string? value, int max) =>
        value == null ? null : (value.Length <= max ? value : value[..max]);

    private static void FillFromAi(VisionInferenceLog log, AiPredictionResponse ai)
    {
        log.Top1ClassCode = Truncate(ai.Top1?.ClassCode, 100);
        log.Confidence = ai.Top1?.Confidence;
        log.ConfusionGroup = Truncate(ai.Top1?.ConfusionGroup, 100);
        log.EnergyScore = ai.EnergyScore;
        log.VegetationRatio = ai.VegetationRatio;
        log.ModelVersion = Truncate(ai.ModelVersion, 64);
        log.InferenceMs = ai.InferenceTimeMs;
        log.Outcome = ai.IsOod
            ? VisionOutcomes.Ood
            : (ai.IsUncertain ? VisionOutcomes.Uncertain : VisionOutcomes.Confident);
    }

    private static readonly HashSet<string> AllowedRecoveryStatuses = new(StringComparer.Ordinal)
    {
        "Đang theo dõi",
        "Đã đỡ",
        "Đã khỏi",
        "Bị lại",
    };

    private static string? NormalizeDisplayRecoveryStatus(DiagnosisRecord r, string? classCode)
    {
        var isHealthy = !string.IsNullOrWhiteSpace(classCode) &&
            classCode.EndsWith("___healthy", StringComparison.OrdinalIgnoreCase);
        var hasActivePlan = r.CarePlanId.HasValue && (r.CarePlan == null || !r.CarePlan.IsDeleted);
        return DiagnosisRecoveryRules.NormalizeDisplayRecoveryStatus(isHealthy, hasActivePlan, r.RecoveryStatus);
    }

    private async Task<IActionResult> DiagnoseLeafCoreAsync(
        IFormFile? image,
        string? notes,
        Guid? authenticatedUserId,
        VisionInferenceLog visionLog,
        CancellationToken cancellationToken,
        int? harvestDaysLeft = null,
        Guid? carePlanId = null)
    {
        // 1. Kiểm tra sự tồn tại của tệp
        if (image == null || image.Length == 0)
        {
            visionLog.Outcome = VisionOutcomes.InvalidImage;
            visionLog.ErrorCode = "MISSING_IMAGE";
            return BadRequest(new { detail = "Vui lòng đính kèm ảnh lá cây để chẩn đoán." });
        }

        // 2. Kiểm tra phần mở rộng tệp và dung lượng <= 10MB (HTTP 400)
        var fileExtension = Path.GetExtension(image.FileName);
        if (string.IsNullOrEmpty(fileExtension) || !AllowedExtensions.Contains(fileExtension) || image.Length > MaxFileSize)
        {
            visionLog.Outcome = VisionOutcomes.InvalidImage;
            visionLog.ErrorCode = "UNSUPPORTED_FILE";
            return BadRequest(new { detail = "Tệp vượt quá 10MB hoặc định dạng không hỗ trợ." });
        }

        // 2.1. Kiểm tra độ dài ghi chú (tối đa 1000 ký tự - BUG-22)
        if (!string.IsNullOrEmpty(notes) && notes.Length > 1000)
        {
            visionLog.Outcome = VisionOutcomes.InvalidImage;
            visionLog.ErrorCode = "NOTES_TOO_LONG";
            return BadRequest(new { detail = "Ghi chú không được vượt quá 1000 ký tự." });
        }

        // 2.2. Kiểm tra trước care_plan_id (nếu người dùng gửi từ ?recheck_plan) trước khi upload MinIO / gọi AI (73-3)
        CarePlan? linkedPlan = null;
        string? carePlanWarning = null;
        if (carePlanId.HasValue)
        {
            if (authenticatedUserId.HasValue)
            {
                linkedPlan = await _dbContext.CarePlans
                    .Include(p => p.Plant)
                    .AsNoTracking()
                    .FirstOrDefaultAsync(p => p.Id == carePlanId.Value && p.UserId == authenticatedUserId.Value && !p.IsDeleted, cancellationToken);
                if (linkedPlan == null)
                {
                    carePlanWarning = "Kế hoạch vừa chọn không còn tồn tại hoặc đã bị xóa; kết quả khám vẫn được lưu riêng.";
                }
            }
            else
            {
                carePlanWarning = "Vui lòng đăng nhập để gắn ca khám vào kế hoạch chăm vườn.";
            }
        }

        AiPredictionResponse aiResult;
        try
        {
            await using var imageStream = image.OpenReadStream();
            aiResult = await _aiVisionService.PredictAsync(imageStream, image.FileName, includeHeatmap: true, cancellationToken);
        }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.UnprocessableEntity || ex.Message.Contains("422"))
        {
            _logger.LogWarning(ex, "Ảnh gửi sang AI Service bị lỗi giải mã hoặc decompression bomb (HTTP 422).");
            visionLog.Outcome = VisionOutcomes.InvalidImage;
            visionLog.ErrorCode = "AI_422";
            return UnprocessableEntity(new { detail = "Tệp hình ảnh bị lỗi cấu trúc hoặc không thể giải mã." });
        }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.BadRequest || ex.Message.Contains("400"))
        {
            _logger.LogWarning(ex, "AI Service từ chối yêu cầu không hợp lệ (HTTP 400).");
            visionLog.Outcome = VisionOutcomes.InvalidImage;
            visionLog.ErrorCode = "AI_400";
            return BadRequest(new { detail = "Tệp hình ảnh không hợp lệ hoặc vượt quá kích thước cho phép." });
        }

        catch (Exception ex)
        {
            _logger.LogError(ex, "Lỗi khi gọi AI Microservice từ Core API.");
            if (cancellationToken.IsCancellationRequested)
            {
                // Nông dân đóng app giữa chừng: không tính là ai-service sập
                visionLog.Outcome = VisionOutcomes.InternalError;
                visionLog.ErrorCode = "CLIENT_CANCELLED";
            }
            else
            {
                visionLog.Outcome = VisionOutcomes.AiUnavailable;
                visionLog.ErrorCode = ex switch
                {
                    TaskCanceledException or TimeoutException => "AI_TIMEOUT",
                    HttpRequestException { StatusCode: not null } hre => $"AI_HTTP_{(int)hre.StatusCode!.Value}",
                    HttpRequestException => "AI_CONNECTION_FAILED",
                    _ => Truncate("AI_" + ex.GetType().Name, 64)
                };
            }
            return StatusCode(StatusCodes.Status502BadGateway, new { detail = "Không thể kết nối tới dịch vụ trí tuệ nhân tạo (AI Service)." });
        }

        FillFromAi(visionLog, aiResult);

        // 3. XỬ LÝ QUYỀN RIÊNG TƯ & LƯU TRỮ KHI ẢNH BỊ OOD (OUT-OF-DISTRIBUTION)
        // Khi is_ood = true: Tuyệt đối KHÔNG tải ảnh lên MinIO và KHÔNG tạo bản ghi trong DiagnosisRecords!
        if (aiResult.IsOod)
        {
            _logger.LogInformation("Phát hiện ảnh ngoại lai (OOD). Áp dụng OOD Privacy Policy: Bỏ qua upload MinIO và bỏ qua ghi CSDL.");

            var oodResponse = new DiagnoseResponseDto
            {
                Success = true,
                DiagnosisId = null,
                IsOod = true,
                IsUncertain = false,
                Warning = aiResult.WarningMessage ?? "Ảnh nằm ngoài phạm vi 38 lớp cây trồng được hỗ trợ (OOD). Vui lòng chụp lại lá cây trong khung ngắm 15–20cm.",
                Result = null,
                VisualEvidence = null,
                TreatmentGuidelines = new List<TreatmentStepDto>(),
                RecommendedProducts = new List<ProductDto>(),
                VerifiedSources = new List<VerifiedSourceDto>()
            };

            return Ok(oodResponse);
        }

        // 4. XỬ LÝ ẢNH HỢP LỆ (IN-DISTRIBUTION)
        bool isGuest = authenticatedUserId == null;
        Guid? diagnosisId = null;
        string originalImageUrl = "";
        string? gradCamImageUrl = null;

        // 4.1. BUG-23: Truy vấn Tri thức CSDL theo ClassCode trước khi upload MinIO để tránh ảnh mồ côi
        var predictedClass = aiResult.Top1?.ClassCode ?? "";
        var disease = await _dbContext.Diseases
            .Include(d => d.Plant)
            .Include(d => d.TreatmentPlans.OrderBy(tp => tp.StepOrder))
            .Include(d => d.DiseaseProducts)
                .ThenInclude(dp => dp.Product)
            .FirstOrDefaultAsync(d => d.ClassCode == predictedClass, cancellationToken);

        if (!isGuest && disease != null)
        {
            diagnosisId = Guid.NewGuid();

            // 4.2. BUG-23: Xóa metadata trước khi lưu. Ảnh không phân tích được thì không lưu.
            byte[] cleanImage;
            try
            {
                await using var origStream = image.OpenReadStream();
                cleanImage = await ImageMetadataStripper.StripAsync(origStream, cancellationToken);
            }
            catch (InvalidDataException ex)
            {
                _logger.LogWarning(ex, "Không thể xóa metadata của ảnh tải lên.");
                visionLog.Outcome = VisionOutcomes.InvalidImage;
                visionLog.ErrorCode = "METADATA_STRIP_FAILED";
                return UnprocessableEntity(new { detail = "Tệp hình ảnh bị lỗi cấu trúc hoặc không thể giải mã." });
            }

            try
            {
                using var sanitizedStream = new MemoryStream(cleanImage);
                var origObjectName = $"{diagnosisId}_orig{fileExtension}";
                var safeContentType = GetSafeContentType(fileExtension);
                originalImageUrl = await _minioStorageService.UploadFileAsync(
                    BucketName,
                    origObjectName,
                    sanitizedStream,
                    safeContentType,
                    cancellationToken);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Lỗi tải ảnh gốc lên MinIO storage.");
                visionLog.Outcome = VisionOutcomes.StorageError;
                visionLog.ErrorCode = "MINIO_UPLOAD_FAILED";
                return StatusCode(StatusCodes.Status503ServiceUnavailable, new { detail = "Không thể lưu trữ hình ảnh lên hệ thống lưu trữ MinIO. Vui lòng thử lại sau." });
            }

            // 4.3. Giải mã và tải ảnh Grad-CAM Heatmap lên MinIO
            if (!string.IsNullOrWhiteSpace(aiResult.GradcamBase64))
            {
                try
                {
                    var rawBase64 = aiResult.GradcamBase64;
                    var commaIndex = rawBase64.IndexOf(',');
                    if (commaIndex >= 0)
                    {
                        rawBase64 = rawBase64.Substring(commaIndex + 1);
                    }
                    var gradcamBytes = Convert.FromBase64String(rawBase64);
                    using var gradcamStream = new MemoryStream(gradcamBytes);
                    var gradcamObjectName = $"{diagnosisId}_gradcam.jpg";
                    gradCamImageUrl = await _minioStorageService.UploadFileAsync(
                        BucketName,
                        gradcamObjectName,
                        gradcamStream,
                        "image/jpeg",
                        cancellationToken);
                }
                catch (Exception ex)
                {
                    _logger.LogError(ex, "Lỗi giải mã hoặc tải ảnh Grad-CAM lên MinIO storage.");
                }
            }
        }
        else
        {
            // Guest Policy (SSOT: docs/spec/screens.md:98):
            // "Guest: kết quả chỉ lưu trong phiên trình duyệt; dưới kết quả hiện gợi ý 'Đăng nhập để lưu lịch sử'."
            // Không lưu ảnh vào MinIO và không lưu lịch sử vào CSDL để bảo vệ quyền riêng tư người dùng.
            // Cung cấp data URL Grad-CAM để giao diện trình duyệt hiển thị thanh so sánh tức thì.
            _logger.LogInformation("Khách vãng lai (Guest) hoặc chưa tìm thấy bệnh trong DB: Không lưu ảnh lên MinIO và không ghi CSDL.");
            if (!string.IsNullOrWhiteSpace(aiResult.GradcamBase64))
            {
                gradCamImageUrl = aiResult.GradcamBase64.StartsWith("data:", StringComparison.OrdinalIgnoreCase)
                    ? aiResult.GradcamBase64
                    : $"data:image/jpeg;base64,{aiResult.GradcamBase64}";
            }
        }

        // Fallback metadata nếu lớp bệnh chưa có trong DB
        var plantName = disease?.Plant?.Name ?? aiResult.Top1?.EffectivePlantName ?? "Cây trồng";
        var diseaseName = disease?.CommonNameVi ?? aiResult.Top1?.EffectiveDiseaseName ?? predictedClass;

        var severityLevel = SeverityText(
            aiResult.Top1?.IsHealthy == true || predictedClass.EndsWith("___healthy", StringComparison.OrdinalIgnoreCase),
            disease?.SeverityLevel,
            aiResult.IsUncertain);

        // Lấy tên tiếng Việt cho Top3 dự đoán
        var top3Codes = aiResult.Top3.Select(t => t.ClassCode).ToList();
        var top3Dict = await _dbContext.Diseases
            .Where(d => top3Codes.Contains(d.ClassCode))
            .ToDictionaryAsync(d => d.ClassCode, d => d.CommonNameVi, cancellationToken);

        // Trích xuất phác đồ xử lý chuẩn IPM
        var treatmentGuidelines = disease?.TreatmentPlans.Select(tp => new TreatmentStepDto
        {
            StepOrder = tp.StepOrder,
            ActionTitle = tp.ActionTitle,
            Instructions = tp.Instructions,
            IsolationDays = tp.IsolationDays,
            HarvestStatus = HarvestPhiRule.ClassifyStep(tp.IsolationDays, harvestDaysLeft)
        }).ToList() ?? new List<TreatmentStepDto>();

        // Trích xuất danh mục thuốc BVTV đặc trị (BUG-02: Bắt buộc lọc IsAllowed và !IsDeleted)
        var recommendedProducts = disease?.DiseaseProducts
            .Where(dp => dp.Product != null && dp.Product.IsAllowed && !dp.Product.IsDeleted)
            .Select(dp => new ProductDto
        {
            Id = dp.Product.Id,
            Name = dp.Product.Name,
            ActiveIngredient = dp.Product.ActiveIngredient ?? string.Empty,
            Price = dp.Product.Price,
            Unit = dp.Product.Unit ?? "Chai",
            ImageUrl = dp.Product.ImageUrl,
            DosageInstruction = dp.Product.DosageInstruction,
            PhiDays = dp.Product.PhiDays,
            MedicineType = dp.Product.MedicineType,
            HarvestStatus = HarvestPhiRule.ClassifyProduct(dp.Product.MedicineType, dp.Product.PhiDays, harvestDaysLeft)
        }).ToList() ?? new List<ProductDto>();

        // Trích xuất 1-3 tài liệu khuyến nông đối chứng từ KnowledgeSources (BUG-25)
        var verifiedSources = await _dbContext.KnowledgeSources
            .Where(s => !s.IsDeleted && s.ModelClass == predictedClass && s.IsManualApproved)
            .OrderByDescending(s => s.CreatedAt)
            .Take(3)
            .Select(s => new VerifiedSourceDto
            {
                Organization = s.Organization,
                Title = s.SourceTitle,
                Url = s.SourceUrl
            })
            .AsNoTracking()
            .ToListAsync(cancellationToken);

        // 4.4. Lưu vết ca chẩn đoán vào DiagnosisRecords trong PostgreSQL (Chỉ lưu khi đã đăng nhập)
        CarePlan? attachedPlan = linkedPlan;
        CarePlanMismatchDto? carePlanMismatch = null;
        if (linkedPlan != null && disease != null)
        {
            var mismatch = DiagnosisRecoveryRules.CheckPlantMismatch(
                linkedPlan.PlantId,
                linkedPlan.Plant?.Name,
                disease.PlantId,
                plantName);
            if (mismatch.IsMismatch)
            {
                attachedPlan = null;
                carePlanMismatch = new CarePlanMismatchDto
                {
                    PlanId = linkedPlan.Id,
                    PlanTitle = linkedPlan.Title,
                    PlanPlantName = linkedPlan.Plant?.Name ?? "Cây trồng",
                    DetectedPlantName = plantName
                };
            }
        }

        if (!isGuest && disease != null && diagnosisId.HasValue)
        {
            var top3Serialized = System.Text.Json.JsonSerializer.Serialize(aiResult.Top3.Select(t => new Top3ItemDto
            {
                ClassCode = t.ClassCode,
                DiseaseName = top3Dict.TryGetValue(t.ClassCode, out var dName) 
                    ? dName 
                    : (t.ClassCode == predictedClass ? diseaseName : t.ClassCode),
                Confidence = t.Confidence
            }).ToList());

            var diagnosisRecord = new DiagnosisRecord
            {
                Id = diagnosisId.Value,
                UserId = authenticatedUserId,
                DiseaseId = disease.Id,
                CarePlanId = attachedPlan?.Id,
                OriginalImageUrl = originalImageUrl,
                GradCamImageUrl = gradCamImageUrl,
                Confidence = aiResult.Top1?.Confidence ?? 0f,
                IsUncertain = aiResult.IsUncertain,
                ConfusionGroup = aiResult.Top1?.ConfusionGroup,
                Top3Json = top3Serialized,
                Notes = notes,
                RecoveryStatus = null,
                CreatedAt = DateTime.UtcNow
            };

            try
            {
                _dbContext.DiagnosisRecords.Add(diagnosisRecord);
                await _dbContext.SaveChangesAsync(cancellationToken);
                _logger.LogInformation("Saved DiagnosisRecord {DiagnosisId} for user {UserId}, disease {ClassCode}.", diagnosisId, authenticatedUserId, predictedClass);
                visionLog.DiagnosisRecordId = diagnosisRecord.Id;
            }
            catch (Exception dbEx)
            {
                _logger.LogError(dbEx, "Lỗi khi lưu DiagnosisRecord vào DB. Đang xóa ảnh MinIO mồ côi (BUG-57)...");
                visionLog.ErrorCode = "DB_SAVE_FAILED"; // Outcome = INTERNAL_ERROR đặt ở DiagnoseLeaf khi bắt lại lỗi
                try
                {
                    var origObjectName = $"{diagnosisId.Value}_orig{fileExtension}";
                    await _minioStorageService.DeleteFileAsync(BucketName, origObjectName, CancellationToken.None);
                    if (!string.IsNullOrWhiteSpace(gradCamImageUrl))
                    {
                        var gradcamObjectName = $"{diagnosisId.Value}_gradcam.jpg";
                        await _minioStorageService.DeleteFileAsync(BucketName, gradcamObjectName, CancellationToken.None);
                    }
                }
                catch (Exception cleanupEx)
                {
                    _logger.LogWarning(cleanupEx, "Lỗi trong quá trình xóa tệp MinIO mồ côi.");
                }
                throw;
            }
        }

        // 4.5. Đóng gói phản hồi trọn gói đúng 100% api-contracts.md Mục 3.1
        var response = new DiagnoseResponseDto
        {
            Success = true,
            DiagnosisId = diagnosisId,
            IsOod = false,
            IsUncertain = aiResult.IsUncertain,
            Warning = aiResult.WarningMessage ?? aiResult.Top1?.CaptureTip,
            CarePlanId = attachedPlan?.Id,
            CarePlanTitle = attachedPlan?.Title,
            CarePlanWarning = carePlanWarning,
            CarePlanMismatch = carePlanMismatch,
            RecoveryStatus = null,
            Result = new DiagnoseResultDataDto
            {
                PlantName = plantName,
                DiseaseName = diseaseName,
                ClassCode = predictedClass,
                Confidence = aiResult.Top1?.Confidence ?? 0f,
                SeverityLevel = severityLevel,
                IsUncertain = aiResult.IsUncertain,
                ConfusionGroup = aiResult.Top1?.ConfusionGroup,
                Warning = aiResult.WarningMessage ?? aiResult.Top1?.CaptureTip,
                Top3 = aiResult.Top3.Select(t => new Top3ItemDto
                {
                    ClassCode = t.ClassCode,
                    DiseaseName = top3Dict.TryGetValue(t.ClassCode, out var dName) 
                        ? dName 
                        : (t.ClassCode == predictedClass ? diseaseName : t.ClassCode),
                    Confidence = t.Confidence
                }).ToList()
            },
            VisualEvidence = new VisualEvidenceDto
            {
                OriginalImageUrl = originalImageUrl,
                GradcamImageUrl = gradCamImageUrl
            },
            TreatmentGuidelines = treatmentGuidelines,
            RecommendedProducts = recommendedProducts,
            VerifiedSources = verifiedSources
        };

        return Ok(response);
    }

    /// <summary>
    /// GET /api/v1/diagnose/history - Lịch sử khám bệnh cá nhân (SSOT: api-contracts.md Mục 3.2)
    /// </summary>
    [HttpGet("history")]
    [Authorize]
    [ProducesResponseType(typeof(DiagnosisHistoryResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    public async Task<IActionResult> GetHistory(
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 10,
        CancellationToken cancellationToken = default)
    {
        var subClaim = User.FindFirst(ClaimTypes.NameIdentifier)?.Value
            ?? User.FindFirst("sub")?.Value;

        if (string.IsNullOrEmpty(subClaim) || !Guid.TryParse(subClaim, out var userId))
        {
            return Unauthorized(new { detail = "Định danh người dùng trong token không hợp lệ." });
        }

        page = Math.Clamp(page, 1, 10000);
        pageSize = Math.Clamp(pageSize, 1, 50);

        var query = _dbContext.DiagnosisRecords
            .Where(r => r.UserId == userId && !r.IsDeleted)
            .Include(r => r.Disease)
                .ThenInclude(d => d.Plant)
            .Include(r => r.ExpertDisease)
            .Include(r => r.CarePlan)
            .AsNoTracking();

        var totalRecords = await query.CountAsync(cancellationToken);

        var records = await query
            .OrderByDescending(r => r.CreatedAt)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync(cancellationToken);

        var items = records.Select(r => new DiagnosisHistoryItemDto
        {
            Id = r.Id,
            CreatedAt = r.CreatedAt,
            PlantName = r.Disease?.Plant?.Name ?? "Cây trồng",
            DiseaseName = r.Disease?.CommonNameVi ?? r.Disease?.ClassCode ?? "Bệnh chưa phân loại",
            ClassCode = r.Disease?.ClassCode ?? string.Empty,
            Confidence = r.Confidence,
            IsUncertain = r.IsUncertain,
            ConfusionGroup = r.ConfusionGroup,
            RequiresExpert = r.RequiresExpert,
            ExpertNotes = r.ExpertNotes,
            ExpertReviewedAt = r.ExpertReviewedAt,
            ExpertDiseaseName = ExpertDiseaseLabel(r),
            ExpertClassCode = ExpertDiseaseLabel(r) is null ? null : r.ExpertDisease!.ClassCode,
            RecoveryStatus = NormalizeDisplayRecoveryStatus(r, r.Disease?.ClassCode),
            CarePlanId = r.CarePlan != null && !r.CarePlan.IsDeleted ? r.CarePlanId : null,
            CarePlanTitle = r.CarePlan != null && !r.CarePlan.IsDeleted ? r.CarePlan.Title : null,
            Notes = r.Notes,
            OriginalImageUrl = r.OriginalImageUrl,
            GradcamImageUrl = r.GradCamImageUrl
        }).ToList();

        var response = new DiagnosisHistoryResponseDto
        {
            TotalRecords = totalRecords,
            Page = page,
            PageSize = pageSize,
            Items = items
        };

        return Ok(response);
    }

    /// <summary>
    /// GET /api/v1/diagnose/history/{id} - Chi tiết hồ sơ khám bệnh cá nhân (SSOT: screens.md W-08 & BUG-17)
    /// </summary>
    [HttpGet("history/{id:guid}")]
    [Authorize]
    [ProducesResponseType(typeof(DiagnoseResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetHistoryDetail(
        Guid id,
        CancellationToken cancellationToken,
        [FromQuery(Name = "harvest_days_left")] int? harvestDaysLeft = null)
    {
        var subClaim = User.FindFirst(ClaimTypes.NameIdentifier)?.Value
            ?? User.FindFirst("sub")?.Value;
        var roleClaim = User.FindFirst(ClaimTypes.Role)?.Value ?? "FARMER";

        if (string.IsNullOrEmpty(subClaim) || !Guid.TryParse(subClaim, out var userId))
        {
            return Unauthorized(new { detail = "Định danh người dùng trong token không hợp lệ." });
        }

        var record = await _dbContext.DiagnosisRecords
            .Include(r => r.ExpertDisease)
            .Include(r => r.CarePlan)
            .Include(r => r.Disease)
                .ThenInclude(d => d.Plant)
            .Include(r => r.Disease)
                .ThenInclude(d => d.TreatmentPlans.OrderBy(tp => tp.StepOrder))
            .Include(r => r.Disease)
                .ThenInclude(d => d.DiseaseProducts.Where(dp => dp.Product != null && dp.Product.IsAllowed && !dp.Product.IsDeleted))
                    .ThenInclude(dp => dp.Product)
            .AsNoTracking()
            .FirstOrDefaultAsync(r => r.Id == id && !r.IsDeleted, cancellationToken);

        if (record == null)
        {
            return NotFound(new { detail = "Không tìm thấy hồ sơ chẩn đoán yêu cầu." });
        }

        // Quyền truy cập: Chỉ chủ sở hữu ca khám hoặc ADMIN mới được xem (BUG-17)
        if (record.UserId != userId && !string.Equals(roleClaim, "ADMIN", StringComparison.OrdinalIgnoreCase))
        {
            return NotFound(new { detail = "Không tìm thấy hồ sơ chẩn đoán yêu cầu." });
        }

        var disease = record.Disease;
        var predictedClass = disease?.ClassCode ?? string.Empty;

        // Trích xuất phác đồ xử lý IPM
        var treatmentGuidelines = disease?.TreatmentPlans.Select(tp => new TreatmentStepDto
        {
            StepOrder = tp.StepOrder,
            ActionTitle = tp.ActionTitle,
            Instructions = tp.Instructions,
            IsolationDays = tp.IsolationDays,
            HarvestStatus = HarvestPhiRule.ClassifyStep(tp.IsolationDays, harvestDaysLeft)
        }).ToList() ?? new List<TreatmentStepDto>();

        // Trích xuất danh mục thuốc gợi ý
        var recommendedProducts = disease?.DiseaseProducts
            .Where(dp => dp.Product != null && dp.Product.IsAllowed && !dp.Product.IsDeleted)
            .Select(dp => new ProductDto
            {
                Id = dp.Product.Id,
                Name = dp.Product.Name,
                ActiveIngredient = dp.Product.ActiveIngredient ?? string.Empty,
                Price = dp.Product.Price,
                Unit = dp.Product.Unit ?? "Chai",
                ImageUrl = dp.Product.ImageUrl,
                DosageInstruction = dp.Product.DosageInstruction,
                PhiDays = dp.Product.PhiDays,
                MedicineType = dp.Product.MedicineType,
                HarvestStatus = HarvestPhiRule.ClassifyProduct(dp.Product.MedicineType, dp.Product.PhiDays, harvestDaysLeft)
            }).ToList() ?? new List<ProductDto>();

        // Trích xuất tài liệu khuyến nông đối chứng
        var verifiedSources = await _dbContext.KnowledgeSources
            .Where(s => !s.IsDeleted && s.ModelClass == predictedClass && s.IsManualApproved)
            .OrderByDescending(s => s.CreatedAt)
            .Take(3)
            .Select(s => new VerifiedSourceDto
            {
                Organization = s.Organization,
                Title = s.SourceTitle,
                Url = s.SourceUrl
            })
            .AsNoTracking()
            .ToListAsync(cancellationToken);

        var severityLevel = SeverityText(
            predictedClass.EndsWith("___healthy", StringComparison.OrdinalIgnoreCase),
            disease?.SeverityLevel,
            record.IsUncertain);

        // SSOT: docs/spec/classes.md. Nhóm dễ nhầm suy từ class_code vì DB chưa lưu trường này.
        var confusionAltClass = predictedClass switch
        {
            "Tomato___Early_blight" => "Tomato___Target_Spot",
            "Tomato___Target_Spot" => "Tomato___Early_blight",
            _ => null
        };
        var confusionGroup = confusionAltClass != null ? "TOMATO_LEAF_SPOT" : null;

        string? warningMessage = null;
        if (record.IsUncertain)
        {
            warningMessage = "Mô hình chưa chắc chắn về kết quả này. Hãy chụp lại cận cảnh vết bệnh dưới đủ ánh sáng.";
        }
        else if (confusionAltClass != null)
        {
            var altName = await _dbContext.Diseases.AsNoTracking()
                .Where(d => d.ClassCode == confusionAltClass)
                .Select(d => d.CommonNameVi)
                .FirstOrDefaultAsync(cancellationToken);
            warningMessage = $"Bệnh này dễ nhầm với {altName ?? confusionAltClass}. Nên nhờ chuyên gia xác nhận trước khi xử lý.";
        }

        // Khôi phục Top3 từ Top3Json (BUG-52); nếu là hồ sơ cũ trước khi có cột này thì fallback 1 dòng
        List<Top3ItemDto> top3;
        if (!string.IsNullOrWhiteSpace(record.Top3Json))
        {
            try
            {
                top3 = System.Text.Json.JsonSerializer.Deserialize<List<Top3ItemDto>>(record.Top3Json) 
                       ?? new List<Top3ItemDto>();
            }
            catch
            {
                top3 = new List<Top3ItemDto>();
            }
        }
        else
        {
            top3 = new List<Top3ItemDto>();
        }

        if (top3.Count == 0)
        {
            top3.Add(new Top3ItemDto
            {
                ClassCode = predictedClass,
                DiseaseName = disease?.CommonNameVi ?? predictedClass,
                Confidence = record.Confidence
            });
        }

        var response = new DiagnoseResponseDto
        {
            Success = true,
            DiagnosisId = record.Id,
            IsOod = false,
            IsUncertain = record.IsUncertain,
            Warning = warningMessage,
            Notes = record.Notes,
            CarePlanId = record.CarePlan != null && !record.CarePlan.IsDeleted ? record.CarePlanId : null,
            CarePlanTitle = record.CarePlan != null && !record.CarePlan.IsDeleted ? record.CarePlan.Title : null,
            RecoveryStatus = NormalizeDisplayRecoveryStatus(record, predictedClass),
            RequiresExpert = record.RequiresExpert,
            ExpertNotes = record.ExpertNotes,
            ExpertReviewedAt = record.ExpertReviewedAt,
            ExpertDiseaseName = ExpertDiseaseLabel(record),
            ExpertClassCode = ExpertDiseaseLabel(record) is null ? null : record.ExpertDisease!.ClassCode,
            Result = new DiagnoseResultDataDto
            {
                PlantName = disease?.Plant?.Name ?? "Cây trồng",
                DiseaseName = disease?.CommonNameVi ?? predictedClass,
                ClassCode = predictedClass,
                Confidence = record.Confidence,
                SeverityLevel = severityLevel,
                IsUncertain = record.IsUncertain,
                ConfusionGroup = confusionGroup,
                Warning = warningMessage,
                Notes = record.Notes,
                Top3 = top3
            },
            VisualEvidence = new VisualEvidenceDto
            {
                OriginalImageUrl = record.OriginalImageUrl,
                GradcamImageUrl = record.GradCamImageUrl
            },
            TreatmentGuidelines = treatmentGuidelines,
            RecommendedProducts = recommendedProducts,
            VerifiedSources = verifiedSources
        };

        return Ok(response);
    }

    /// <summary>
    /// PATCH /api/v1/diagnose/history/{id}/recovery - Gắn/gỡ kế hoạch & cập nhật tình trạng hồi phục do người dùng chọn (TASK-73 Phần 2)
    /// </summary>
    [HttpPatch("history/{id:guid}/recovery")]
    [Authorize]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> UpdateHistoryRecovery(
        Guid id,
        [FromBody] UpdateDiagnosisRecoveryRequestDto dto,
        CancellationToken cancellationToken)
    {
        var subClaim = User.FindFirst(ClaimTypes.NameIdentifier)?.Value
            ?? User.FindFirst("sub")?.Value;
        if (string.IsNullOrEmpty(subClaim) || !Guid.TryParse(subClaim, out var userId))
        {
            return Unauthorized(new { detail = "Định danh người dùng trong token không hợp lệ." });
        }

        var record = await _dbContext.DiagnosisRecords
            .Include(r => r.Disease)
            .Include(r => r.CarePlan)
            .FirstOrDefaultAsync(r => r.Id == id && !r.IsDeleted, cancellationToken);

        if (record == null || record.UserId != userId)
        {
            return NotFound(new { detail = "Không tìm thấy hồ sơ chẩn đoán yêu cầu." });
        }

        var hadActivePlanBefore = record.CarePlanId.HasValue && (record.CarePlan == null || !record.CarePlan.IsDeleted);
        var isHealthy = record.Disease?.ClassCode?.EndsWith("___healthy", StringComparison.OrdinalIgnoreCase) == true;

        if (dto.ClearCarePlanId)
        {
            record.CarePlanId = null;
            record.CarePlan = null;
        }
        else if (dto.CarePlanId.HasValue)
        {
            var plan = await _dbContext.CarePlans
                .FirstOrDefaultAsync(p => p.Id == dto.CarePlanId.Value && p.UserId == userId && !p.IsDeleted, cancellationToken);
            if (plan == null)
            {
                return NotFound(new { detail = "Không tìm thấy kế hoạch chăm vườn." });
            }
            record.CarePlanId = plan.Id;
            record.CarePlan = plan;
        }

        var targetActivePlanId = record.CarePlan != null && !record.CarePlan.IsDeleted ? record.CarePlanId : null;

        if (dto.ClearRecoveryStatus)
        {
            record.RecoveryStatus = null;
        }
        else if (dto.RecoveryStatus != null)
        {
            var trimmed = dto.RecoveryStatus.Trim();
            if (string.IsNullOrEmpty(trimmed))
            {
                record.RecoveryStatus = null;
            }
            else if (!AllowedRecoveryStatuses.Contains(trimmed))
            {
                return UnprocessableEntity(new
                {
                    detail = "Tình trạng hồi phục chỉ nhận: Đang theo dõi, Đã đỡ, Đã khỏi hoặc Bị lại."
                });
            }
            else if (isHealthy)
            {
                return UnprocessableEntity(new
                {
                    detail = "Ảnh lá khỏe không dùng tình trạng theo dõi bệnh."
                });
            }
            else
            {
                var isViral = DiagnosisRecoveryRules.IsViralDisease(record.Disease?.ClassCode, record.Disease?.PathogenType);
                var validation = DiagnosisRecoveryRules.ValidateRecoveryUpdate(isHealthy, targetActivePlanId, trimmed, isViral);
                if (!validation.IsValid)
                {
                    return UnprocessableEntity(new { detail = validation.ErrorMessage });
                }
                record.RecoveryStatus = trimmed;
            }
        }
        else
        {
            record.RecoveryStatus = DiagnosisRecoveryRules.ResolveStatusAfterPlanAttach(
                hadActivePlanBefore,
                record.RecoveryStatus,
                null);
        }

        await _dbContext.SaveChangesAsync(cancellationToken);

        return Ok(new
        {
            id = record.Id,
            care_plan_id = record.CarePlan != null && !record.CarePlan.IsDeleted ? record.CarePlanId : null,
            care_plan_title = record.CarePlan != null && !record.CarePlan.IsDeleted ? record.CarePlan.Title : null,
            recovery_status = NormalizeDisplayRecoveryStatus(record, record.Disease?.ClassCode)
        });
    }

    public class RequestExpertDto
    {
        [System.Text.Json.Serialization.JsonPropertyName("farmer_notes")]
        public string? FarmerNotes { get; set; }

        [System.Text.Json.Serialization.JsonPropertyName("notes")]
        public string? Notes
        {
            get => FarmerNotes;
            set { if (!string.IsNullOrWhiteSpace(value)) FarmerNotes = value; }
        }
    }

    /// <summary>
    /// POST /api/v1/diagnose/{id}/request-expert
    /// Chuyển ca bệnh khó cho Chuyên gia / Bác sĩ Cây trồng (SSOT: api-contracts.md Mục 3.8)
    /// </summary>
    [HttpPost("{id:guid}/request-expert")]
    [Authorize]
    public async Task<IActionResult> RequestExpert(Guid id, [FromBody] RequestExpertDto dto, CancellationToken cancellationToken)
    {
        var userIdStr = User.FindFirst(ClaimTypes.NameIdentifier)?.Value
                     ?? User.FindFirst("sub")?.Value;
        Guid? userId = Guid.TryParse(userIdStr, out var parsed) ? parsed : null;
        var isAdmin = User.IsAdmin();

        var record = await _dbContext.DiagnosisRecords.FirstOrDefaultAsync(r => r.Id == id, cancellationToken);
        if (record == null)
        {
            return NotFound(new { detail = "Không tìm thấy hồ sơ chẩn đoán." });
        }

        // Chống IDOR: Chỉ chủ sở hữu ca bệnh hoặc Admin mới được gửi nhờ chuyên gia
        if (!isAdmin && record.UserId != userId)
        {
            return Forbid();
        }

        var farmerNotes = dto.FarmerNotes?.Trim();
        if (!string.IsNullOrWhiteSpace(farmerNotes) && farmerNotes.Length > 2000)
        {
            return BadRequest(new { detail = "Mô tả của nông dân không được vượt quá 2000 ký tự." });
        }

        // loi-code/05: bấm gửi lần nữa (bấm đúp, mạng chập chờn) không nối trùng mô tả, không đổi gì thêm
        if (IsRepeatExpertRequest(record.RequiresExpert, record.Notes, farmerNotes))
        {
            return Ok(new
            {
                diagnosis_id = record.Id,
                requires_expert = true,
                already_sent = true,
                farmer_notes = record.Notes,
                message = "Ca bệnh này đã được gửi tới Bác sĩ Cây trồng."
            });
        }

        if (!string.IsNullOrWhiteSpace(farmerNotes))
        {
            // Nối mô tả gửi Bác sĩ vào sau ghi chú lúc khám (không ghi đè Notes ban đầu, không đụng ExpertNotes)
            var combined = string.IsNullOrWhiteSpace(record.Notes)
                ? farmerNotes
                : $"{record.Notes}\n\n[Gửi Bác sĩ]: {farmerNotes}";
            if (combined.Length > 4000)
            {
                return BadRequest(new { detail = "Ghi chú của ca bệnh đã quá dài (tối đa 4000 ký tự). Vui lòng rút gọn mô tả." });
            }
            record.Notes = combined;
        }
        record.RequiresExpert = true;

        await _dbContext.SaveChangesAsync(cancellationToken);

        return Ok(new
        {
            diagnosis_id = record.Id,
            requires_expert = true,
            already_sent = false,
            farmer_notes = record.Notes,
            message = "Đã gửi thông tin ca bệnh tới Bác sĩ Cây trồng phụ trách khu vực."
        });
    }

    /// <summary>Ca đã gửi chuyên gia và mô tả lần này trống hoặc đã được nối ở lần trước.</summary>
    /// <summary>
    /// loi-code 13.3: tên bệnh đúng chuyên gia chọn, để trang của nông dân lấy làm tiêu đề thay cho bệnh model đoán sai.
    /// Chỉ khi kết luận "Model sai" (INCORRECT) và có bệnh khác bệnh model đoán; còn lại null.
    /// </summary>
    public static string? ExpertDiseaseLabel(Lavitree.Domain.Entities.DiagnosisRecord record)
    {
        if (record.ExpertDisease is null || record.ExpertVerdict != ExpertVerdicts.Incorrect) return null;
        if (record.ExpertDiseaseId == record.DiseaseId) return null;
        var name = record.ExpertDisease.CommonNameVi;
        return string.IsNullOrWhiteSpace(name) ? record.ExpertDisease.ClassCode : name;
    }

    public static bool IsRepeatExpertRequest(bool alreadyRequested, string? currentNotes, string? farmerNotes)
    {
        if (!alreadyRequested)
        {
            return false;
        }
        if (string.IsNullOrWhiteSpace(farmerNotes))
        {
            return true;
        }
        var notes = currentNotes ?? string.Empty;
        return notes == farmerNotes || notes.EndsWith($"[Gửi Bác sĩ]: {farmerNotes}", StringComparison.Ordinal);
    }

    /// <summary>
    /// GET /api/v1/diagnose/escalations
    /// Danh sách ca bệnh cần chuyên gia thẩm định (Admin / Bác sĩ Cây trồng)
    /// </summary>
    [HttpGet("escalations")]
    [Authorize(Policy = AuthPolicies.AdminOnly)]
    public async Task<IActionResult> GetEscalations(
        [FromQuery(Name = "predicted_class")] string? predictedClass,
        [FromQuery(Name = "expert_disease_id")] int? expertDiseaseId,
        [FromQuery(Name = "verdict")] string? verdict,
        CancellationToken cancellationToken,
        [FromQuery(Name = "id")] Guid? id = null)
    {
        // TASK-44: lọc theo cặp nhầm lẫn (model đoán → chuyên gia kết luận) từ tab Nhận diện ảnh.
        // Có bộ lọc thì xét mọi ca đã có kết luận, không chỉ ca nông dân yêu cầu chuyên gia.
        var hasFilter = !string.IsNullOrWhiteSpace(predictedClass) || expertDiseaseId.HasValue || !string.IsNullOrWhiteSpace(verdict);
        var query = _dbContext.DiagnosisRecords
            .Include(r => r.Disease)
                .ThenInclude(d => d.Plant)
            .Include(r => r.User)
            .Where(r => !r.IsDeleted)
            .Where(r => id != null ? r.Id == id : hasFilter ? r.ExpertVerdict != null : r.RequiresExpert);
        if (!string.IsNullOrWhiteSpace(predictedClass))
        {
            var pc = predictedClass.Trim();
            query = query.Where(r => r.Disease.ClassCode == pc);
        }
        if (expertDiseaseId.HasValue)
        {
            query = query.Where(r => r.ExpertDiseaseId == expertDiseaseId);
        }
        if (!string.IsNullOrWhiteSpace(verdict))
        {
            var v = verdict.Trim().ToUpperInvariant();
            query = query.Where(r => r.ExpertVerdict == v);
        }

        var list = await query
            .OrderByDescending(r => r.CreatedAt)
            .Select(r => new
            {
                r.Id,
                r.UserId,
                UserName = r.User != null ? r.User.FullName : "Khách vãng lai",
                UserPhone = r.User != null ? r.User.Phone : null,
                DiseaseName = r.Disease.CommonNameVi,
                PlantName = r.Disease.Plant.Name,
                ClassCode = r.Disease.ClassCode,
                r.Confidence,
                r.IsUncertain,
                r.Top3Json,
                r.OriginalImageUrl,
                r.GradCamImageUrl,
                r.Notes,
                FarmerNotes = r.Notes,
                r.ExpertNotes,
                r.ExpertReviewedAt,
                r.ExpertVerdict,
                r.ExpertDiseaseId,
                ExpertDiseaseName = r.ExpertDisease != null ? r.ExpertDisease.CommonNameVi : null,
                ExpertClassCode = r.ExpertDisease != null ? r.ExpertDisease.ClassCode : null,
                r.CreatedAt
            })
            .ToListAsync(cancellationToken);

        return Ok(list);
    }

    public class ExpertReviewDto
    {
        [System.Text.Json.Serialization.JsonPropertyName("expert_notes")]
        public string ExpertNotes { get; set; } = string.Empty;

        /// <summary>TASK-44: CORRECT | INCORRECT | INCONCLUSIVE. Không bắt buộc (client cũ không gửi).</summary>
        [System.Text.Json.Serialization.JsonPropertyName("expert_verdict")]
        public string? ExpertVerdict { get; set; }

        /// <summary>TASK-44: bệnh đúng theo chuyên gia, bắt buộc khi expert_verdict = INCORRECT.</summary>
        [System.Text.Json.Serialization.JsonPropertyName("expert_disease_id")]
        public int? ExpertDiseaseId { get; set; }
    }

    /// <summary>
    /// PATCH /api/v1/diagnose/{id}/expert-review
    /// Chuyên gia phản hồi hướng dẫn xử lý và kết luận ca bệnh
    /// </summary>
    [HttpPatch("{id:guid}/expert-review")]
    [Authorize(Policy = AuthPolicies.AdminOnly)]
    public async Task<IActionResult> ReviewEscalation(Guid id, [FromBody] ExpertReviewDto dto, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(dto.ExpertNotes))
        {
            return BadRequest(new { detail = "Ghi chú kết luận của chuyên gia không được để trống." });
        }

        var trimmedNotes = dto.ExpertNotes.Trim();
        if (trimmedNotes.Length > 2000)
        {
            return BadRequest(new { detail = "Ghi chú kết luận của chuyên gia không được vượt quá 2000 ký tự." });
        }

        // TASK-44: kết luận Đúng/Sai (không bắt buộc, để client cũ chỉ gửi expert_notes vẫn chạy)
        string? verdict = null;
        int? expertDiseaseId = null;
        if (!string.IsNullOrWhiteSpace(dto.ExpertVerdict))
        {
            verdict = dto.ExpertVerdict.Trim().ToUpperInvariant();
            if (!ExpertVerdicts.All.Contains(verdict))
            {
                return BadRequest(new { detail = "Kết luận không hợp lệ. Chọn Model đúng (CORRECT), Model sai (INCORRECT) hoặc Chưa kết luận được (INCONCLUSIVE)." });
            }
            if (verdict == ExpertVerdicts.Incorrect)
            {
                if (dto.ExpertDiseaseId is null)
                {
                    return BadRequest(new { detail = "Khi chọn \"Model sai\", vui lòng chọn bệnh đúng theo chuyên gia." });
                }
                var exists = await _dbContext.Diseases.AnyAsync(d => d.Id == dto.ExpertDiseaseId.Value, cancellationToken);
                if (!exists)
                {
                    return BadRequest(new { detail = "Mã bệnh chuyên gia chọn không tồn tại trong danh mục." });
                }
                expertDiseaseId = dto.ExpertDiseaseId;
            }
        }
        else if (dto.ExpertDiseaseId.HasValue)
        {
            return BadRequest(new { detail = "Chỉ chọn bệnh đúng khi kết luận \"Model sai\"." });
        }

        var record = await _dbContext.DiagnosisRecords.FirstOrDefaultAsync(r => r.Id == id, cancellationToken);
        if (record == null)
        {
            return NotFound(new { detail = "Không tìm thấy hồ sơ chẩn đoán." });
        }

        if (verdict == ExpertVerdicts.Incorrect && expertDiseaseId == record.DiseaseId)
        {
            return BadRequest(new { detail = "Bệnh đúng trùng với bệnh model đã đoán. Nếu model đoán đúng, hãy chọn \"Model đúng\"." });
        }

        // TASK-71: lấy cuộc trao đổi TRƯỚC khi ghi đè, để kết luận cũ (nếu có) được chép vào đó và không bao giờ mất
        var threads = HttpContext.RequestServices.GetRequiredService<ExpertThreadService>();
        var alreadyCase = record.RequiresExpert || record.ExpertReviewedAt != null;
        var thread = alreadyCase ? await threads.ForDiagnosisAsync(id, cancellationToken) : null;

        // Lưu phản hồi của chuyên gia, bảo toàn nguyên vẹn Notes của nông dân
        record.ExpertNotes = trimmedNotes;
        record.ExpertReviewedAt = DateTime.UtcNow;
        if (verdict != null)
        {
            // Client cũ không gửi verdict thì giữ nguyên kết luận đã có
            record.ExpertVerdict = verdict;
            record.ExpertDiseaseId = expertDiseaseId;
        }

        if (thread != null && Guid.TryParse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value ?? User.FindFirst("sub")?.Value, out var expertId))
        {
            var expertName = await _dbContext.Users.Where(u => u.Id == expertId).Select(u => u.FullName).FirstOrDefaultAsync(cancellationToken);
            var diseaseName = record.ExpertDiseaseId == null
                ? null
                : await _dbContext.Diseases.Where(d => d.Id == record.ExpertDiseaseId).Select(d => d.CommonNameVi).FirstOrDefaultAsync(cancellationToken);
            threads.Append(thread, expertId, expertName ?? "Chuyên gia Lavitree", ExpertThreadRules.Expert, ExpertThreadRules.Conclusion,
                ExpertThreadRules.DiagnosisConclusionText(record.ExpertVerdict, diseaseName, record.ExpertNotes));
        }

        await _dbContext.SaveChangesAsync(cancellationToken);

        return Ok(new
        {
            diagnosis_id = record.Id,
            farmer_notes = record.Notes,
            expert_notes = record.ExpertNotes,
            expert_reviewed_at = record.ExpertReviewedAt,
            expert_verdict = record.ExpertVerdict,
            expert_disease_id = record.ExpertDiseaseId
        });
    }

    /// <summary>
    /// Dòng mức độ trên trang kết quả. TASK-68 đợt 2: kết quả chưa chắc chắn (độ tin cậy dưới 0,90, TASK-58)
    /// thì không dọa "Nghiêm trọng, cần xử lý trong 24-48h", chỉ nhắc chụp lại.
    /// </summary>
    internal static string SeverityText(bool healthy, int? diseaseSeverity, bool isUncertain)
    {
        if (isUncertain)
            return healthy ? "Có thể khỏe mạnh (chưa chắc chắn)" : "Chưa chắc chắn (nên chụp lại để kiểm tra)";
        if (healthy) return "Lá trong ảnh khỏe (Không phát hiện bệnh trên phiến lá)";
        return (diseaseSeverity ?? 2) switch
        {
            1 => "Nhẹ (Theo dõi định kỳ)",
            3 => "Khẩn cấp (Cần xử lý ngay lập tức)",
            _ => "Nghiêm trọng (Cần xử lý trong 24-48h)"
        };
    }
}
