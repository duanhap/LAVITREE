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
    private readonly IMinioStorageService _storage;
    private readonly IDiagnosisRepository _diagnoses;
    private readonly IDiseaseRepository _diseases;
    private readonly IKnowledgeSourceRepository _knowledgeSources;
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
        IMinioStorageService storage,
        IDiagnosisRepository diagnoses,
        IDiseaseRepository diseases,
        IKnowledgeSourceRepository knowledgeSources,
        IUnitOfWork unitOfWork,
        IVisionInferenceLogWriter visionLogWriter,
        ILogger<DiagnosisService> logger)
    {
        _aiVision = aiVision;
        _storage = storage;
        _diagnoses = diagnoses;
        _diseases = diseases;
        _knowledgeSources = knowledgeSources;
        _unitOfWork = unitOfWork;
        _visionLogWriter = visionLogWriter;
        _logger = logger;
    }

    public async Task<ServiceResult<DiagnoseResponseDto>> DiagnoseAsync(
        DiagnosisImage? image, string? notes, Guid? userId, CancellationToken cancellationToken)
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
            return await DiagnoseCoreAsync(image, notes, userId, visionLog, cancellationToken);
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

    private async Task<ServiceResult<DiagnoseResponseDto>> DiagnoseCoreAsync(
        DiagnosisImage? image,
        string? notes,
        Guid? userId,
        VisionInferenceLog visionLog,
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

        // 2.1. Kiểm tra độ dài ghi chú (tối đa 1000 ký tự - BUG-22)
        if (!string.IsNullOrEmpty(notes) && notes.Length > 1000)
        {
            visionLog.Outcome = VisionOutcomes.InvalidImage;
            visionLog.ErrorCode = "NOTES_TOO_LONG";
            return ServiceResult<DiagnoseResponseDto>.Fail(ServiceStatus.Invalid, "Ghi chú không được vượt quá 1000 ký tự.");
        }

        AiPredictionResponse aiResult;
        try
        {
            await using var imageStream = image.OpenRead();
            aiResult = await _aiVision.PredictAsync(imageStream, image.FileName, includeHeatmap: true, cancellationToken);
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

        var isHealthy = aiResult.Top1?.IsHealthy == true || predictedClass.EndsWith("___healthy", StringComparison.OrdinalIgnoreCase);
        var severityLevel = DescribeSeverity(disease, isHealthy);

        // Lấy tên tiếng Việt cho Top3 dự đoán
        var top3Codes = aiResult.Top3.Select(t => t.ClassCode).ToList();
        var top3Dict = await _diseases.GetNamesByClassCodesAsync(top3Codes, cancellationToken);

        // Trích xuất phác đồ xử lý chuẩn IPM
        var treatmentGuidelines = MapTreatmentSteps(disease);

        // Trích xuất danh mục thuốc BVTV đặc trị (BUG-02: Bắt buộc lọc IsAllowed và !IsDeleted)
        var recommendedProducts = MapAllowedProducts(disease);

        // Trích xuất 1-3 tài liệu khuyến nông đối chứng từ KnowledgeSources (BUG-25)
        var verifiedSources = await _knowledgeSources.GetApprovedSourcesAsync(predictedClass, MaxVerifiedSources, cancellationToken);

        // 4.4. Lưu vết ca chẩn đoán vào DiagnosisRecords trong PostgreSQL (Chỉ lưu khi đã đăng nhập)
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
                OriginalImageUrl = originalImageUrl,
                GradCamImageUrl = gradCamImageUrl,
                Confidence = aiResult.Top1?.Confidence ?? 0f,
                IsUncertain = aiResult.IsUncertain,
                ConfusionGroup = aiResult.Top1?.ConfusionGroup,
                Top3Json = top3Serialized,
                Notes = notes,
                RecoveryStatus = "Đang theo dõi",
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
            PlantName = r.Disease?.Plant?.Name ?? "Cây trồng",
            DiseaseName = r.Disease?.CommonNameVi ?? r.Disease?.ClassCode ?? "Bệnh chưa phân loại",
            ClassCode = r.Disease?.ClassCode ?? string.Empty,
            Confidence = r.Confidence,
            IsUncertain = r.IsUncertain,
            ConfusionGroup = r.ConfusionGroup,
            RequiresExpert = r.RequiresExpert,
            ExpertNotes = r.ExpertNotes,
            ExpertReviewedAt = r.ExpertReviewedAt,
            RecoveryStatus = r.RecoveryStatus ?? "Đang theo dõi",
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

    public async Task<ServiceResult<DiagnoseResponseDto>> GetHistoryDetailAsync(
        Guid id, Guid userId, bool isAdmin, CancellationToken cancellationToken)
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

        var disease = record.Disease;
        var predictedClass = disease?.ClassCode ?? string.Empty;

        // Trích xuất phác đồ xử lý IPM
        var treatmentGuidelines = MapTreatmentSteps(disease);

        // Trích xuất danh mục thuốc gợi ý
        var recommendedProducts = MapAllowedProducts(disease);

        // Trích xuất tài liệu khuyến nông đối chứng
        var verifiedSources = await _knowledgeSources.GetApprovedSourcesAsync(predictedClass, MaxVerifiedSources, cancellationToken);

        var isHealthy = predictedClass.EndsWith("___healthy", StringComparison.OrdinalIgnoreCase);
        var severityLevel = DescribeSeverity(disease, isHealthy);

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
            RequiresExpert = record.RequiresExpert,
            ExpertNotes = record.ExpertNotes,
            ExpertReviewedAt = record.ExpertReviewedAt,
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

        return ServiceResult<DiagnoseResponseDto>.Ok(response);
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
            FarmerNotes = record.Notes,
            Message = "Đã gửi thông tin ca bệnh tới Bác sĩ Cây trồng phụ trách khu vực."
        });
    }

    public Task<List<EscalationItemDto>> GetEscalationsAsync(
        string? predictedClass, int? expertDiseaseId, string? verdict, CancellationToken cancellationToken) =>
        _diagnoses.GetEscalationsAsync(predictedClass, expertDiseaseId, verdict, cancellationToken);

    public async Task<ServiceResult<ExpertReviewResultDto>> ReviewAsync(Guid id, ExpertReviewDto dto, CancellationToken cancellationToken)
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
        if (!string.IsNullOrWhiteSpace(dto.ExpertVerdict))
        {
            verdict = dto.ExpertVerdict.Trim().ToUpperInvariant();
            if (!ExpertVerdicts.All.Contains(verdict))
            {
                return ServiceResult<ExpertReviewResultDto>.Fail(ServiceStatus.Invalid, "Kết luận không hợp lệ. Chọn Model đúng (CORRECT), Model sai (INCORRECT) hoặc Chưa kết luận được (INCONCLUSIVE).");
            }
            if (verdict == ExpertVerdicts.Incorrect)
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
        else if (dto.ExpertDiseaseId.HasValue)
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

        // Lưu phản hồi của chuyên gia, bảo toàn nguyên vẹn Notes của nông dân
        record.ExpertNotes = trimmedNotes;
        record.ExpertReviewedAt = DateTime.UtcNow;
        if (verdict != null)
        {
            // Client cũ không gửi verdict thì giữ nguyên kết luận đã có
            record.ExpertVerdict = verdict;
            record.ExpertDiseaseId = expertDiseaseId;
        }

        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return ServiceResult<ExpertReviewResultDto>.Ok(new ExpertReviewResultDto
        {
            DiagnosisId = record.Id,
            FarmerNotes = record.Notes,
            ExpertNotes = record.ExpertNotes,
            ExpertReviewedAt = record.ExpertReviewedAt,
            ExpertVerdict = record.ExpertVerdict,
            ExpertDiseaseId = record.ExpertDiseaseId
        });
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

    private static List<TreatmentStepDto> MapTreatmentSteps(Disease? disease) =>
        disease?.TreatmentPlans.Select(tp => new TreatmentStepDto
        {
            StepOrder = tp.StepOrder,
            ActionTitle = tp.ActionTitle,
            Instructions = tp.Instructions,
            IsolationDays = tp.IsolationDays
        }).ToList() ?? new List<TreatmentStepDto>();

    // BUG-02: bắt buộc lọc IsAllowed và !IsDeleted
    private static List<ProductDto> MapAllowedProducts(Disease? disease) =>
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
                DosageInstruction = dp.Product.DosageInstruction
            }).ToList() ?? new List<ProductDto>();

    private static string DescribeSeverity(Disease? disease, bool isHealthy) =>
        isHealthy
            ? "Cây khỏe mạnh (Không phát hiện bệnh)"
            : (disease?.SeverityLevel ?? 2) switch
            {
                1 => "Nhẹ (Theo dõi định kỳ)",
                3 => "Khẩn cấp (Cần xử lý ngay lập tức)",
                _ => "Nghiêm trọng (Cần xử lý trong 24-48h)"
            };
}
