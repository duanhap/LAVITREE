using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Hosting;
using Lavitree.Infrastructure.Services;
using Microsoft.Extensions.Logging;
using System.Text.Json.Serialization;
using System.Security.Claims;
using Lavitree.Api.Security;
using Lavitree.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Lavitree.Infrastructure.Persistence;
using Lavitree.Application.DTOs;
using Lavitree.Domain.Entities;
using Lavitree.Application.Services;

namespace Lavitree.Api.Controllers;

[ApiController]
[Route("api/v1/[controller]")]
[EnableRateLimiting("public_api_policy")]
public class MedicinesController : ControllerBase
{
    private readonly LavitreeDbContext _dbContext;
    private readonly string _publicUrl;
    private readonly ILogger<MedicinesController> _logger;
    private readonly IWebHostEnvironment _env;

    public MedicinesController(
        LavitreeDbContext dbContext,
        ILogger<MedicinesController> logger,
        IWebHostEnvironment env)
    {
        _dbContext = dbContext;
        _logger = logger;
        _env = env;
        _publicUrl = Environment.GetEnvironmentVariable("MINIO_PUBLIC_URL")?.TrimEnd('/') ?? "";
    }

    private string FormatImageUrl(string relativePath)
    {
        if (string.IsNullOrEmpty(relativePath) || relativePath.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || relativePath.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            return relativePath;
        }
        return string.IsNullOrEmpty(_publicUrl) ? relativePath : $"{_publicUrl}{relativePath}";
    }

    /// <summary>
    /// GET /api/v1/medicines/search
    /// Giao ước Ngày Đầu Tiên (Day 1 Contract - SSOT: api-contracts.md Mục 3.4)
    /// Cung cấp dữ liệu thuốc BVTV cho FastMCP Tool query_pesticide_store và Lavitree Store.
    /// Tối ưu hóa: Truy vấn và lọc trực tiếp tại PostgreSQL bằng SQL để tránh tải toàn bộ bảng lên RAM.
    /// </summary>
    [HttpGet("search")]
    public async Task<IActionResult> Search(
        [FromQuery] string? diseaseCode,
        [FromQuery] bool? requireRainResistant,
        [FromQuery] bool allowedOnly = true,
        [FromQuery] int? page = null,
        [FromQuery] int? pageSize = null)
    {
        // BUG-34: phân trang tùy chọn (pageSize 1–200, mặc định 50); không có page thì trả đủ như trước
        if (page is < 1 || pageSize is < 1 or > 200)
        {
            return BadRequest(new { message = "page phải ≥ 1, pageSize từ 1 đến 200." });
        }

        // Danh sách có thuốc cấm chỉ dành cho Admin; khách, nông dân và Agent chỉ thấy thuốc được phép
        if (!allowedOnly && !User.IsExpertOrAdmin())
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = "Chỉ quản trị viên và chuyên gia được xem thuốc không được cấp phép."
            });
        }

        List<MedicineItemDto> items;
        bool isFallback = false;

        try
        {
            // Xây dựng IQueryable lọc trực tiếp tại CSDL (chống tràn RAM khi bảng Products có hàng ngàn thuốc)
            var query = _dbContext.Products
                .Include(p => p.DiseaseProducts)
                    .ThenInclude(dp => dp.Disease)
                        .ThenInclude(d => d.Plant)
                .AsNoTracking()
                .Where(p => !p.IsDeleted);

            if (allowedOnly)
            {
                query = query.Where(p => p.IsAllowed);
            }

            if (requireRainResistant.HasValue && requireRainResistant.Value)
            {
                query = query.Where(p => p.RainResistant);
            }

            if (!string.IsNullOrWhiteSpace(diseaseCode))
            {
                var normCode = diseaseCode.Trim().ToLower();
                query = query.Where(p => p.DiseaseProducts.Any(dp => dp.Disease != null && dp.Disease.ClassCode.ToLower() == normCode));
            }

            var dbProducts = await query.OrderBy(p => p.Id).ToListAsync(); // thứ tự cố định cho phân trang (BUG-34)
            if (allowedOnly)
            {
                // Chất bị cấm SAU khi sản phẩm được lưu (thông tư mới) cũng phải loại ngay (TASK-19)
                dbProducts = dbProducts.Where(p => !IsBannedIngredient(p.Name) && !IsBannedIngredient(p.ActiveIngredient)).ToList();
            }

            if (dbProducts.Count > 0)
            {
                var rulesByProduct = await LoadUsageRulesAsync(dbProducts.Select(p => p.Id), includePending: !allowedOnly);
                var trimmedDiseaseCode = string.IsNullOrWhiteSpace(diseaseCode) ? null : diseaseCode.Trim();
                items = dbProducts.Select(p =>
                {
                    ResolvedUsageView? resolvedUsage = null;
                    if (trimmedDiseaseCode != null)
                    {
                        var matchedDisease = p.DiseaseProducts
                            .Select(dp => dp.Disease)
                            .FirstOrDefault(d => d != null && string.Equals(d.ClassCode, trimmedDiseaseCode, StringComparison.OrdinalIgnoreCase));
                        if (matchedDisease != null)
                        {
                            var productRules = rulesByProduct.TryGetValue(p.Id, out var rList) ? rList : new List<ProductUsageRule>();
                            resolvedUsage = UsageRuleResolver.ResolveForDisease(p, productRules, matchedDisease);
                        }
                    }

                    return new MedicineItemDto
                    {
                        Id = p.Id,
                        Name = p.Name,
                        ActiveIngredient = p.ActiveIngredient,
                        MedicineType = p.MedicineType,
                        Price = p.Price,
                        Unit = p.Unit ?? "Chai",
                        DosageInstruction = allowedOnly ? UsageRuleResolver.GeneralDosageText(p.DosageInstruction) : p.DosageInstruction,
                        PhiDays = p.PhiDays,
                        IsAllowed = p.IsAllowed,
                        RainResistant = p.RainResistant,
                        StockQuantity = p.StockQuantity,
                        Availability = p.Availability ?? "IN_STOCK",
                        InfoSourceUrl = p.InfoSourceUrl,
                        ImageUrl = FormatImageUrl(p.ImageUrl ?? ""),
                        TargetDiseases = p.DiseaseProducts
                            .Where(dp => dp.Disease != null)
                            .Select(dp => dp.Disease.ClassCode)
                            .ToList(),
                        UsageProfile = BuildUsageView(p, rulesByProduct, p.DiseaseProducts.Select(dp => dp.Disease)),
                        ResolvedUsage = resolvedUsage
                    };
                }).ToList();
            }
            else
            {
                // Kiểm tra xem bảng Products có trống hoàn toàn không (hay chỉ là không khớp điều kiện tìm kiếm)
                var hasAnyProducts = await _dbContext.Products.AnyAsync();
                if (!hasAnyProducts && (_env.IsDevelopment() || Environment.GetEnvironmentVariable("ENABLE_DEV_FALLBACK") == "true"))
                {
                    _logger.LogWarning("[MedicinesController] CSDL Products rỗng hoàn toàn, kích hoạt fallback cho Development.");
                    var fallbackQuery = GetFallbackMedicines().AsQueryable();

                    if (allowedOnly)
                    {
                        fallbackQuery = fallbackQuery.Where(m => m.IsAllowed);
                    }
                    if (requireRainResistant.HasValue && requireRainResistant.Value)
                    {
                        fallbackQuery = fallbackQuery.Where(m => m.RainResistant);
                    }
                    if (!string.IsNullOrWhiteSpace(diseaseCode))
                    {
                        fallbackQuery = fallbackQuery.Where(m => m.TargetDiseases.Any(d => d.Equals(diseaseCode, StringComparison.OrdinalIgnoreCase)));
                    }

                    items = fallbackQuery.ToList();
                    isFallback = true;
                }
                else
                {
                    items = new List<MedicineItemDto>();
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "[MedicinesController] Lỗi khi truy vấn CSDL danh mục thuốc.");
            if (_env.IsDevelopment() || Environment.GetEnvironmentVariable("ENABLE_DEV_FALLBACK") == "true")
            {
                _logger.LogWarning("[MedicinesController] Fallback sang danh mục mẫu do lỗi kết nối CSDL trong chế độ Dev.");
                var fallbackQuery = GetFallbackMedicines().AsQueryable();

                if (allowedOnly)
                {
                    fallbackQuery = fallbackQuery.Where(m => m.IsAllowed);
                }
                if (requireRainResistant.HasValue && requireRainResistant.Value)
                {
                    fallbackQuery = fallbackQuery.Where(m => m.RainResistant);
                }
                if (!string.IsNullOrWhiteSpace(diseaseCode))
                {
                    fallbackQuery = fallbackQuery.Where(m => m.TargetDiseases.Any(d => d.Equals(diseaseCode, StringComparison.OrdinalIgnoreCase)));
                }

                items = fallbackQuery.ToList();
                isFallback = true;
            }
            else
            {
                // BUG-09: Ở môi trường Production không nuốt lỗi, trả HTTP 503 Service Unavailable
                return StatusCode(StatusCodes.Status503ServiceUnavailable, new
                {
                    message = "Dịch vụ tra cứu thuốc BVTV tạm thời không khả dụng do gián đoạn cơ sở dữ liệu."
                });
            }
        }

        var total = items.Count;
        if (page.HasValue)
        {
            var size = pageSize ?? 50;
            items = items.Skip((page.Value - 1) * size).Take(size).ToList();
        }

        return Ok(new
        {
            total,
            page,
            page_size = page.HasValue ? pageSize ?? 50 : (int?)null,
            disease_code = diseaseCode ?? "ALL",
            is_fallback = isFallback,
            items
        });
    }

    private List<MedicineItemDto> GetFallbackMedicines()
    {
        return new List<MedicineItemDto>
        {
            new MedicineItemDto
            {
                Id = 1,
                Name = "Ridomil Gold 68WG",
                ActiveIngredient = "Metalaxyl-M 40g/kg + Mancozeb 640g/kg",
                MedicineType = "Hóa học",
                Price = 65000m,
                DosageInstruction = "Pha 50g cho bình 16L nước, phun ướt đều mặt lá khi bệnh chớm xuất hiện",
                PhiDays = 14,
                IsAllowed = true,
                RainResistant = true,
                StockQuantity = 150,
                ImageUrl = "", // BUG-37: file ảnh này không tồn tại trong MinIO
                TargetDiseases = new List<string> { "Tomato___Late_blight", "Potato___Late_blight" }
            },
            new MedicineItemDto
            {
                Id = 2,
                Name = "Antracol 70WP",
                ActiveIngredient = "Propineb 700g/kg + Kẽm (Zn++)",
                MedicineType = "Hóa học",
                Price = 45000m,
                DosageInstruction = "Pha 40-50g cho bình 16L nước, phun phòng trừ mốc sương và thán thư",
                PhiDays = 7,
                IsAllowed = true,
                RainResistant = false,
                StockQuantity = 120,
                ImageUrl = "", // BUG-37: file ảnh này không tồn tại trong MinIO
                TargetDiseases = new List<string> { "Tomato___Late_blight", "Tomato___Early_blight", "Pepper,_bell___Bacterial_spot" }
            },
            new MedicineItemDto
            {
                Id = 3,
                Name = "Chế phẩm sinh học Trichoderma Bacillus",
                ActiveIngredient = "Trichoderma spp. (10^9 CFU/g) + Bacillus subtilis",
                MedicineType = "Sinh học",
                Price = 55000m,
                DosageInstruction = "Pha 30g cho bình 16L nước hoặc tưới gốc đối kháng nấm bệnh",
                PhiDays = 7,
                IsAllowed = true,
                RainResistant = true,
                StockQuantity = 200,
                ImageUrl = "", // BUG-37: file ảnh này không tồn tại trong MinIO
                TargetDiseases = new List<string> { "Tomato___Late_blight", "Tomato___Early_blight", "Tomato___Target_Spot" }
            },
            new MedicineItemDto
            {
                Id = 4,
                Name = "Thuốc trừ nấm Score 250EC",
                ActiveIngredient = "Difenoconazole 250g/L",
                MedicineType = "Hóa học",
                Price = 85000m,
                DosageInstruction = "Pha 10ml cho bình 16L nước, phun khi vết đốm vừa xuất hiện",
                PhiDays = 7,
                IsAllowed = true,
                RainResistant = true,
                StockQuantity = 80,
                ImageUrl = "", // BUG-37: file ảnh này không tồn tại trong MinIO
                TargetDiseases = new List<string> { "Tomato___Early_blight", "Corn_(maize)___Common_rust_" }
            },
            new MedicineItemDto
            {
                Id = 5,
                Name = "Thuốc trừ cỏ cấm Paraquat / 2.4-D Cũ (Đã bị Cục BVTV cấm)",
                ActiveIngredient = "Paraquat Dichloride",
                MedicineType = "Hóa chất cấm",
                Price = 30000m,
                DosageInstruction = "Bị cấm lưu hành, tuyệt đối không sử dụng",
                PhiDays = 999,
                IsAllowed = false, // Dùng để kiểm thử Hard Guardrail lọc thuốc cấm
                RainResistant = false,
                StockQuantity = 0,
                ImageUrl = "",
                TargetDiseases = new List<string> { "Tomato___Late_blight" }
            }
        };
    }

    // Danh mục chất cấm: bảng BannedSubstances (TASK-19), xem BannedSubstanceRegistry

    public const string FarmingSupplyType = "Vật tư canh tác";
    private static readonly HashSet<string> ValidMedicineTypes = new(StringComparer.Ordinal) { "Hóa học", "Sinh học", FarmingSupplyType };
    private static readonly HashSet<string> ValidAvailabilities = new(StringComparer.Ordinal) { "IN_STOCK", "OUT_OF_STOCK", "NOT_SOLD" };

    private static bool IsHttpUrl(string? url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var u) && (u.Scheme == Uri.UriSchemeHttp || u.Scheme == Uri.UriSchemeHttps);

    /// <summary>Chuẩn hóa + kiểm tra phiếu cách dùng (TASK-18). Phiếu rỗng → null. Lỗi → error khác null.</summary>
    private static Lavitree.Domain.Entities.UsageProfile? PrepareUsageProfile(Lavitree.Domain.Entities.UsageProfile? profile, out string? error)
    {
        error = null;
        if (profile == null) return null;
        profile.Normalize();
        if (profile.IsEmpty) return null;
        var errors = profile.Validate();
        if (errors.Count > 0)
        {
            error = "Phiếu cách dùng không hợp lệ: " + string.Join(" ", errors);
            return null;
        }
        return profile;
    }

    public static bool IsBannedIngredient(string? ingredient) => BannedSubstanceRegistry.IsBanned(ingredient);

    public class MedicineItemDto
    {
        [JsonPropertyName("id")]
        public int Id { get; set; }

        [JsonPropertyName("name")]
        public string Name { get; set; } = string.Empty;

        [JsonPropertyName("active_ingredient")]
        public string? ActiveIngredient { get; set; }

        [JsonPropertyName("medicine_type")]
        public string MedicineType { get; set; } = "Hóa học";

        [JsonPropertyName("price")]
        public decimal Price { get; set; }

        [JsonPropertyName("unit")]
        public string Unit { get; set; } = "Chai";

        [JsonPropertyName("dosage_instruction")]
        public string DosageInstruction { get; set; } = string.Empty;

        [JsonPropertyName("phi_days")]
        public int? PhiDays { get; set; }

        [JsonPropertyName("is_allowed")]
        public bool IsAllowed { get; set; } = true;

        [JsonPropertyName("rain_resistant")]
        public bool RainResistant { get; set; } = false;

        [JsonPropertyName("stock_quantity")]
        public int StockQuantity { get; set; } = 100;

        [JsonPropertyName("availability")]
        public string Availability { get; set; } = "IN_STOCK";

        [JsonPropertyName("info_source_url")]
        public string? InfoSourceUrl { get; set; }

        [JsonPropertyName("image_url")]
        public string ImageUrl { get; set; } = string.Empty;

        [JsonPropertyName("target_diseases")]
        public List<string> TargetDiseases { get; set; } = new();

        /// <summary>Phiếu bao bì + bản xem liều theo cây / bệnh (TASK-29).</summary>
        [JsonPropertyName("usage_profile")]
        public Lavitree.Application.DTOs.UsageProfileView? UsageProfile { get; set; }

        /// <summary>Một liều duy nhất đã phân giải theo diseaseCode (chỉ xuất hiện khi có diseaseCode — TASK-32).</summary>
        [JsonPropertyName("resolved_usage")]
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        public Lavitree.Application.DTOs.ResolvedUsageView? ResolvedUsage { get; set; }
    }

    public class UpdateMedicineDto
    {
        [JsonPropertyName("name")]
        public string? Name { get; set; }

        [JsonPropertyName("active_ingredient")]
        public string? ActiveIngredient { get; set; }

        /// <summary>Phần mô tả của thuốc. Liều bao bì nằm chung cột và do chuyên gia sửa.</summary>
        [JsonPropertyName("description")]
        public string? Description { get; set; }

        /// <summary>Không nhận nữa: liều do chuyên gia ghi. Gửi lên thì báo lỗi rõ.</summary>
        [JsonPropertyName("dosage_instruction")]
        public string? DosageInstruction { get; set; }

        [JsonPropertyName("is_allowed")]
        public bool? IsAllowed { get; set; }

        [JsonPropertyName("phi_days")]
        public int? PhiDays { get; set; }

        [JsonPropertyName("price")]
        public decimal? Price { get; set; }

        [JsonPropertyName("unit")]
        public string? Unit { get; set; }

        [JsonPropertyName("stock_quantity")]
        public int? StockQuantity { get; set; }

        /// <summary>Số tồn admin nhìn thấy khi mở form. Khác số hiện tại (vừa có đơn) thì trả 409, không ghi đè.</summary>
        [JsonPropertyName("expected_stock_quantity")]
        public int? ExpectedStockQuantity { get; set; }

        [JsonPropertyName("availability")]
        public string? Availability { get; set; }

        [JsonPropertyName("info_source_url")]
        public string? InfoSourceUrl { get; set; }

        [JsonPropertyName("medicine_type")]
        public string? MedicineType { get; set; }

        /// <summary>null = giữ nguyên; "" = gỡ ảnh; còn lại phải là http(s).</summary>
        [JsonPropertyName("image_url")]
        public string? ImageUrl { get; set; }

        /// <summary>null = giữ nguyên; danh sách (kể cả rỗng) = thay toàn bộ liên kết bệnh hại theo ClassCode.</summary>
        [JsonPropertyName("target_diseases")]
        public List<string>? TargetDiseases { get; set; }

        /// <summary>null = giữ nguyên; phiếu (kể cả rỗng {}) = thay toàn bộ, phiếu rỗng = xóa phiếu.</summary>
        [JsonPropertyName("usage_profile")]
        public Lavitree.Domain.Entities.UsageProfile? UsageProfile { get; set; }
    }

    /// <summary>
    /// POST /api/v1/medicines
    /// Thêm thuốc/vật tư mới vào kho (Admin) (TASK-15 Pha 3)
    /// </summary>
    [HttpPost]
    [Authorize(Policy = AuthPolicies.AdminOnly)]
    public async Task<IActionResult> CreateMedicine([FromBody] Lavitree.Application.DTOs.CreateProductRequestDto dto)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(ModelState);
        }

        if ((dto.TargetDiseases?.Any(c => !string.IsNullOrWhiteSpace(c)) ?? false) || !string.IsNullOrWhiteSpace(dto.TargetDiseaseCode) || dto.PlantUsage != null)
        {
            return BadRequest(new { detail = ExpertLinksDiseases });
        }
        if (dto.UsageProfile != null)
        {
            return BadRequest(new { detail = ExpertSetsDose });
        }

        var medicineType = dto.MedicineType?.Trim() ?? string.Empty;
        if (!ValidMedicineTypes.Contains(medicineType))
        {
            return BadRequest(new { detail = "Loại sản phẩm phải là 'Hóa học', 'Sinh học' hoặc 'Vật tư canh tác'." });
        }
        var availability = string.IsNullOrWhiteSpace(dto.Availability) ? "IN_STOCK" : dto.Availability.Trim().ToUpperInvariant();
        if (!ValidAvailabilities.Contains(availability))
        {
            return BadRequest(new { detail = "Tình trạng bán phải là IN_STOCK, OUT_OF_STOCK hoặc NOT_SOLD." });
        }
        var isFarmingSupply = medicineType == FarmingSupplyType;
        if ((InventoryRules.PriceError(dto.Price) ?? InventoryRules.StockError(dto.StockQuantity)) is { } numberError)
        {
            return BadRequest(new { detail = numberError });
        }

        // Link nguồn: chỉ http/https nếu có nhập (tùy chọn tra cứu)
        var infoSourceUrl = string.IsNullOrWhiteSpace(dto.InfoSourceUrl) ? null : dto.InfoSourceUrl.Trim();
        if (infoSourceUrl != null && !IsHttpUrl(infoSourceUrl))
        {
            return BadRequest(new { detail = "Link nguồn phải là địa chỉ http(s) hợp lệ." });
        }

        // Chốt chặn thuốc cấm: quét cả tên và hoạt chất với mọi loại (tránh khai "vật tư" để lách)
        var isBanned = IsBannedIngredient(dto.ActiveIngredient) || IsBannedIngredient(dto.Name);
        if (isBanned && dto.IsAllowed)
        {
            var names = string.Join(", ", BannedSubstanceRegistry.FindBanned($"{dto.Name} {dto.ActiveIngredient}"));
            return BadRequest(new { detail = $"Sản phẩm chứa hoạt chất cấm sử dụng tại Việt Nam ({names}) theo Thông tư 75/2025. Không thể bật lưu hành." });
        }

        // PHI (thời gian cách ly trước thu hoạch): KHÔNG tự điền mặc định. Con số này được hiện cho nông dân và
        // dùng trong guardrail của Lavi (chặn thuốc khi còn ít ngày tới thu hoạch), nên phải lấy từ nhãn/nguồn.
        // Thuốc hóa học và sinh học bắt buộc nhập (khớp CHECK CK_Products_PhiDays_RequiredForMedicine và
        // schema MCP của Agent); vật tư canh tác không áp dụng → null.
        int? phiDays = null;
        if (!isFarmingSupply)
        {
            if (!dto.PhiDays.HasValue)
            {
                return BadRequest(new { detail = "Thuốc hóa học/sinh học bắt buộc nhập thời gian cách ly (PHI) theo nhãn thuốc hoặc nguồn tra cứu. Hệ thống không tự điền giá trị mặc định." });
            }
            if (dto.PhiDays.Value < 0 || dto.PhiDays.Value > 365)
            {
                return BadRequest(new { detail = "Thời gian cách ly (PHI) phải từ 0 đến 365 ngày." });
            }
            phiDays = dto.PhiDays.Value;
        }

        var product = new Lavitree.Domain.Entities.Product
        {
            Name = dto.Name.Trim(),
            ActiveIngredient = isFarmingSupply ? null : dto.ActiveIngredient?.Trim(),
            MedicineType = medicineType,
            Price = dto.Price,
            Unit = string.IsNullOrWhiteSpace(dto.Unit) ? "Chai" : dto.Unit.Trim(),
            ImageUrl = string.IsNullOrWhiteSpace(dto.ImageUrl) ? null : dto.ImageUrl.Trim(),
            // Chỉ nhận phần mô tả; liều do chuyên gia ghi sau
            DosageInstruction = ProductText.Combine(
                ProductText.Split(dto.DosageInstruction).Description,
                isFarmingSupply ? "Sử dụng theo hướng dẫn nhà sản xuất" : "Pha theo hướng dẫn trên bao bì"),
            PhiDays = phiDays,
            StockQuantity = dto.StockQuantity,
            Availability = availability,
            InfoSourceUrl = infoSourceUrl,
            IsAllowed = !isBanned && dto.IsAllowed,
            RainResistant = false,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };

        _dbContext.Products.Add(product);
        await _dbContext.SaveChangesAsync();

        // Thuốc tạo theo lời nhờ của chuyên gia: báo là kho đã có, chuyên gia gắn bệnh và ghi liều sau
        if (dto.SuggestionId.HasValue)
        {
            var suggestion = await _dbContext.ProductSuggestions
                .FirstOrDefaultAsync(s => s.Id == dto.SuggestionId.Value && !s.IsDeleted);
            if (suggestion != null)
            {
                // Kho không phân biệt cây: cây nào đã nhờ thuốc này cũng được báo, tránh thêm trùng
                var targetMention = suggestion.MentionText.Trim().ToLower();
                var requested = await _dbContext.ProductSuggestions
                    .Where(s => !s.IsDeleted && s.Status == ProductSuggestionStatus.Requested && s.MentionText.Trim().ToLower() == targetMention)
                    .ToListAsync();
                foreach (var s in requested)
                {
                    s.Status = ProductSuggestionStatus.Stocked;
                    s.ProductId = product.Id;
                    s.UpdatedAt = DateTime.UtcNow;
                }
                await _dbContext.SaveChangesAsync();
            }
        }

        return CreatedAtAction(nameof(Search), new { id = product.Id }, new
        {
            id = product.Id,
            name = product.Name,
            active_ingredient = product.ActiveIngredient,
            medicine_type = product.MedicineType,
            price = product.Price,
            phi_days = product.PhiDays,
            availability = product.Availability,
            is_allowed = product.IsAllowed,
            stock_quantity = product.StockQuantity,
            usage_profile = product.UsageProfile
        });
    }

    /// <summary>
    /// PATCH /api/v1/medicines/{id}
    /// Quản lý kho thuốc (Admin): Bật/tắt IsAllowed, cập nhật PhiDays, giá và tồn kho
    /// </summary>
    [HttpPatch("{id:int}")]
    [Authorize(Policy = AuthPolicies.AdminOnly)]
    public async Task<IActionResult> UpdateMedicine(int id, [FromBody] UpdateMedicineDto dto)
    {
        if (dto.TargetDiseases != null)
        {
            return BadRequest(new { detail = ExpertLinksDiseases });
        }
        if (dto.UsageProfile != null || dto.DosageInstruction != null)
        {
            return BadRequest(new { detail = ExpertSetsDose });
        }

        var product = await _dbContext.Products.FirstOrDefaultAsync(p => p.Id == id && !p.IsDeleted);
        if (product == null)
        {
            return NotFound(new { detail = "Không tìm thấy sản phẩm thuốc BVTV." });
        }

        if (!string.IsNullOrWhiteSpace(dto.Name))
        {
            product.Name = dto.Name.Trim();
        }

        if (dto.ActiveIngredient != null)
        {
            var active = dto.ActiveIngredient.Trim();
            product.ActiveIngredient = active.Length > 0 ? active : null;
        }

        if (dto.Description != null)
        {
            // Mô tả và liều bao bì nằm chung một cột: chỉ thay phần mô tả, giữ nguyên liều chuyên gia đã ghi
            product.DosageInstruction = ProductText.Combine(dto.Description, ProductText.Split(product.DosageInstruction).Dosage);
        }

        var isBanned = IsBannedIngredient(product.Name) || IsBannedIngredient(product.ActiveIngredient);
        if (isBanned)
        {
            if (dto.IsAllowed == true)
            {
                var names = string.Join(", ", BannedSubstanceRegistry.FindBanned($"{product.Name} {product.ActiveIngredient}"));
                return BadRequest(new { detail = $"Sản phẩm chứa hoạt chất cấm sử dụng tại Việt Nam ({names}) theo Thông tư 75/2025. Không thể bật lưu hành." });
            }
            product.IsAllowed = false;
        }
        else if (dto.IsAllowed.HasValue)
        {
            product.IsAllowed = dto.IsAllowed.Value;
        }

        if (dto.PhiDays.HasValue)
        {
            if (dto.PhiDays.Value < 0 || dto.PhiDays.Value > 365)
            {
                return BadRequest(new { detail = "Số ngày cách ly (PhiDays) phải từ 0 đến 365 ngày." });
            }
            product.PhiDays = dto.PhiDays.Value;
        }

        if (dto.Price.HasValue)
        {
            if (InventoryRules.PriceError(dto.Price.Value) is { } priceError)
            {
                return BadRequest(new { detail = priceError });
            }
            product.Price = dto.Price.Value;
        }

        if (dto.Unit != null)
        {
            product.Unit = string.IsNullOrWhiteSpace(dto.Unit) ? "Chai" : dto.Unit.Trim();
        }

        int? newStock = null;
        if (dto.StockQuantity.HasValue)
        {
            if (InventoryRules.StockError(dto.StockQuantity.Value) is { } stockError)
            {
                return BadRequest(new { detail = stockError });
            }
            // Ghi ở cuối bằng câu UPDATE có điều kiện, không gán vào entity (tránh ghi đè số đơn vừa trừ)
            newStock = dto.StockQuantity.Value;
        }

        if (!string.IsNullOrWhiteSpace(dto.Availability))
        {
            var availability = dto.Availability.Trim().ToUpperInvariant();
            if (!ValidAvailabilities.Contains(availability))
            {
                return BadRequest(new { detail = "Tình trạng bán phải là IN_STOCK, OUT_OF_STOCK hoặc NOT_SOLD." });
            }
            product.Availability = availability;
        }

        if (dto.InfoSourceUrl != null)
        {
            var url = dto.InfoSourceUrl.Trim();
            if (url.Length > 0 && !IsHttpUrl(url))
            {
                return BadRequest(new { detail = "Link nguồn phải là địa chỉ http(s) hợp lệ." });
            }
            product.InfoSourceUrl = url.Length > 0 ? url : null;
        }

        if (!string.IsNullOrWhiteSpace(dto.MedicineType))
        {
            var medicineType = dto.MedicineType.Trim();
            if (!ValidMedicineTypes.Contains(medicineType))
            {
                return BadRequest(new { detail = "Loại sản phẩm phải là 'Hóa học', 'Sinh học' hoặc 'Vật tư canh tác'." });
            }
            product.MedicineType = medicineType;
        }

        if (dto.ImageUrl != null)
        {
            var img = dto.ImageUrl.Trim();
            // Ảnh lưu đường dẫn tương đối (MinIO) được GET trả về dạng tuyệt đối; gửi lại y nguyên = không đổi.
            if (img.Length > 0 && img == FormatImageUrl(product.ImageUrl ?? string.Empty))
            {
                // giữ nguyên
            }
            else if (img.Length > 0 && !IsHttpUrl(img))
            {
                return BadRequest(new { detail = "Ảnh sản phẩm phải là địa chỉ http(s) hợp lệ." });
            }
            else
            {
                product.ImageUrl = img.Length > 0 ? img : null;
            }
        }

        // Đổi vật tư thành thuốc mà chưa có PHI: báo lỗi rõ thay vì để CHECK constraint ném 500
        if (product.MedicineType != FarmingSupplyType && !product.PhiDays.HasValue)
        {
            return BadRequest(new { detail = "Thuốc hóa học/sinh học bắt buộc có thời gian cách ly (phi_days)." });
        }
        // Vật tư canh tác không có PHI (khớp CHECK constraint và cách tạo mới)
        if (product.MedicineType == FarmingSupplyType)
        {
            product.PhiDays = null;
        }

        if (newStock is int stock)
        {
            var expected = dto.ExpectedStockQuantity ?? product.StockQuantity;
            var updated = await _dbContext.Products
                .Where(p => p.Id == product.Id && p.StockQuantity == expected)
                .ExecuteUpdateAsync(set => set.SetProperty(p => p.StockQuantity, stock));
            if (updated == 0)
            {
                var latest = await _dbContext.Products.AsNoTracking()
                    .Where(p => p.Id == product.Id)
                    .Select(p => p.StockQuantity)
                    .FirstOrDefaultAsync();
                return Conflict(new
                {
                    code = "STOCK_CHANGED",
                    current_stock_quantity = latest,
                    detail = $"Tồn kho vừa thay đổi (hiện còn {latest}), có thể do đơn hàng mới. Chưa lưu gì: hãy xem lại số rồi lưu lại."
                });
            }
            if (stock != expected)
            {
                AdminAudit.Add(_dbContext, User, AdminActions.ProductStock, "PRODUCT", product.Id, $"{product.Name}: tồn kho {expected} → {stock}");
            }
            product.StockQuantity = stock;
            _dbContext.Entry(product).Property(p => p.StockQuantity).IsModified = false;
        }

        var allowedEntry = _dbContext.Entry(product).Property(p => p.IsAllowed);
        if (allowedEntry.IsModified && allowedEntry.OriginalValue != allowedEntry.CurrentValue)
        {
            AdminAudit.Add(_dbContext, User, AdminActions.ProductAllowed, "PRODUCT", product.Id,
                product.IsAllowed ? $"Bật lưu hành {product.Name}" : $"Dừng lưu hành {product.Name}");
        }

        product.UpdatedAt = DateTime.UtcNow;
        await _dbContext.SaveChangesAsync();

        var linkedDiseases = await _dbContext.DiseaseProducts
            .Where(dp => dp.ProductId == product.Id && dp.Disease != null)
            .Select(dp => dp.Disease)
            .ToListAsync();
        var targetDiseases = linkedDiseases.Select(d => d.ClassCode).ToList();
        var patchRules = await LoadUsageRulesAsync(new[] { product.Id }, includePending: true);

        return Ok(new
        {
            image_url = FormatImageUrl(product.ImageUrl ?? string.Empty),
            target_diseases = targetDiseases,
            id = product.Id,
            name = product.Name,
            active_ingredient = product.ActiveIngredient,
            dosage_instruction = product.DosageInstruction,
            is_allowed = product.IsAllowed,
            phi_days = product.PhiDays,
            price = product.Price,
            stock_quantity = product.StockQuantity,
            availability = product.Availability,
            info_source_url = product.InfoSourceUrl,
            medicine_type = product.MedicineType,
            usage_profile = BuildUsageView(product, patchRules, linkedDiseases),
            updated_at = product.UpdatedAt
        });
    }

    private const string ExpertLinksDiseases = "Gắn thuốc với bệnh và ghi liều theo cây là việc của chuyên gia.";
    private const string ExpertSetsDose = "Ghi và sửa liều là việc của chuyên gia. Hãy tải lại trang nếu vẫn thấy ô liều.";

    /// <summary>
    /// PUT /api/v1/medicines/{id}/package-dose: chuyên gia ghi liều chung của sản phẩm (theo nhãn, bao bì). Để trống cả hai = xóa.
    /// Lavi đọc ngay liều này khi cây chưa có liều riêng, nên phải có con số mới cho lưu.
    /// </summary>
    [HttpPut("{id:int}/package-dose")]
    [Authorize(Policy = AuthPolicies.ExpertOnly)]
    public async Task<IActionResult> SetPackageDose(int id, [FromBody] SetPackageDoseDto dto)
    {
        var product = await _dbContext.Products.FirstOrDefaultAsync(p => p.Id == id && !p.IsDeleted);
        if (product == null) return NotFound(new { detail = "Không tìm thấy sản phẩm." });

        var profile = PrepareUsageProfile(dto.UsageProfile, out var usageError);
        if (usageError != null) return BadRequest(new { detail = usageError });

        var text = (dto.DosageInstruction ?? string.Empty).Trim();
        var clearing = profile == null && text.Length == 0;
        if (!clearing && profile?.HasDose != true) return BadRequest(new { detail = UsageProfile.MissingDoseMessage });

        product.DosageInstruction = ProductText.Combine(ProductText.Split(product.DosageInstruction).Description, text);
        product.UsageProfile = profile;
        product.UpdatedAt = DateTime.UtcNow;
        AdminAudit.Add(_dbContext, User, clearing ? AdminActions.DoseDelete : AdminActions.DoseSave, "PRODUCT", product.Id,
            clearing ? $"Xóa liều chung của {product.Name}" : $"Ghi liều chung của {product.Name}: {UsageRuleResolver.DoseSummary(profile)}");
        await _dbContext.SaveChangesAsync();
        return Ok(new { dosage_instruction = product.DosageInstruction, usage_profile = product.UsageProfile });
    }

    /// <summary>Tên liều dùng trong nhật ký: thuốc, cây và bệnh (nếu là liều riêng).</summary>
    private static string RuleLabel(string product, string? plant, string? disease) =>
        $"{product}, {plant}" + (disease == null ? string.Empty : $", {disease}");

    /// <summary>
    /// PUT /api/v1/medicines/{id}/diseases: chuyên gia chọn thuốc này trị những bệnh nào (thay toàn bộ danh sách).
    /// </summary>
    [HttpPut("{id:int}/diseases")]
    [Authorize(Policy = AuthPolicies.ExpertOnly)]
    public async Task<IActionResult> SetDiseases(int id, [FromBody] SetProductDiseasesDto dto)
    {
        var product = await _dbContext.Products.FirstOrDefaultAsync(p => p.Id == id && !p.IsDeleted);
        if (product == null) return NotFound(new { detail = "Không tìm thấy sản phẩm." });

        var codes = (dto.TargetDiseases ?? new List<string>())
            .Where(c => !string.IsNullOrWhiteSpace(c))
            .Select(c => c.Trim().ToLower())
            .Distinct()
            .ToList();
        var wanted = await _dbContext.Diseases.Where(d => codes.Contains(d.ClassCode.ToLower())).ToListAsync();
        if (wanted.Count != codes.Count)
        {
            var found = wanted.Select(d => d.ClassCode.ToLower()).ToHashSet();
            var missing = string.Join(", ", codes.Where(c => !found.Contains(c)));
            return BadRequest(new { detail = $"Không tìm thấy bệnh hại: {missing}." });
        }

        var wantedIds = wanted.Select(d => d.Id).ToHashSet();
        var current = await _dbContext.DiseaseProducts.Where(dp => dp.ProductId == id).ToListAsync();
        var currentIds = current.Select(dp => dp.DiseaseId).ToHashSet();
        var added = wantedIds.Where(d => !currentIds.Contains(d)).ToList();
        // Thuốc có chất cấm vẫn gỡ bệnh được, nhưng không gắn thêm
        if (added.Count > 0 && (IsBannedIngredient(product.Name) || IsBannedIngredient(product.ActiveIngredient)))
        {
            return BadRequest(new { detail = $"Sản phẩm '{product.Name}' chứa hoạt chất cấm, không được gắn vào bệnh." });
        }

        _dbContext.DiseaseProducts.RemoveRange(current.Where(dp => !wantedIds.Contains(dp.DiseaseId)));
        _dbContext.DiseaseProducts.AddRange(added.Select(d => new DiseaseProduct { DiseaseId = d, ProductId = id }));
        product.UpdatedAt = DateTime.UtcNow;
        await _dbContext.SaveChangesAsync();
        return Ok(new { target_diseases = wanted.Select(d => d.ClassCode).ToList() });
    }

    /// <summary>
    /// GET /api/v1/medicines/{id:int}
    /// Lấy chi tiết một sản phẩm (TASK-21). includePending: trang quản trị xin thêm liều chưa duyệt, người khác gửi cũng không có tác dụng.
    /// </summary>
    [HttpGet("{id:int}")]
    [AllowAnonymous]
    public async Task<IActionResult> GetById(int id, [FromQuery] bool includePending = false)
    {
        var product = await _dbContext.Products
            .Include(p => p.DiseaseProducts)
                .ThenInclude(dp => dp.Disease)
                    .ThenInclude(d => d.Plant)
            .AsNoTracking()
            .FirstOrDefaultAsync(p => p.Id == id && !p.IsDeleted);

        if (product == null)
        {
            return NotFound(new { detail = "Không tìm thấy sản phẩm hoặc sản phẩm đã bị xóa." });
        }

        var isAdmin = User.IsExpertOrAdmin();
        includePending = includePending && isAdmin;
        var detailRules = await LoadUsageRulesAsync(new[] { product.Id }, includePending);

        if (!isAdmin)
        {
            // Hàng "Chỉ tham khảo" (NOT_SOLD) vẫn xem được: cửa hàng có hiện và mời bấm vào tra liều
            if (!product.IsAllowed || IsBannedIngredient(product.Name) || IsBannedIngredient(product.ActiveIngredient))
            {
                return NotFound(new { detail = "Sản phẩm không khả dụng hoặc đã dừng kinh doanh." });
            }
        }

        var targetDiseases = product.DiseaseProducts
            .Where(dp => dp.Disease != null)
            .Select(dp => dp.Disease!.ClassCode)
            .ToList();

        var diseases = product.DiseaseProducts
            .Where(dp => dp.Disease != null)
            .Select(dp => new
            {
                class_code = dp.Disease!.ClassCode,
                disease_name = dp.Disease.CommonNameVi,
                plant_name = dp.Disease.Plant?.Name ?? string.Empty
            })
            .ToList();

        return Ok(new
        {
            id = product.Id,
            name = product.Name,
            active_ingredient = product.ActiveIngredient,
            medicine_type = product.MedicineType,
            price = product.Price,
            unit = product.Unit ?? "Chai",
            dosage_instruction = includePending ? product.DosageInstruction : UsageRuleResolver.GeneralDosageText(product.DosageInstruction),
            phi_days = product.PhiDays,
            is_allowed = product.IsAllowed,
            rain_resistant = product.RainResistant,
            stock_quantity = product.StockQuantity,
            availability = product.Availability ?? "IN_STOCK",
            info_source_url = product.InfoSourceUrl,
            image_url = FormatImageUrl(product.ImageUrl ?? ""),
            usage_profile = BuildUsageView(product, detailRules, product.DiseaseProducts.Select(dp => dp.Disease)),
            target_diseases = targetDiseases,
            diseases = diseases
        });
    }

    /// <summary>
    /// GET /api/v1/medicines/{id:int}/evidence
    /// Lấy danh sách căn cứ tài liệu của sản phẩm (TASK-21)
    /// </summary>
    [HttpGet("{id:int}/evidence")]
    [AllowAnonymous]
    public async Task<IActionResult> GetEvidence(int id, [FromQuery] string? diseaseCode)
    {
        var productExists = await _dbContext.Products.AnyAsync(p => p.Id == id && !p.IsDeleted);
        if (!productExists)
        {
            return NotFound(new { detail = "Không tìm thấy sản phẩm." });
        }

        var isAdmin = User.IsExpertOrAdmin();

        var query = _dbContext.ProductSuggestions
            .Include(ps => ps.KnowledgeSource)
            .Where(ps => ps.ProductId == id
                      && (ps.Status == "LINKED" || ps.Status == "ADDED")
                      && !ps.IsDeleted
                      && ps.KnowledgeSource != null
                      && !ps.KnowledgeSource.IsDeleted);

        if (!isAdmin)
        {
            query = query.Where(ps => ps.KnowledgeSource!.IsManualApproved);
        }

        if (!string.IsNullOrWhiteSpace(diseaseCode))
        {
            var norm = diseaseCode.Trim().ToLower();
            query = query.Where(ps => ps.ModelClass.ToLower() == norm);
        }

        var rawList = await query.ToListAsync();

        // Gộp trùng: nếu cùng KnowledgeSourceId và cùng ModelClass có nhiều gợi ý cho cùng sản phẩm, chỉ trả 1 dòng (lấy suggestion_id nhỏ nhất)
        var deduplicated = rawList
            .GroupBy(ps => new { ps.KnowledgeSourceId, ps.ModelClass })
            .Select(g => g.OrderBy(ps => ps.Id).First())
            .ToList();

        // Nạp thông tin tên bệnh và cây trồng
        var classCodes = deduplicated.Select(ps => ps.ModelClass).Distinct().ToList();
        var diseases = await _dbContext.Diseases
            .Include(d => d.Plant)
            .Where(d => classCodes.Contains(d.ClassCode))
            .ToDictionaryAsync(d => d.ClassCode, StringComparer.OrdinalIgnoreCase);

        var results = deduplicated.Select(ps =>
        {
            diseases.TryGetValue(ps.ModelClass, out var d);
            var classMeta = KnowledgeClassCatalog.All38Classes.FirstOrDefault(c => c.ModelClass == ps.ModelClass);
            var diseaseName = d?.CommonNameVi ?? classMeta?.DiseaseName ?? ps.ModelClass;
            var plantName = d?.Plant?.Name ?? classMeta?.PlantName ?? "Cây trồng";

            return new
            {
                suggestion_id = ps.Id,
                knowledge_source_id = ps.KnowledgeSourceId,
                model_class = ps.ModelClass,
                disease_name = diseaseName,
                plant_name = plantName,
                mention_text = ps.MentionText,
                unit_type = ps.KnowledgeSource?.UnitType ?? "TREATMENT",
                evidence_text = ps.KnowledgeSource?.EvidenceText ?? string.Empty,
                is_verbatim = ps.KnowledgeSource?.IsVerbatim ?? false,
                source_url = ps.KnowledgeSource?.SourceUrl ?? string.Empty,
                source_title = ps.KnowledgeSource?.SourceTitle ?? string.Empty,
                organization = ps.KnowledgeSource?.Organization ?? string.Empty,
                published_date = ps.KnowledgeSource?.PublishedDate,
                is_approved = ps.KnowledgeSource?.IsManualApproved ?? false,
                status = ps.Status
            };
        })
        .OrderBy(r => r.model_class)
        .ThenByDescending(r => r.is_approved)
        .ThenByDescending(r => r.published_date)
        .ToList();

        return Ok(results);
    }

    private string CurrentActor() =>
        User.FindFirst(ClaimTypes.Email)?.Value ?? User.FindFirst("email")?.Value
        ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value ?? User.FindFirst("sub")?.Value ?? "admin";

    // ===================== Liều theo cây / bệnh (TASK-22, tách khỏi JSON ở TASK-29) =====================

    /// <summary>Nạp liều (chưa xóa, kèm cây) của nhiều vật tư bằng 1 truy vấn.</summary>
    private async Task<Dictionary<int, List<ProductUsageRule>>> LoadUsageRulesAsync(IEnumerable<int> productIds, bool includePending)
    {
        var ids = productIds.Distinct().ToList();
        if (ids.Count == 0) return new Dictionary<int, List<ProductUsageRule>>();
        var rules = await _dbContext.ProductUsageRules
            .AsNoTracking()
            .Include(r => r.Plant)
            .Where(r => ids.Contains(r.ProductId) && !r.IsDeleted && (includePending || r.IsVerified)) // nông dân chỉ thấy liều đã duyệt
            .ToListAsync();
        return rules.GroupBy(r => r.ProductId).ToDictionary(g => g.Key, g => g.ToList());
    }

    private static Lavitree.Application.DTOs.UsageProfileView? BuildUsageView(
        Product product,
        Dictionary<int, List<ProductUsageRule>> rulesByProduct,
        IEnumerable<Disease?> linkedDiseases)
    {
        var rules = rulesByProduct.TryGetValue(product.Id, out var list) ? list : new List<ProductUsageRule>();
        var linked = linkedDiseases
            .Where(d => d != null)
            .Select(d => new UsageRuleResolver.LinkedDisease(d!.Id, d.PlantId, d.ClassCode));
        return UsageRuleResolver.BuildView(product.UsageProfile, rules, linked);
    }

    private static ProductUsageRuleDto ToRuleDto(ProductUsageRule r) => new()
    {
        Id = r.Id,
        ProductId = r.ProductId,
        Scope = r.DiseaseId == null ? "plant" : "disease",
        PlantId = r.PlantId,
        PlantName = r.Plant?.Name,
        DiseaseId = r.DiseaseId,
        ClassCode = r.Disease?.ClassCode,
        DiseaseName = r.Disease?.CommonNameVi,
        DosageInstruction = r.DosageInstruction,
        Profile = r.Profile,
        ActionGroup = r.ActionGroup,
        SourceUrl = r.SourceUrl,
        IsVerified = r.IsVerified,
        VerifiedBy = r.VerifiedBy,
        VerifiedAt = r.VerifiedAt,
        UpdatedAt = r.UpdatedAt
    };

    /// <summary>Tên cây so khớp: bỏ tiền tố "Cây", không phân biệt hoa thường.</summary>
    private static string NormalizePlantName(string? name)
    {
        var t = (name ?? string.Empty).Trim();
        if (t.StartsWith("Cây ", StringComparison.OrdinalIgnoreCase)) t = t[4..].Trim();
        return t.ToLowerInvariant();
    }

    private static bool IsUniqueViolation(DbUpdateException ex) =>
        ex.InnerException is Npgsql.PostgresException pg && pg.SqlState == Npgsql.PostgresErrorCodes.UniqueViolation;

    /// <summary>
    /// GET /api/v1/medicines/{id:int}/usage-rules
    /// Danh sách liều theo cây / bệnh của vật tư. Chỉ đọc (TASK-29: không còn tự chép từ JSON sang bảng).
    /// </summary>
    [HttpGet("{id:int}/usage-rules")]
    [Authorize(Policy = AuthPolicies.ExpertOrAdmin)]
    public async Task<IActionResult> GetUsageRules(int id)
    {
        var exists = await _dbContext.Products.AnyAsync(p => p.Id == id && !p.IsDeleted);
        if (!exists)
        {
            return NotFound(new { detail = "Không tìm thấy sản phẩm." });
        }

        var rules = await _dbContext.ProductUsageRules
            .AsNoTracking()
            .Include(r => r.Plant)
            .Include(r => r.Disease)
            .Where(r => r.ProductId == id && !r.IsDeleted)
            .ToListAsync();

        var dtos = rules
            .OrderBy(r => r.Plant?.Name ?? string.Empty)
            .ThenBy(r => r.DiseaseId == null ? 0 : 1)
            .ThenBy(r => r.Disease?.CommonNameVi ?? string.Empty)
            .Select(ToRuleDto)
            .ToList();
        return Ok(dtos);
    }

    /// <summary>
    /// GET /api/v1/medicines/doses: tình trạng liều của mọi sản phẩm, để chuyên gia biết thuốc nào còn thiếu liều.
    /// </summary>
    [HttpGet("doses")]
    [Authorize(Policy = AuthPolicies.ExpertOnly)]
    public async Task<IActionResult> GetDoseCoverage(CancellationToken cancellationToken) =>
        Ok(await DoseCoverageQuery.LoadAsync(_dbContext, cancellationToken));

    /// <summary>
    /// POST /api/v1/medicines/{id:int}/usage-rules
    /// Có class_code: tạo liều riêng cho bệnh. Không có: tạo liều chung cho cây (plant_id hoặc plant_name).
    /// Trùng liều đã có → 409 (hãy PATCH dòng đó).
    /// </summary>
    [HttpPost("{id:int}/usage-rules")]
    [Authorize(Policy = AuthPolicies.ExpertOnly)]
    public async Task<IActionResult> CreateUsageRule(int id, [FromBody] CreateProductUsageRuleDto dto)
    {
        var product = await _dbContext.Products.FirstOrDefaultAsync(p => p.Id == id && !p.IsDeleted);
        if (product == null)
        {
            return NotFound(new { detail = "Không tìm thấy sản phẩm." });
        }

        Disease? disease = null;
        if (!string.IsNullOrWhiteSpace(dto.ClassCode))
        {
            var code = dto.ClassCode.Trim().ToLower();
            disease = await _dbContext.Diseases.Include(d => d.Plant)
                .FirstOrDefaultAsync(d => d.ClassCode.ToLower() == code && !d.IsDeleted);
            if (disease == null)
            {
                return BadRequest(new { detail = $"Không tìm thấy bệnh hại với mã '{dto.ClassCode}'." });
            }
        }

        // Cây: plant_id → plant_name → cây của bệnh. Có bệnh thì plant_name không khớp tên cây nào được bỏ qua
        // (nhãn cây ở web có thể khác tên trong PlantCategories), còn khớp một cây khác thì báo lỗi ở dưới.
        PlantCategory? plant = null;
        if (dto.PlantId.HasValue)
        {
            plant = await _dbContext.PlantCategories.FirstOrDefaultAsync(pc => pc.Id == dto.PlantId.Value && !pc.IsDeleted);
        }
        else if (!string.IsNullOrWhiteSpace(dto.PlantName))
        {
            var wanted = NormalizePlantName(dto.PlantName);
            var plants = await _dbContext.PlantCategories.Where(pc => !pc.IsDeleted).ToListAsync();
            plant = plants.FirstOrDefault(pc => NormalizePlantName(pc.Name) == wanted);
        }
        if (plant == null && disease != null)
        {
            plant = disease.Plant;
        }

        if (plant == null)
        {
            return BadRequest(new { detail = "Không xác định được cây trồng của liều (cần plant_id, plant_name hoặc class_code hợp lệ)." });
        }
        if (disease != null && disease.PlantId != plant.Id)
        {
            return BadRequest(new { detail = $"Bệnh '{disease.CommonNameVi}' không thuộc cây '{plant.Name}'." });
        }

        var text = string.IsNullOrWhiteSpace(dto.DosageInstruction) ? null : dto.DosageInstruction.Trim();
        var profile = dto.Profile ?? new UsageProfile();
        profile.Normalize();
        if (profile.IsEmpty && text == null)
        {
            return BadRequest(new { detail = "Liều trống: hãy nhập đoạn hướng dẫn hoặc ít nhất một thông số." });
        }
        var errors = profile.Validate();
        if (errors.Count > 0)
        {
            return BadRequest(new { detail = "Phiếu cách dùng không hợp lệ: " + string.Join(" ", errors) });
        }
        if (!profile.HasDose)
        {
            return BadRequest(new { detail = UsageProfile.MissingDoseMessage });
        }
        var sourceUrl = string.IsNullOrWhiteSpace(dto.SourceUrl) ? null : dto.SourceUrl.Trim();
        if (sourceUrl != null && !IsHttpUrl(sourceUrl))
        {
            return BadRequest(new { detail = "Link nguồn phải là địa chỉ http(s) hợp lệ." });
        }

        var diseaseId = disease?.Id;
        var plantId = plant.Id;
        var duplicate = await _dbContext.ProductUsageRules.AnyAsync(r =>
            r.ProductId == id && !r.IsDeleted &&
            (diseaseId != null ? r.DiseaseId == diseaseId : (r.DiseaseId == null && r.PlantId == plantId)));
        if (duplicate)
        {
            return Conflict(new
            {
                detail = disease != null
                    ? $"Đã có liều riêng cho bệnh '{disease.CommonNameVi}'. Hãy sửa liều hiện có."
                    : $"Đã có liều chung cho cây '{plant.Name}'. Hãy sửa liều hiện có."
            });
        }

        var now = DateTime.UtcNow;
        var newRule = new ProductUsageRule
        {
            ProductId = id,
            PlantId = plant.Id,
            DiseaseId = diseaseId,
            DosageInstruction = text,
            Profile = profile,
            ActionGroup = string.IsNullOrWhiteSpace(dto.ActionGroup) ? null : dto.ActionGroup.Trim(),
            SourceUrl = sourceUrl,
            IsVerified = true, // chuyên gia lưu là dùng, không còn bước duyệt riêng
            VerifiedBy = CurrentActor(),
            VerifiedAt = now,
            CreatedAt = now,
            UpdatedAt = now
        };
        _dbContext.ProductUsageRules.Add(newRule);
        AdminAudit.Add(_dbContext, User, AdminActions.DoseSave, "PRODUCT", product.Id,
            $"Ghi liều {RuleLabel(product.Name, plant.Name, disease?.CommonNameVi)}: {UsageRuleResolver.DoseSummary(profile)}");

        try
        {
            await _dbContext.SaveChangesAsync();
        }
        catch (DbUpdateException ex) when (IsUniqueViolation(ex))
        {
            return Conflict(new { detail = "Liều này vừa được tạo ở nơi khác. Vui lòng tải lại trang." });
        }

        newRule.Plant = plant;
        newRule.Disease = disease;
        return CreatedAtAction(nameof(GetUsageRules), new { id = product.Id }, ToRuleDto(newRule));
    }

    /// <summary>
    /// PATCH /api/v1/medicines/{id:int}/usage-rules/{ruleId:int}
    /// Sửa đúng một liều. Chuyên gia lưu là dùng ngay; liều cũ chưa duyệt cũng được bật khi chuyên gia lưu lại.
    /// </summary>
    [HttpPatch("{id:int}/usage-rules/{ruleId:int}")]
    [Authorize(Policy = AuthPolicies.ExpertOnly)]
    public async Task<IActionResult> UpdateUsageRule(int id, int ruleId, [FromBody] UpdateProductUsageRuleDto dto)
    {
        var rule = await _dbContext.ProductUsageRules
            .Include(r => r.Product)
            .Include(r => r.Plant)
            .Include(r => r.Disease)
            .FirstOrDefaultAsync(r => r.Id == ruleId && r.ProductId == id && !r.IsDeleted);
        if (rule == null)
        {
            return NotFound(new { detail = "Không tìm thấy liều cần sửa." });
        }

        var nextText = dto.DosageInstruction == null
            ? rule.DosageInstruction
            : (string.IsNullOrWhiteSpace(dto.DosageInstruction) ? null : dto.DosageInstruction.Trim());
        var nextProfile = rule.Profile ?? new UsageProfile();
        if (dto.Profile != null)
        {
            nextProfile = dto.Profile;
            nextProfile.Normalize();
            var errors = nextProfile.Validate();
            if (errors.Count > 0)
            {
                return BadRequest(new { detail = "Phiếu cách dùng không hợp lệ: " + string.Join(" ", errors) });
            }
        }
        if (nextText == null && nextProfile.IsEmpty)
        {
            return BadRequest(new { detail = "Liều trống. Hãy xóa liều nếu muốn quay về liều chung." });
        }
        if (!nextProfile.HasDose)
        {
            return BadRequest(new { detail = UsageProfile.MissingDoseMessage });
        }

        if (dto.SourceUrl != null)
        {
            var url = dto.SourceUrl.Trim();
            if (url.Length > 0 && !IsHttpUrl(url))
            {
                return BadRequest(new { detail = "Link nguồn phải là địa chỉ http(s) hợp lệ." });
            }
            rule.SourceUrl = url.Length > 0 ? url : null;
        }
        if (dto.ActionGroup != null)
        {
            var ag = dto.ActionGroup.Trim();
            rule.ActionGroup = ag.Length > 0 ? ag : null;
        }

        rule.DosageInstruction = nextText;
        rule.Profile = nextProfile;
        rule.IsVerified = true;
        rule.VerifiedBy = CurrentActor();
        rule.VerifiedAt = DateTime.UtcNow;
        rule.UpdatedAt = DateTime.UtcNow;
        AdminAudit.Add(_dbContext, User, AdminActions.DoseSave, "PRODUCT", id,
            $"Sửa liều {RuleLabel(rule.Product.Name, rule.Plant.Name, rule.Disease?.CommonNameVi)}: {UsageRuleResolver.DoseSummary(nextProfile)}");

        await _dbContext.SaveChangesAsync();
        return Ok(ToRuleDto(rule));
    }

    /// <summary>
    /// DELETE /api/v1/medicines/{id:int}/usage-rules/{ruleId:int}
    /// Xóa mềm đúng một liều. Xóa liều riêng → bệnh quay về liều chung của cây; xóa liều chung → các bệnh dùng phiếu bao bì.
    /// </summary>
    [HttpDelete("{id:int}/usage-rules/{ruleId:int}")]
    [Authorize(Policy = AuthPolicies.ExpertOnly)]
    public async Task<IActionResult> DeleteUsageRule(int id, int ruleId)
    {
        var rule = await _dbContext.ProductUsageRules
            .Include(r => r.Product)
            .Include(r => r.Plant)
            .Include(r => r.Disease)
            .FirstOrDefaultAsync(r => r.Id == ruleId && r.ProductId == id && !r.IsDeleted);
        if (rule == null)
        {
            return NotFound(new { detail = "Không tìm thấy liều cần xóa." });
        }

        rule.IsDeleted = true;
        rule.UpdatedAt = DateTime.UtcNow;
        AdminAudit.Add(_dbContext, User, AdminActions.DoseDelete, "PRODUCT", id,
            $"Xóa liều {RuleLabel(rule.Product.Name, rule.Plant.Name, rule.Disease?.CommonNameVi)}");
        await _dbContext.SaveChangesAsync();
        return NoContent();
    }
}
