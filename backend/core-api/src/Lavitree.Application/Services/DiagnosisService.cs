using System.Diagnostics;
using System.Net;
using System.Text.Json;
using Lavitree.Application.Common;
using Lavitree.Application.DTOs;
using Lavitree.Application.Interfaces;
using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Domain.Entities;
using Microsoft.Extensions.Logging;

namespace Lavitree.Application.Services;

/// <summary>Nghiệp vụ chẩn đoán bệnh qua ảnh: nhận diện, lưu hồ sơ, lịch sử và thẩm định của chuyên gia.</summary>
public sealed class DiagnosisService : IDiagnosisService
{
    private const int MaxVerifiedSources = 3;

    private readonly IAiVisionService _aiVision;
    private readonly IPlantCheckService _plantCheck;
    private readonly IMinioStorageService _storage;
    private readonly IDiagnosisRepository _diagnoses;
    private readonly IDiseaseRepository _diseases;
    private readonly IKnowledgeSourceRepository _knowledgeSources;
    private readonly ICarePlanRepository _carePlans;
    private readonly IUserRepository _users;
    private readonly IExpertThreadService _expertThreads;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IVisionInferenceLogWriter _visionLogWriter;
    private readonly ILogger<DiagnosisService> _logger;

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

    public const long MaxFileSize = 10 * 1024 * 1024; // 10MB
    private const string BucketName = "lavitree-diagnoses";

    public DiagnosisService(
        IAiVisionService aiVision,
        IPlantCheckService plantCheck,
        IMinioStorageService storage,
        IDiagnosisRepository diagnoses,
        IDiseaseRepository diseases,
        IKnowledgeSourceRepository knowledgeSources,
        ICarePlanRepository carePlans,
        IUserRepository users,
        IExpertThreadService expertThreads,
        IUnitOfWork unitOfWork,
        IVisionInferenceLogWriter visionLogWriter,
        ILogger<DiagnosisService> logger)
    {
        _aiVision = aiVision;
        _plantCheck = plantCheck;
        _storage = storage;
        _diagnoses = diagnoses;
        _diseases = diseases;
        _knowledgeSources = knowledgeSources;
        _carePlans = carePlans;
        _users = users;
        _expertThreads = expertThreads;
        _unitOfWork = unitOfWork;
        _visionLogWriter = visionLogWriter;
        _logger = logger;
    }

    public async Task<ServiceResult<DiagnoseResponseDto>> DiagnoseAsync(
        DiagnosisImage? image, string? notes, Guid? userId, int? harvestDaysLeft, Guid? carePlanId, CancellationToken cancellationToken,
        string? plant = null)
    {
        var stopwatch = Stopwatch.StartNew();

        // TASK-44: mọi lượt nhận diện đều có ĐÚNG 1 dòng VisionInferenceLog (chỉ metadata, không ảnh).
        // Ghi trong finally bằng DbContext riêng; lỗi khi ghi log không làm hỏng request (xem VisionInferenceLogWriter).
        var visionLog = new VisionInferenceLog
        {
            CreatedAt = DateTime.UtcNow,
            UserId = userId,
            ImageBytes = image == null ? null : (int)Math.Min(image.Length, int.MaxValue),
        };
        try
        {
            return await DiagnoseCoreAsync(image, notes, userId, visionLog, harvestDaysLeft, carePlanId, plant, cancellationToken);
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
            await _visionLogWriter.WriteAsync(visionLog);
        }
    }

    /// <summary>Cây Gemini thấy nếu KHÁC cây của kết quả ("other" khi ngoài 14 cây); null khi giống, không rõ hoặc không hỏi được.</summary>
    private async Task<string?> FindDoubtedPlantAsync(DiagnosisImage image, string extension, string classCode, CancellationToken cancellationToken)
    {
        byte[] clean;
        try
        {
            await using var stream = image.OpenRead();
            clean = await ImageMetadataStripper.StripAsync(stream, cancellationToken); // không gửi vị trí GPS ra ngoài
        }
        catch (InvalidDataException)
        {
            return null;
        }

        var seen = await _plantCheck.IdentifyAsync(clean, GetSafeContentType(extension), cancellationToken);
        if (seen is "other" or "not_plant") return "other";
        return seen != null && PlantHints.Keys.Contains(seen) && !classCode.StartsWith(seen + "___", StringComparison.Ordinal) ? seen : null;
    }

    private async Task<ServiceResult<DiagnoseResponseDto>> DiagnoseCoreAsync(
        DiagnosisImage? image,
        string? notes,
        Guid? userId,
        VisionInferenceLog visionLog,
        int? harvestDaysLeft,
        Guid? carePlanId,
        string? plant,
        CancellationToken cancellationToken)
    {
        // 1. Kiểm tra sự tồn tại của tệp
        if (image == null || image.Length == 0)
        {
            visionLog.Outcome = VisionOutcomes.InvalidImage;
            visionLog.ErrorCode = "MISSING_IMAGE";
            return ServiceResult<DiagnoseResponseDto>.Fail(ServiceStatus.Invalid, "Vui lòng đính kèm ảnh lá cây để chẩn đoán.");
        }

        // 2. Kiểm tra phần mở rộng tệp và dung lượng <= 10MB (HTTP 400)
        var fileExtension = Path.GetExtension(image.FileName);
        if (string.IsNullOrEmpty(fileExtension) || !AllowedExtensions.Contains(fileExtension) || image.Length > MaxFileSize)
        {
            visionLog.Outcome = VisionOutcomes.InvalidImage;
            visionLog.ErrorCode = "UNSUPPORTED_FILE";
            return ServiceResult<DiagnoseResponseDto>.Fail(ServiceStatus.Invalid, "Tệp vượt quá 10MB hoặc định dạng không hỗ trợ.");
        }

        // 2.0. UAT 22/12: cây người dùng chọn trước phải là một trong 14 cây model nhận biết
        plant = string.IsNullOrWhiteSpace(plant) ? null : plant.Trim();
        if (plant != null && !PlantHints.Keys.Contains(plant))
        {
            visionLog.Outcome = VisionOutcomes.InvalidImage;
            visionLog.ErrorCode = "INVALID_PLANT";
            return ServiceResult<DiagnoseResponseDto>.Fail(ServiceStatus.Invalid, "Cây đã chọn không hợp lệ.");
        }

        // 2.1. Kiểm tra độ dài ghi chú (tối đa 1000 ký tự - BUG-22)
        if (!string.IsNullOrEmpty(notes) && notes.Length > 1000)
        {
            visionLog.Outcome = VisionOutcomes.InvalidImage;
            visionLog.ErrorCode = "NOTES_TOO_LONG";
            return ServiceResult<DiagnoseResponseDto>.Fail(ServiceStatus.Invalid, "Ghi chú không được vượt quá 1000 ký tự.");
        }

        // 2.2. Kiểm tra trước care_plan_id (nếu người dùng gửi từ ?recheck_plan) trước khi upload MinIO / gọi AI (73-3)
        CarePlan? linkedPlan = null;
        string? carePlanWarning = null;
        if (carePlanId.HasValue)
        {
            if (userId.HasValue)
            {
                linkedPlan = await _carePlans.GetWithPlantAsync(userId.Value, carePlanId.Value, cancellationToken);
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
            await using var imageStream = image.OpenRead();
            aiResult = await _aiVision.PredictAsync(imageStream, image.FileName, includeHeatmap: true, cancellationToken, plant);
        }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.UnprocessableEntity || ex.Message.Contains("422"))
        {
            _logger.LogWarning(ex, "Ảnh gửi sang AI Service bị lỗi giải mã hoặc decompression bomb (HTTP 422).");
            visionLog.Outcome = VisionOutcomes.InvalidImage;
            visionLog.ErrorCode = "AI_422";
            return ServiceResult<DiagnoseResponseDto>.Fail(ServiceStatus.Unprocessable, "Tệp hình ảnh bị lỗi cấu trúc hoặc không thể giải mã.");
        }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.BadRequest || ex.Message.Contains("400"))
        {
            _logger.LogWarning(ex, "AI Service từ chối yêu cầu không hợp lệ (HTTP 400).");
            visionLog.Outcome = VisionOutcomes.InvalidImage;
            visionLog.ErrorCode = "AI_400";
            return ServiceResult<DiagnoseResponseDto>.Fail(ServiceStatus.Invalid, "Tệp hình ảnh không hợp lệ hoặc vượt quá kích thước cho phép.");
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
            return ServiceResult<DiagnoseResponseDto>.Fail(ServiceStatus.UpstreamUnavailable, "Không thể kết nối tới dịch vụ trí tuệ nhân tạo (AI Service).");
        }

        // UAT 22/12: người dùng chọn cây mà ảnh lại giống cây khác. Máy bị ép chọn trong bệnh của cây đã chọn
        // nên % có thể rất cao (ảnh nho, chọn khoai tây: 99,8%) mà không đáng tin. Hạ xuống "chưa chắc chắn".
        var plantMismatch = plant != null && !aiResult.IsOod && aiResult.AutoClassCode != null
            && !aiResult.AutoClassCode.StartsWith(plant + "___", StringComparison.Ordinal);
        if (plantMismatch)
        {
            aiResult.IsUncertain = true;
            aiResult.WarningMessage = string.IsNullOrWhiteSpace(aiResult.AutoPlantName)
                ? "Ảnh trông giống lá của cây khác với cây bạn chọn. Bạn kiểm tra lại cây, hoặc chụp lại rõ hơn nhé."
                : $"Ảnh trông giống lá {aiResult.AutoPlantName.ToLowerInvariant()} hơn cây bạn chọn. Bạn kiểm tra lại cây, hoặc chụp lại rõ hơn nhé.";
        }

        // Người dùng không biết cây gì mà máy lại chắc chắn: hỏi Gemini xem có đúng cây đó không. Khác thì hạ xuống
        // "chưa chắc chắn". Ảnh không phải lá, ảnh máy đã chưa chắc thì không gửi đi (đỡ tốn lượt, giữ riêng tư).
        string? doubtedPlant = null;
        if (plant == null && !aiResult.IsOod && !aiResult.IsUncertain && aiResult.Top1 != null)
        {
            doubtedPlant = await FindDoubtedPlantAsync(image, fileExtension, aiResult.Top1.ClassCode, cancellationToken);
            if (doubtedPlant != null)
            {
                aiResult.IsUncertain = true;
                aiResult.WarningMessage = PlantHints.Names.TryGetValue(doubtedPlant, out var otherName)
                    ? $"Ảnh cũng giống lá {otherName}, nên kết quả này chưa chắc đúng. Bạn chọn đúng cây rồi khám lại. Không phải hai cây này thì chọn “Cây khác” nhé."
                    : "Đây có thể là cây Lavi chưa học, nên kết quả này chưa chắc đúng. Bạn kiểm tra lại cây, hoặc hỏi chuyên gia nhé.";
            }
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
                Warning = aiResult.WarningMessage ?? "Ảnh này không giống lá của các cây Lavi nhận biết được. Bạn chụp lại một lá cây rõ nét, cách 15–20 cm nhé.",
                Result = null,
                VisualEvidence = null,
                TreatmentGuidelines = new List<TreatmentStepDto>(),
                RecommendedProducts = new List<ProductDto>(),
                VerifiedSources = new List<VerifiedSourceDto>()
            };

            return ServiceResult<DiagnoseResponseDto>.Ok(oodResponse);
        }

        // 4. XỬ LÝ ẢNH HỢP LỆ (IN-DISTRIBUTION)
        bool isGuest = userId == null;
        Guid? diagnosisId = null;
        string originalImageUrl = "";
        string? gradCamImageUrl = null;

        // 4.1. BUG-23: Truy vấn Tri thức CSDL theo ClassCode trước khi upload MinIO để tránh ảnh mồ côi
        var predictedClass = aiResult.Top1?.ClassCode ?? "";
        var disease = await _diseases.GetWithTreatmentAsync(predictedClass, cancellationToken);

        if (!isGuest && disease != null)
        {
            diagnosisId = Guid.NewGuid();

            // 4.2. BUG-23: Xóa metadata trước khi lưu. Ảnh không phân tích được thì không lưu.
            byte[] cleanImage;
            try
            {
                await using var origStream = image.OpenRead();
                cleanImage = await ImageMetadataStripper.StripAsync(origStream, cancellationToken);
            }
            catch (InvalidDataException ex)
            {
                _logger.LogWarning(ex, "Không thể xóa metadata của ảnh tải lên.");
                visionLog.Outcome = VisionOutcomes.InvalidImage;
                visionLog.ErrorCode = "METADATA_STRIP_FAILED";
                return ServiceResult<DiagnoseResponseDto>.Fail(ServiceStatus.Unprocessable, "Tệp hình ảnh bị lỗi cấu trúc hoặc không thể giải mã.");
            }

            try
            {
                using var sanitizedStream = new MemoryStream(cleanImage);
                var origObjectName = $"{diagnosisId}_orig{fileExtension}";
                var safeContentType = GetSafeContentType(fileExtension);
                originalImageUrl = await _storage.UploadFileAsync(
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
                return ServiceResult<DiagnoseResponseDto>.Fail(ServiceStatus.StorageUnavailable, "Không thể lưu trữ hình ảnh lên hệ thống lưu trữ MinIO. Vui lòng thử lại sau.");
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
                    gradCamImageUrl = await _storage.UploadFileAsync(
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
        var top3Dict = await _diseases.GetNamesByClassCodesAsync(top3Codes, cancellationToken);

        // Trích xuất phác đồ xử lý chuẩn IPM
        var guideDisease = GuideDisease(disease, aiResult.IsUncertain);
        var treatmentGuidelines = MapTreatmentSteps(guideDisease, harvestDaysLeft);

        // Trích xuất danh mục thuốc BVTV đặc trị (BUG-02: Bắt buộc lọc IsAllowed và !IsDeleted)
        var recommendedProducts = MapAllowedProducts(guideDisease, harvestDaysLeft);

        // Trích xuất 1-3 tài liệu khuyến nông đối chứng từ KnowledgeSources (BUG-25)
        var verifiedSources = aiResult.IsUncertain
            ? new List<VerifiedSourceDto>()
            : await _knowledgeSources.GetApprovedSourcesAsync(predictedClass, MaxVerifiedSources, cancellationToken);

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
            var top3Serialized = JsonSerializer.Serialize(aiResult.Top3.Select(t => new Top3ItemDto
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
                UserId = userId,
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
                _diagnoses.Add(diagnosisRecord);
                await _unitOfWork.SaveChangesAsync(cancellationToken);
                _logger.LogInformation("Saved DiagnosisRecord {DiagnosisId} for user {UserId}, disease {ClassCode}.", diagnosisId, userId, predictedClass);
                visionLog.DiagnosisRecordId = diagnosisRecord.Id;
            }
            catch (Exception dbEx)
            {
                _logger.LogError(dbEx, "Lỗi khi lưu DiagnosisRecord vào DB. Đang xóa ảnh MinIO mồ côi (BUG-57)...");
                visionLog.ErrorCode = "DB_SAVE_FAILED"; // Outcome = INTERNAL_ERROR đặt ở DiagnoseAsync khi bắt lại lỗi
                try
                {
                    var origObjectName = $"{diagnosisId.Value}_orig{fileExtension}";
                    await _storage.DeleteFileAsync(BucketName, origObjectName, CancellationToken.None);
                    if (!string.IsNullOrWhiteSpace(gradCamImageUrl))
                    {
                        var gradcamObjectName = $"{diagnosisId.Value}_gradcam.jpg";
                        await _storage.DeleteFileAsync(BucketName, gradcamObjectName, CancellationToken.None);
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
            PlantHint = plant,
            PlantDoubt = doubtedPlant,
            // Người dùng chọn cây mà máy tự nhận cây khác: trang kết quả nói rõ để họ xem lại
            AutoPlantName = plantMismatch ? aiResult.AutoPlantName : null,
            PlantScores = plantMismatch ? aiResult.PlantScores : null,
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

        return ServiceResult<DiagnoseResponseDto>.Ok(response);
    }

    public async Task<DiagnosisHistoryResponseDto> GetHistoryAsync(Guid userId, int page, int pageSize, CancellationToken cancellationToken)
    {
        page = Math.Clamp(page, 1, 10000);
        pageSize = Math.Clamp(pageSize, 1, 50);

        var totalRecords = await _diagnoses.CountByUserAsync(userId, cancellationToken);
        var records = await _diagnoses.GetPageByUserAsync(userId, page, pageSize, cancellationToken);

        var items = records.Select(r => new DiagnosisHistoryItemDto
        {
            Id = r.Id,
            CreatedAt = r.CreatedAt,
            PlantName = EffectiveDisease(r)?.Plant?.Name ?? "Cây trồng",
            DiseaseName = DiseaseLabel(EffectiveDisease(r)) ?? "Bệnh chưa phân loại",
            ClassCode = EffectiveDisease(r)?.ClassCode ?? string.Empty,
            PredictedDiseaseName = DiseaseLabel(r.Disease),
            Confidence = r.Confidence,
            IsUncertain = r.IsUncertain && !ResolvedByExpert(r),
            ConfusionGroup = ResolvedByExpert(r) ? null : r.ConfusionGroup,
            RequiresExpert = r.RequiresExpert,
            ExpertNotes = r.ExpertNotes,
            ExpertReviewedAt = r.ExpertReviewedAt,
            ExpertDiseaseName = ExpertDiseaseLabel(r),
            ExpertClassCode = ExpertDiseaseLabel(r) is null ? null : r.ExpertDisease?.ClassCode,
            RecoveryStatus = NormalizeDisplayRecoveryStatus(r, EffectiveDisease(r)?.ClassCode),
            CarePlanId = r.CarePlan != null && !r.CarePlan.IsDeleted ? r.CarePlanId : null,
            CarePlanTitle = r.CarePlan != null && !r.CarePlan.IsDeleted ? r.CarePlan.Title : null,
            Notes = r.Notes,
            OriginalImageUrl = r.OriginalImageUrl,
            GradcamImageUrl = r.GradCamImageUrl
        }).ToList();

        return new DiagnosisHistoryResponseDto
        {
            TotalRecords = totalRecords,
            Page = page,
            PageSize = pageSize,
            Items = items
        };
    }

    public async Task<ServiceResult<ClassGuideDto>> GetClassGuideAsync(
        string classCode, int? harvestDaysLeft, CancellationToken cancellationToken)
    {
        var disease = await _diseases.GetWithTreatmentAsync(classCode, cancellationToken);
        if (disease == null || disease.IsDeleted)
        {
            return ServiceResult<ClassGuideDto>.Fail(ServiceStatus.NotFound, "Không có bệnh này trong danh mục.");
        }

        var all = await _diseases.ListActiveAsync(cancellationToken);
        var options = new List<ClassOptionDto>();
        foreach (var code in ClassGuideDto.SameDiseaseOtherPlants(disease.ClassCode, all.Select(d => d.ClassCode)))
        {
            var other = await _diseases.GetWithTreatmentAsync(code, cancellationToken);
            if (other == null) continue;
            options.Add(new ClassOptionDto
            {
                ClassCode = other.ClassCode,
                PlantName = other.Plant?.Name ?? "Cây trồng",
                DiseaseName = other.CommonNameVi ?? other.ClassCode,
            });
        }

        return ServiceResult<ClassGuideDto>.Ok(new ClassGuideDto
        {
            ClassCode = disease.ClassCode,
            PlantName = disease.Plant?.Name ?? "Cây trồng",
            DiseaseName = disease.CommonNameVi ?? disease.ClassCode,
            TreatmentGuidelines = MapTreatmentSteps(disease, harvestDaysLeft),
            RecommendedProducts = MapAllowedProducts(disease, harvestDaysLeft),
            VerifiedSources = await _knowledgeSources.GetApprovedSourcesAsync(disease.ClassCode, MaxVerifiedSources, cancellationToken),
            OtherPlants = options,
        });
    }

    public async Task<ServiceResult<DiagnoseResponseDto>> GetHistoryDetailAsync(
        Guid id, Guid userId, bool isAdmin, int? harvestDaysLeft, CancellationToken cancellationToken)
    {
        var record = await _diagnoses.GetDetailAsync(id, cancellationToken);

        if (record == null)
        {
            return ServiceResult<DiagnoseResponseDto>.Fail(ServiceStatus.NotFound, "Không tìm thấy hồ sơ chẩn đoán yêu cầu.");
        }

        // Quyền truy cập: Chỉ chủ sở hữu ca khám hoặc ADMIN mới được xem (BUG-17)
        if (record.UserId != userId && !isAdmin)
        {
            return ServiceResult<DiagnoseResponseDto>.Fail(ServiceStatus.NotFound, "Không tìm thấy hồ sơ chẩn đoán yêu cầu.");
        }

        // Chuyên gia kết luận bệnh khác thì cây, cách xử lý, thuốc và nguồn đều theo bệnh đó, không theo bệnh model đoán
        // Bệnh chuyên gia tự nhập thì không có mã: EffectiveDisease chỉ mang tên, nên không kéo theo thuốc hay cách chữa nào
        var expertClass = ExpertDiseaseLabel(record) is null ? null : record.ExpertDisease?.ClassCode;
        var disease = expertClass is null
            ? EffectiveDisease(record)
            : await _diseases.GetWithTreatmentAsync(expertClass, cancellationToken) ?? record.ExpertDisease;
        var resolved = ResolvedByExpert(record);
        var isUncertain = record.IsUncertain && !resolved;
        var predictedClass = record.Disease?.ClassCode ?? string.Empty;
        var classCode = disease?.ClassCode ?? predictedClass;

        // Trích xuất phác đồ xử lý IPM
        var guideDisease = GuideDisease(disease, isUncertain);
        var treatmentGuidelines = MapTreatmentSteps(guideDisease, harvestDaysLeft);

        // Trích xuất danh mục thuốc gợi ý
        var recommendedProducts = MapAllowedProducts(guideDisease, harvestDaysLeft);

        // Trích xuất tài liệu khuyến nông đối chứng
        var verifiedSources = isUncertain || classCode.Length == 0
            ? new List<VerifiedSourceDto>()
            : await _knowledgeSources.GetApprovedSourcesAsync(classCode, MaxVerifiedSources, cancellationToken);

        // Không tự đặt mức nặng nhẹ cho bệnh hệ thống chưa biết
        var severityLevel = OtherDiseaseLabel(record) != null ? string.Empty : SeverityText(
            classCode.EndsWith("___healthy", StringComparison.OrdinalIgnoreCase),
            disease?.SeverityLevel,
            isUncertain);

        // SSOT: docs/spec/classes.md. Nhóm dễ nhầm suy từ class_code vì DB chưa lưu trường này.
        var confusionAltClass = resolved ? null : predictedClass switch
        {
            "Tomato___Early_blight" => "Tomato___Target_Spot",
            "Tomato___Target_Spot" => "Tomato___Early_blight",
            _ => null
        };
        var confusionGroup = confusionAltClass != null ? "TOMATO_LEAF_SPOT" : null;

        string? warningMessage = null;
        if (isUncertain)
        {
            warningMessage = "Mô hình chưa chắc chắn về kết quả này. Hãy chụp lại cận cảnh vết bệnh dưới đủ ánh sáng.";
        }
        else if (confusionAltClass != null)
        {
            var altName = await _diseases.GetNameByClassCodeAsync(confusionAltClass, cancellationToken);
            warningMessage = $"Bệnh này dễ nhầm với {altName ?? confusionAltClass}. Nên nhờ chuyên gia xác nhận trước khi xử lý.";
        }

        // Khôi phục Top3 từ Top3Json (BUG-52); nếu là hồ sơ cũ trước khi có cột này thì fallback 1 dòng
        List<Top3ItemDto> top3;
        if (!string.IsNullOrWhiteSpace(record.Top3Json))
        {
            try
            {
                top3 = JsonSerializer.Deserialize<List<Top3ItemDto>>(record.Top3Json)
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
                DiseaseName = DiseaseLabel(record.Disease) ?? predictedClass,
                Confidence = record.Confidence
            });
        }

        var response = new DiagnoseResponseDto
        {
            Success = true,
            DiagnosisId = record.Id,
            IsOod = false,
            IsUncertain = isUncertain,
            PredictedUncertain = record.IsUncertain,
            PredictedDiseaseName = DiseaseLabel(record.Disease),
            Warning = warningMessage,
            Notes = record.Notes,
            CarePlanId = record.CarePlan != null && !record.CarePlan.IsDeleted ? record.CarePlanId : null,
            CarePlanTitle = record.CarePlan != null && !record.CarePlan.IsDeleted ? record.CarePlan.Title : null,
            CarePlanOutdated = ExpertDiseaseLabel(record) != null && record.CarePlan != null && !record.CarePlan.IsDeleted
                && string.Equals(record.CarePlan.DiseaseCode, predictedClass, StringComparison.OrdinalIgnoreCase),
            RecoveryStatus = NormalizeDisplayRecoveryStatus(record, classCode),
            RequiresExpert = record.RequiresExpert,
            ExpertNotes = record.ExpertNotes,
            ExpertReviewedAt = record.ExpertReviewedAt,
            ExpertDiseaseName = ExpertDiseaseLabel(record),
            ExpertClassCode = expertClass,
            ExpertVerdict = record.ExpertVerdict,
            Result = new DiagnoseResultDataDto
            {
                PlantName = disease?.Plant?.Name ?? "Cây trồng",
                DiseaseName = DiseaseLabel(disease) ?? classCode,
                ClassCode = classCode,
                Confidence = record.Confidence,
                SeverityLevel = severityLevel,
                IsUncertain = isUncertain,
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

        return ServiceResult<DiagnoseResponseDto>.Ok(response);
    }

    public async Task<ServiceResult<DiagnosisRecoveryResultDto>> UpdateRecoveryAsync(
        Guid id, Guid userId, UpdateDiagnosisRecoveryRequestDto dto, CancellationToken cancellationToken)
    {
        var record = await _diagnoses.FindWithDiseaseAndPlanAsync(id, cancellationToken);

        if (record == null || record.UserId != userId)
        {
            return ServiceResult<DiagnosisRecoveryResultDto>.Fail(ServiceStatus.NotFound, "Không tìm thấy hồ sơ chẩn đoán yêu cầu.");
        }

        var hadActivePlanBefore = record.CarePlanId.HasValue && (record.CarePlan == null || !record.CarePlan.IsDeleted);
        var disease = EffectiveDisease(record);
        var isHealthy = disease?.ClassCode?.EndsWith("___healthy", StringComparison.OrdinalIgnoreCase) == true;

        if (dto.ClearCarePlanId)
        {
            record.CarePlanId = null;
            record.CarePlan = null;
        }
        else if (dto.CarePlanId.HasValue)
        {
            var plan = await _carePlans.FindAsync(userId, dto.CarePlanId.Value, cancellationToken);
            if (plan == null)
            {
                return ServiceResult<DiagnosisRecoveryResultDto>.Fail(ServiceStatus.NotFound, "Không tìm thấy kế hoạch chăm vườn.");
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
                return ServiceResult<DiagnosisRecoveryResultDto>.Fail(ServiceStatus.Unprocessable,
                    "Tình trạng hồi phục chỉ nhận: Đang theo dõi, Đã đỡ, Đã khỏi hoặc Bị lại.");
            }
            else if (isHealthy)
            {
                return ServiceResult<DiagnosisRecoveryResultDto>.Fail(ServiceStatus.Unprocessable,
                    "Ảnh lá khỏe không dùng tình trạng theo dõi bệnh.");
            }
            else
            {
                var isViral = DiagnosisRecoveryRules.IsViralDisease(disease?.ClassCode, disease?.PathogenType);
                var validation = DiagnosisRecoveryRules.ValidateRecoveryUpdate(isHealthy, targetActivePlanId, trimmed, isViral);
                if (!validation.IsValid)
                {
                    return ServiceResult<DiagnosisRecoveryResultDto>.Fail(ServiceStatus.Unprocessable, validation.ErrorMessage);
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

        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return ServiceResult<DiagnosisRecoveryResultDto>.Ok(new DiagnosisRecoveryResultDto
        {
            Id = record.Id,
            CarePlanId = record.CarePlan != null && !record.CarePlan.IsDeleted ? record.CarePlanId : null,
            CarePlanTitle = record.CarePlan != null && !record.CarePlan.IsDeleted ? record.CarePlan.Title : null,
            RecoveryStatus = NormalizeDisplayRecoveryStatus(record, disease?.ClassCode)
        });
    }

    public async Task<ServiceResult<RequestExpertResultDto>> RequestExpertAsync(
        Guid id, Guid? userId, bool isAdmin, RequestExpertDto dto, CancellationToken cancellationToken)
    {
        var record = await _diagnoses.FindByIdAsync(id, cancellationToken);
        if (record == null)
        {
            return ServiceResult<RequestExpertResultDto>.Fail(ServiceStatus.NotFound, "Không tìm thấy hồ sơ chẩn đoán.");
        }

        // Chống IDOR: Chỉ chủ sở hữu ca bệnh hoặc Admin mới được gửi nhờ chuyên gia
        if (!isAdmin && record.UserId != userId)
        {
            return ServiceResult<RequestExpertResultDto>.Fail(ServiceStatus.Forbidden);
        }

        var farmerNotes = dto.FarmerNotes?.Trim();
        if (!string.IsNullOrWhiteSpace(farmerNotes) && farmerNotes.Length > 2000)
        {
            return ServiceResult<RequestExpertResultDto>.Fail(ServiceStatus.Invalid, "Mô tả của nông dân không được vượt quá 2000 ký tự.");
        }

        // loi-code/05: bấm gửi lần nữa (bấm đúp, mạng chập chờn) không nối trùng mô tả, không đổi gì thêm
        if (IsRepeatExpertRequest(record.RequiresExpert, record.Notes, farmerNotes))
        {
            return ServiceResult<RequestExpertResultDto>.Ok(new RequestExpertResultDto
            {
                DiagnosisId = record.Id,
                RequiresExpert = true,
                AlreadySent = true,
                FarmerNotes = record.Notes,
                Message = "Ca bệnh này đã được gửi tới Bác sĩ Cây trồng."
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
                return ServiceResult<RequestExpertResultDto>.Fail(ServiceStatus.Invalid, "Ghi chú của ca bệnh đã quá dài (tối đa 4000 ký tự). Vui lòng rút gọn mô tả.");
            }
            record.Notes = combined;
        }
        record.RequiresExpert = true;

        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return ServiceResult<RequestExpertResultDto>.Ok(new RequestExpertResultDto
        {
            DiagnosisId = record.Id,
            RequiresExpert = true,
            AlreadySent = false,
            FarmerNotes = record.Notes,
            Message = "Đã gửi thông tin ca bệnh tới Bác sĩ Cây trồng phụ trách khu vực."
        });
    }

    public Task<List<EscalationItemDto>> GetEscalationsAsync(
        string? predictedClass, int? expertDiseaseId, string? verdict, Guid? id, CancellationToken cancellationToken) =>
        _diagnoses.GetEscalationsAsync(predictedClass, expertDiseaseId, verdict, id, cancellationToken);

    public async Task<ServiceResult<ExpertReviewResultDto>> ReviewAsync(Guid id, Guid? reviewerId, ExpertReviewDto dto, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(dto.ExpertNotes))
        {
            return ServiceResult<ExpertReviewResultDto>.Fail(ServiceStatus.Invalid, "Ghi chú kết luận của chuyên gia không được để trống.");
        }

        var trimmedNotes = dto.ExpertNotes.Trim();
        if (trimmedNotes.Length > 2000)
        {
            return ServiceResult<ExpertReviewResultDto>.Fail(ServiceStatus.Invalid, "Ghi chú kết luận của chuyên gia không được vượt quá 2000 ký tự.");
        }

        // TASK-44: kết luận Đúng/Sai (không bắt buộc, để client cũ chỉ gửi expert_notes vẫn chạy)
        string? verdict = null;
        int? expertDiseaseId = null;
        var otherDisease = OneLine(dto.ExpertOtherDisease);
        var otherPlant = OneLine(dto.ExpertOtherPlant);
        if (!string.IsNullOrWhiteSpace(dto.ExpertVerdict))
        {
            verdict = dto.ExpertVerdict.Trim().ToUpperInvariant();
            if (!ExpertVerdicts.All.Contains(verdict))
            {
                return ServiceResult<ExpertReviewResultDto>.Fail(ServiceStatus.Invalid, "Kết luận không hợp lệ. Chọn Model đúng (CORRECT), Model sai (INCORRECT) hoặc Chưa kết luận được (INCONCLUSIVE).");
            }
            if (verdict != ExpertVerdicts.Incorrect && (otherDisease != null || otherPlant != null))
            {
                return ServiceResult<ExpertReviewResultDto>.Fail(ServiceStatus.Invalid, "Chỉ nhập bệnh khác khi kết luận \"Model sai\".");
            }
            if (verdict == ExpertVerdicts.Incorrect && (otherDisease != null || otherPlant != null))
            {
                if (dto.ExpertDiseaseId != null)
                {
                    return ServiceResult<ExpertReviewResultDto>.Fail(ServiceStatus.Invalid, "Chọn bệnh trong danh mục hoặc tự nhập bệnh khác, không gửi cả hai.");
                }
                if (otherDisease == null || otherPlant == null)
                {
                    return ServiceResult<ExpertReviewResultDto>.Fail(ServiceStatus.Invalid, "Bệnh không có trong danh mục: vui lòng nhập đủ tên cây và tên bệnh.");
                }
                if (otherDisease.Length > 150 || otherPlant.Length > 80)
                {
                    return ServiceResult<ExpertReviewResultDto>.Fail(ServiceStatus.Invalid, "Tên bệnh tối đa 150 ký tự, tên cây tối đa 80 ký tự.");
                }
            }
            else if (verdict == ExpertVerdicts.Incorrect)
            {
                if (dto.ExpertDiseaseId is null)
                {
                    return ServiceResult<ExpertReviewResultDto>.Fail(ServiceStatus.Invalid, "Khi chọn \"Model sai\", vui lòng chọn bệnh đúng theo chuyên gia.");
                }
                var exists = await _diseases.ExistsAsync(dto.ExpertDiseaseId.Value, cancellationToken);
                if (!exists)
                {
                    return ServiceResult<ExpertReviewResultDto>.Fail(ServiceStatus.Invalid, "Mã bệnh chuyên gia chọn không tồn tại trong danh mục.");
                }
                expertDiseaseId = dto.ExpertDiseaseId;
            }
        }
        else if (dto.ExpertDiseaseId.HasValue || otherDisease != null || otherPlant != null)
        {
            return ServiceResult<ExpertReviewResultDto>.Fail(ServiceStatus.Invalid, "Chỉ chọn bệnh đúng khi kết luận \"Model sai\".");
        }

        var record = await _diagnoses.FindByIdAsync(id, cancellationToken);
        if (record == null)
        {
            return ServiceResult<ExpertReviewResultDto>.Fail(ServiceStatus.NotFound, "Không tìm thấy hồ sơ chẩn đoán.");
        }

        if (verdict == ExpertVerdicts.Incorrect && expertDiseaseId == record.DiseaseId)
        {
            return ServiceResult<ExpertReviewResultDto>.Fail(ServiceStatus.Invalid, "Bệnh đúng trùng với bệnh model đã đoán. Nếu model đoán đúng, hãy chọn \"Model đúng\".");
        }

        // TASK-71: lấy cuộc trao đổi TRƯỚC khi ghi đè, để kết luận cũ (nếu có) được chép vào đó và không bao giờ mất
        var alreadyCase = record.RequiresExpert || record.ExpertReviewedAt != null;
        var thread = alreadyCase ? await _expertThreads.ForDiagnosisAsync(id, cancellationToken) : null;
        if (thread != null && reviewerId is { } reviewer && ExpertThreadRules.HeldByOther(thread.AssignedExpertId, reviewer))
        {
            if (!dto.TakeOver)
            {
                var holder = await _users.GetFullNameAsync(thread.AssignedExpertId!.Value, cancellationToken) ?? "Chuyên gia khác";
                return ServiceResult<ExpertReviewResultDto>.Fail(ServiceStatus.Conflict, $"{holder} đang xử lý ca này.",
                    new ExpertReviewResultDto { DiagnosisId = id, AssignedExpertName = holder });
            }
            thread.AssignedExpertId = reviewer;
            thread.AssignedAt = DateTime.UtcNow;
        }

        // Lưu phản hồi của chuyên gia, bảo toàn nguyên vẹn Notes của nông dân
        record.ExpertNotes = trimmedNotes;
        record.ExpertReviewedAt = DateTime.UtcNow;
        if (verdict != null)
        {
            // Client cũ không gửi verdict thì giữ nguyên kết luận đã có
            record.ExpertVerdict = verdict;
            record.ExpertDiseaseId = expertDiseaseId;
            record.ExpertOtherDisease = otherDisease;
            record.ExpertOtherPlant = otherPlant;
        }

        if (thread != null && reviewerId is { } expertId)
        {
            var expertName = await _users.GetFullNameAsync(expertId, cancellationToken);
            var diseaseName = record.ExpertDiseaseId == null
                ? record.ExpertOtherDisease
                : await _diseases.GetNameByIdAsync(record.ExpertDiseaseId.Value, cancellationToken);
            _expertThreads.Append(thread, expertId, expertName ?? "Chuyên gia Lavitree", ExpertThreadRules.Expert, ExpertThreadRules.Conclusion,
                ExpertThreadRules.DiagnosisConclusionText(record.ExpertVerdict, diseaseName, record.ExpertNotes));
        }

        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return ServiceResult<ExpertReviewResultDto>.Ok(new ExpertReviewResultDto
        {
            DiagnosisId = record.Id,
            FarmerNotes = record.Notes,
            ExpertNotes = record.ExpertNotes,
            ExpertReviewedAt = record.ExpertReviewedAt,
            ExpertVerdict = record.ExpertVerdict,
            ExpertDiseaseId = record.ExpertDiseaseId,
            ExpertOtherDisease = record.ExpertOtherDisease,
            ExpertOtherPlant = record.ExpertOtherPlant
        });
    }

    /// <summary>Tên tự nhập: gộp khoảng trắng và xuống dòng, trống thì null.</summary>
    private static string? OneLine(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : string.Join(' ', value.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));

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

    /// <summary>
    /// Phản biện 24/12: ảnh nho bị đoán là khoai tây, máy báo chưa chắc mà vẫn đưa cách chữa.
    /// Chưa chắc bệnh thì không trả cách xử lý, thuốc hay nguồn của bệnh đang đoán, để web lẫn app đều không hiện được.
    /// Chuyên gia kết luận xong thì hồ sơ có lại đủ các phần này.
    /// </summary>
    private static Disease? GuideDisease(Disease? disease, bool isUncertain) => isUncertain ? null : disease;

    // UAT 21/12: các bước xử lý lấy từ mục 4 bài Sổ tay đã xuất bản (bảng phác đồ cũ chỉ có dữ liệu thử)
    private static List<TreatmentStepDto> MapTreatmentSteps(Disease? disease, int? harvestDaysLeft) =>
        HandbookTreatmentParser.FromDisease(disease, harvestDaysLeft);

    // BUG-02: bắt buộc lọc IsAllowed và !IsDeleted
    private static List<ProductDto> MapAllowedProducts(Disease? disease, int? harvestDaysLeft) =>
        disease?.DiseaseProducts
            .Where(dp => dp.Product != null && dp.Product.IsAllowed && !dp.Product.IsDeleted)
            .Select(dp => new ProductDto
            {
                Id = dp.Product.Id,
                Name = dp.Product.Name,
                ActiveIngredient = dp.Product.ActiveIngredient ?? string.Empty,
                Price = dp.Product.Price,
                Unit = dp.Product.Unit ?? "Chai",
                ImageUrl = dp.Product.ImageUrl,
                DosageInstruction = UsageRuleResolver.GeneralDosageText(dp.Product.DosageInstruction),
                PhiDays = dp.Product.PhiDays,
                MedicineType = dp.Product.MedicineType,
                HarvestStatus = HarvestPhiRule.ClassifyProduct(dp.Product.MedicineType, dp.Product.PhiDays, harvestDaysLeft)
            }).ToList() ?? new List<ProductDto>();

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

    /// <summary>
    /// loi-code 13.3: tên bệnh đúng chuyên gia chọn, để trang của nông dân lấy làm tiêu đề thay cho bệnh model đoán sai.
    /// Chỉ khi kết luận "Model sai" (INCORRECT) và có bệnh khác bệnh model đoán; còn lại null.
    /// </summary>
    public static string? ExpertDiseaseLabel(DiagnosisRecord record)
    {
        if (OtherDiseaseLabel(record) is { } other) return other;
        if (record.ExpertDisease is null || record.ExpertVerdict != ExpertVerdicts.Incorrect) return null;
        if (record.ExpertDiseaseId == record.DiseaseId) return null;
        var name = record.ExpertDisease.CommonNameVi;
        return string.IsNullOrWhiteSpace(name) ? record.ExpertDisease.ClassCode : name;
    }

    /// <summary>Bệnh dùng để hiển thị và hướng dẫn: bệnh chuyên gia chọn nếu đã sửa, còn lại là bệnh model đoán.</summary>
    public static Disease? EffectiveDisease(DiagnosisRecord record)
    {
        // Bệnh tự nhập: dựng tạm để lấy tên, không mã lớp, không thuốc, không bài Sổ tay (không lưu vào CSDL)
        if (OtherDiseaseLabel(record) is { } other)
        {
            return new Disease { ClassCode = string.Empty, CommonNameVi = other, Plant = new PlantCategory { Name = record.ExpertOtherPlant ?? string.Empty } };
        }
        return ExpertDiseaseLabel(record) is null ? record.Disease : record.ExpertDisease;
    }

    /// <summary>Tên bệnh chuyên gia tự nhập vì danh mục chưa có; null nếu không phải trường hợp này.</summary>
    public static string? OtherDiseaseLabel(DiagnosisRecord record) =>
        record.ExpertVerdict == ExpertVerdicts.Incorrect && !string.IsNullOrWhiteSpace(record.ExpertOtherDisease)
            ? record.ExpertOtherDisease : null;

    /// <summary>Chuyên gia đã xác nhận đúng hoặc đã chọn bệnh khác: không còn coi là "chưa chắc" nữa.</summary>
    public static bool ResolvedByExpert(DiagnosisRecord record) =>
        record.ExpertVerdict == ExpertVerdicts.Correct || ExpertDiseaseLabel(record) is not null;

    private static string? DiseaseLabel(Disease? disease) =>
        string.IsNullOrWhiteSpace(disease?.CommonNameVi) ? disease?.ClassCode : disease.CommonNameVi;

    /// <summary>Ca đã gửi chuyên gia và mô tả lần này trống hoặc đã được nối ở lần trước.</summary>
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
    /// Dòng mức độ trên trang kết quả. TASK-68 đợt 2: kết quả chưa chắc chắn (độ tin cậy dưới 0,90, TASK-58)
    /// thì không dọa "Nghiêm trọng, cần xử lý trong 24-48h", chỉ nhắc chụp lại.
    /// </summary>
    public static string SeverityText(bool healthy, int? diseaseSeverity, bool isUncertain)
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
