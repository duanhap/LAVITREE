using System;
using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi;
using System.Threading.RateLimiting;
using Lavitree.Application.Interfaces;
using Lavitree.Application.Interfaces.Repositories;
using Lavitree.Application.Services;
using Lavitree.Infrastructure.Persistence;
using Lavitree.Infrastructure.Persistence.Repositories;
using Lavitree.Infrastructure.Services;
using Lavitree.Api.Security;

// 0. Load .env file (Traverse up to find .env in project or root directory)
// NoClobber: biến môi trường đã đặt sẵn (docker compose, test local) được ưu tiên hơn file .env.
// Không có NoClobber thì file .env (chuỗi Supabase) đè chuỗi DB local và Core tự chạy migration lên production.
DotNetEnv.Env.NoClobber().TraversePath().Load();

var builder = WebApplication.CreateBuilder(args);

// BUG-36: log của HttpClient ở mức Information ghi nguyên URL request, mà URL OpenWeather chứa khóa (?appid=...).
// Cố định trong code (không chỉ trong appsettings) để đổi Logging__LogLevel__Default cũng không làm lộ khóa.
builder.Logging.AddFilter("System.Net.Http.HttpClient", LogLevel.Warning);

// 1. Database Configuration (PostgreSQL / Supabase)
var envConn = Environment.GetEnvironmentVariable("SUPABASE_CONNECTION_STRING");
var dbPassword = Environment.GetEnvironmentVariable("DB_PASSWORD");

// Determine base connection string
// BUG-43: chỉ máy dev mới được dùng chuỗi kết nối mặc định; production thiếu cấu hình thì dừng khởi động
var connectionString = !string.IsNullOrWhiteSpace(envConn) && !envConn.Contains("YOUR_PASSWORD_HERE") && !envConn.Contains("[YOUR-DATABASE-PASSWORD]")
    ? envConn
    : builder.Configuration.GetConnectionString("DefaultConnection");
if (string.IsNullOrWhiteSpace(connectionString))
{
    connectionString = builder.Environment.IsDevelopment()
        ? "Host=localhost;Port=5432;Database=LavitreeDb;Username=postgres;Password=postgres;"
        : throw new InvalidOperationException("Chưa cấu hình chuỗi kết nối CSDL (SUPABASE_CONNECTION_STRING hoặc ConnectionStrings__DefaultConnection).");
}

// Replace password placeholder if DB_PASSWORD is provided
if (!string.IsNullOrWhiteSpace(dbPassword))
{
    connectionString = connectionString
        .Replace("[YOUR-DATABASE-PASSWORD]", dbPassword)
        .Replace("YOUR_PASSWORD_HERE", dbPassword);
}

if (!builder.Environment.IsDevelopment()
    && (connectionString.Contains("[YOUR-DATABASE-PASSWORD]") || connectionString.Contains("YOUR_PASSWORD_HERE")))
{
    throw new InvalidOperationException("Chuỗi kết nối CSDL còn mật khẩu mẫu. Đặt SUPABASE_CONNECTION_STRING hoặc DB_PASSWORD.");
}

builder.Services.AddDbContext<LavitreeDbContext>(options =>
    options.UseNpgsql(connectionString));

// 2. Register AI Vision Service HttpClient
var isContainer = Environment.GetEnvironmentVariable("DOTNET_RUNNING_IN_CONTAINER") == "true";
// BUG-78: appsettings.json không còn ghi sẵn localhost nữa, nên khi chạy `dotnet run` biến AI_SERVICE_URL
// (trong .env) có hiệu lực. Docker dùng AiService__BaseUrl. Biến để trống coi như chưa đặt.
var aiServiceBaseUrl = FirstConfigured(
    builder.Configuration["AiService:BaseUrl"],
    Environment.GetEnvironmentVariable("AI_SERVICE_URL"),
    "http://localhost:8000");

// Tự động chuyển localhost sang hostname nội bộ docker khi chạy trong container
if (isContainer && (aiServiceBaseUrl.Contains("localhost") || aiServiceBaseUrl.Contains("127.0.0.1")))
{
    aiServiceBaseUrl = "http://ai-service:8000";
}

builder.Services.AddHttpClient<IAiVisionService, AiVisionService>(client =>
{
    client.BaseAddress = new Uri(aiServiceBaseUrl);
    client.Timeout = TimeSpan.FromSeconds(30);
});

// 2.5. Register Agent Service HttpClient (SSOT: api-contracts.md Mục 4.3 & 4.4)
var agentServiceBaseUrl = FirstConfigured(
    builder.Configuration["AgentService:BaseUrl"],
    Environment.GetEnvironmentVariable("AGENT_SERVICE_URL"),
    "http://localhost:8001");

if (isContainer && (agentServiceBaseUrl.Contains("localhost") || agentServiceBaseUrl.Contains("127.0.0.1")))
{
    agentServiceBaseUrl = "http://agent-service:8001";
}

builder.Services.AddHttpClient("AgentServiceClient", client =>
{
    client.BaseAddress = new Uri(agentServiceBaseUrl);
    client.Timeout = TimeSpan.FromSeconds(40);
});
// Cùng cấu hình với AgentServiceClient: các lệnh nội bộ của kho tri thức (cắt bài, gán nhãn, reindex)
builder.Services.AddHttpClient<IKnowledgeAgentClient, KnowledgeAgentClient>(client =>
{
    client.BaseAddress = new Uri(agentServiceBaseUrl);
    client.Timeout = TimeSpan.FromSeconds(40);
});

// Ý kiến thứ hai về cây trong ảnh; hạn chờ thật nằm trong PlantCheckService
builder.Services.AddHttpClient<IPlantCheckService, PlantCheckService>(client => client.BaseAddress = new Uri(agentServiceBaseUrl));

// 3. Register MinIO Object Storage Service
builder.Services.AddSingleton<IMinioStorageService, MinioStorageService>();

// 3.5. Register Memory Cache & Weather Service (SSOT: api-contracts.md Mục 3.9)
// BUG-35: bộ nhớ đệm có trần số mục (mỗi mục Size = 1). Không có trần thì gọi /weather với hàng nghìn
// địa danh / số giờ khác nhau sẽ làm RAM tăng mãi. Đầy thì mục mới không được lưu và mục cũ bị dọn bớt,
// Core vẫn trả kết quả bình thường (chỉ không dùng được bản lưu đệm).
// Mọi lệnh Set vào IMemoryCache PHẢI đặt Size, nếu không .NET báo lỗi khi chạy.
builder.Services.AddMemoryCache(options => options.SizeLimit = 10_000);

// BUG-47: lỗi không lường trước trả JSON ProblemDetails chuẩn (kèm traceId để tra log), không lộ chi tiết
builder.Services.AddProblemDetails(options =>
{
    // traceId để đối chiếu với log khi người dùng báo lỗi
    options.CustomizeProblemDetails = ctx =>
        ctx.ProblemDetails.Extensions["traceId"] = System.Diagnostics.Activity.Current?.Id ?? ctx.HttpContext.TraceIdentifier;
});
builder.Services.AddHttpClient<IWeatherService, WeatherService>(client =>
{
    client.Timeout = TimeSpan.FromSeconds(10);
});

// 4. Register Auth & Domain Services
builder.Services.AddSingleton<IPasswordHasher, BcryptPasswordHasher>();
builder.Services.AddSingleton<IJwtTokenService, JwtTokenService>();
builder.Services.AddScoped<IUnitOfWork, UnitOfWork>();
builder.Services.AddScoped<IDiagnosisRepository, DiagnosisRepository>();
builder.Services.AddScoped<IDiseaseRepository, DiseaseRepository>();
builder.Services.AddScoped<IKnowledgeSourceRepository, KnowledgeSourceRepository>();
builder.Services.AddScoped<IProductSuggestionRepository, ProductSuggestionRepository>();
builder.Services.AddSingleton<IIngestionSessionStore, IngestionSessionStore>();
builder.Services.AddSingleton<IKnowledgeIngestionSettings, KnowledgeIngestionSettings>();
builder.Services.AddScoped<IKnowledgeIngestionService, KnowledgeIngestionService>(); // nhập bài báo vào kho tri thức
builder.Services.AddScoped<ICarePlanRepository, CarePlanRepository>();
builder.Services.AddScoped<ICarePlanRevisionRepository, CarePlanRevisionRepository>();
builder.Services.AddScoped<ICarePlanProposalRepository, CarePlanProposalRepository>();
builder.Services.AddScoped<ICareScheduleRepository, CareScheduleRepository>();
builder.Services.AddScoped<IProductRepository, ProductRepository>();
builder.Services.AddScoped<IPlantRepository, PlantRepository>();
builder.Services.AddScoped<IOrderRepository, OrderRepository>();
builder.Services.AddScoped<IDiagnosisService, DiagnosisService>();
builder.Services.AddScoped<IOrderService, OrderService>();
builder.Services.AddScoped<CarePlanValidator>();
builder.Services.AddScoped<ICarePlanService, CarePlanService>();
builder.Services.AddScoped<IUserRepository, UserRepository>();
builder.Services.AddScoped<IChatSessionRepository, ChatSessionRepository>();
builder.Services.AddScoped<IFarmerProfileRepository, FarmerProfileRepository>();
builder.Services.AddScoped<IChatHistoryService, ChatHistoryService>(); // TASK-14: lịch sử chat Lavi, hồ sơ nông hộ
builder.Services.AddScoped<ExpertContextBuilder>(); // TASK-71: hồ sơ gửi kèm phiếu hỏi chuyên gia
builder.Services.AddScoped<ExpertThreadService>(); // TASK-71: trao đổi hai chiều với chuyên gia
builder.Services.AddScoped<IExpertThreadService>(sp => sp.GetRequiredService<ExpertThreadService>());
builder.Services.AddScoped<AdminStatsService>(); // TASK-42: thống kê trang Tổng quan Admin
builder.Services.AddScoped<VisionStatsService>(); // TASK-44: giám sát nhận diện ảnh
builder.Services.AddSingleton<IVisionInferenceLogWriter, VisionInferenceLogWriter>(); // TASK-44: log suy luận
builder.Services.AddHostedService<Lavitree.Api.Services.VisionLogRetentionService>(); // TASK-44: dọn log > 90 ngày

// Danh mục chất cấm (TASK-19): nạp lại định kỳ để quyết định có ngày hiệu lực tự áp dụng
builder.Services.AddHostedService<Lavitree.Api.Services.BannedSubstanceRefreshService>();
// TASK-69: 6 giờ sáng (giờ Việt Nam) kiểm tra lại mưa cho bước phun 3 ngày tới, tạo thẻ đề xuất dời
builder.Services.AddHostedService<Lavitree.Api.Services.RainRecheckService>();

// 5. Authentication & JWT Bearer Configuration (Fail-Closed: Tối thiểu 32 ký tự, không hardcode secret)
var jwtSecretKey = Environment.GetEnvironmentVariable("JWT_SECRET_KEY")
    ?? builder.Configuration["Jwt:SecretKey"]
    ?? throw new InvalidOperationException("JWT_SECRET_KEY chưa được cấu hình trong biến môi trường hoặc file .env!");

if (jwtSecretKey.StartsWith("YOUR_", StringComparison.OrdinalIgnoreCase) || jwtSecretKey.Contains("YOUR_JWT_SECRET"))
{
    throw new InvalidOperationException("JWT_SECRET_KEY không được sử dụng khóa mẫu từ .env.example! Vui lòng cấu hình khóa ngẫu nhiên bảo mật.");
}

if (jwtSecretKey.Length < 32)
{
    throw new InvalidOperationException("JWT_SECRET_KEY phải có độ dài tối thiểu 32 ký tự để đảm bảo an toàn HMAC-SHA256!");
}

var jwtIssuer = Environment.GetEnvironmentVariable("JWT_ISSUER") ?? "LavitreeCoreApi";
var jwtAudience = Environment.GetEnvironmentVariable("JWT_AUDIENCE") ?? "LavitreeClients";

builder.Services.AddAuthentication(options =>
{
    options.DefaultAuthenticateScheme = JwtBearerDefaults.AuthenticationScheme;
    options.DefaultChallengeScheme = JwtBearerDefaults.AuthenticationScheme;
})
.AddJwtBearer(options =>
{
    options.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuerSigningKey = true,
        IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtSecretKey)),
        ValidateIssuer = true,
        ValidIssuer = jwtIssuer,
        ValidateAudience = true,
        ValidAudience = jwtAudience,
        ValidateLifetime = true,
        ClockSkew = TimeSpan.Zero,
        // BUG-38: chỉ nhận vé ký bằng HMAC-SHA256, không để token tự chọn thuật toán
        ValidAlgorithms = new[] { SecurityAlgorithms.HmacSha256, SecurityAlgorithms.HmacSha256Signature }
    };
    options.Events = new JwtBearerEvents
    {
        // BUG-38: vé còn hạn nhưng tài khoản đã bị xóa hoặc đổi quyền thì không dùng được nữa
        OnTokenValidated = TokenRevocationCheck.ValidateAsync,
        // Trả lỗi dạng JSON { detail } giống các API khác, để web hiện đúng thông báo
        OnChallenge = async context =>
        {
            context.HandleResponse();
            context.Response.StatusCode = StatusCodes.Status401Unauthorized;
            await context.Response.WriteAsJsonAsync(new { detail = "Yêu cầu đăng nhập (token thiếu, hết hạn hoặc không còn hiệu lực)." });
        },
        OnForbidden = async context =>
        {
            context.Response.StatusCode = StatusCodes.Status403Forbidden;
            await context.Response.WriteAsJsonAsync(new { detail = "Yêu cầu quyền Quản trị viên (ADMIN) để thực hiện thao tác này." });
        }
    };
});

// BUG-18: một quy tắc chung cho mọi API quản trị, thay cho khóa dùng chung X-Admin-Key
builder.Services.AddAuthorization(options =>
{
    options.AddPolicy(AuthPolicies.AdminOnly, policy => policy.RequireAuthenticatedUser().RequireRole("ADMIN"));
});

// 6. Rate Limiting Configuration (diagnose_policy partitioned per client IP)
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.KnownNetworks.Clear();
    options.KnownProxies.Clear();
    // Trust loopback and Docker internal networks (127.0.0.1/8, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16)
    options.KnownNetworks.Add(new Microsoft.AspNetCore.HttpOverrides.IPNetwork(System.Net.IPAddress.Parse("127.0.0.1"), 8));
    options.KnownNetworks.Add(new Microsoft.AspNetCore.HttpOverrides.IPNetwork(System.Net.IPAddress.Parse("10.0.0.0"), 8));
    options.KnownNetworks.Add(new Microsoft.AspNetCore.HttpOverrides.IPNetwork(System.Net.IPAddress.Parse("172.16.0.0"), 12));
    options.KnownNetworks.Add(new Microsoft.AspNetCore.HttpOverrides.IPNetwork(System.Net.IPAddress.Parse("192.168.0.0"), 16));
});

builder.Services.AddRateLimiter(options =>
{
    var rateLimit = int.TryParse(Environment.GetEnvironmentVariable("RATE_LIMIT_PER_MINUTE"), out var limit) ? limit : 60;
    var guestDiagnoseLimit = int.TryParse(Environment.GetEnvironmentVariable("GUEST_DIAGNOSE_RATE_LIMIT_PER_MINUTE"), out var gLimit) ? gLimit : 10;
    options.AddPolicy("diagnose_policy", httpContext =>
    {
        // Người dùng đã đăng nhập tính theo tài khoản; Guest tính theo IP với hạn mức thấp hơn.
        var userId = httpContext.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
        var isUser = httpContext.User.Identity?.IsAuthenticated == true && !string.IsNullOrEmpty(userId);
        var partitionKey = isUser
            ? $"user:{userId}"
            : $"guest:{httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown_client"}";
        return RateLimitPartition.GetFixedWindowLimiter(partitionKey, _ => new FixedWindowRateLimiterOptions
        {
            Window = TimeSpan.FromMinutes(1),
            PermitLimit = isUser ? rateLimit : guestDiagnoseLimit,
            QueueLimit = 0
        });
    });

    // Rate limit siết chặt cho Auth (Login / Register: 10 requests / phút / IP)
    var authRateLimit = int.TryParse(Environment.GetEnvironmentVariable("AUTH_RATE_LIMIT_PER_MINUTE"), out var aLimit) ? aLimit : 10;
    options.AddPolicy("auth_policy", httpContext =>
    {
        var clientIp = httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown_client";
        return RateLimitPartition.GetFixedWindowLimiter(clientIp, _ => new FixedWindowRateLimiterOptions
        {
            Window = TimeSpan.FromMinutes(1),
            PermitLimit = authRateLimit,
            QueueLimit = 0
        });
    });

    // Rate limit cho Public API (Weather & Medicines Search: 60 requests / phút / IP chống spam DDoS)
    var publicRateLimit = int.TryParse(Environment.GetEnvironmentVariable("PUBLIC_API_RATE_LIMIT_PER_MINUTE"), out var pLimit) ? pLimit : 60;
    options.AddPolicy("public_api_policy", httpContext =>
    {
        // Agent gọi từ một IP thay cho mọi người dùng: không tính chung vào giới hạn theo IP
        var internalSecret = Environment.GetEnvironmentVariable("INTERNAL_API_SECRET");
        if (!string.IsNullOrWhiteSpace(internalSecret)
            && httpContext.Request.Headers.TryGetValue("X-Internal-Key", out var internalKey)
            && System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(
                Encoding.UTF8.GetBytes(internalKey.ToString()),
                Encoding.UTF8.GetBytes(internalSecret)))
        {
            return RateLimitPartition.GetNoLimiter("internal_agent");
        }

        var clientIp = httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown_client";
        return RateLimitPartition.GetFixedWindowLimiter(clientIp, _ => new FixedWindowRateLimiterOptions
        {
            Window = TimeSpan.FromMinutes(1),
            PermitLimit = publicRateLimit,
            QueueLimit = 0
        });
    });

    // Rate limit cho gửi phiếu duyệt phác đồ HITL (NIT-306: 10 phiếu / 10 phút / user)
    var planApprovalRateLimit = int.TryParse(Environment.GetEnvironmentVariable("PLAN_APPROVAL_RATE_LIMIT_PER_10M"), out var paLimit) ? paLimit : 10;
    options.AddPolicy("plan_approval_policy", httpContext =>
    {
        var userId = httpContext.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value
            ?? httpContext.User.FindFirst("sub")?.Value;
        var partitionKey = !string.IsNullOrEmpty(userId)
            ? $"plan-user:{userId}"
            : $"plan-ip:{httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown_client"}";
        return RateLimitPartition.GetFixedWindowLimiter(partitionKey, _ => new FixedWindowRateLimiterOptions
        {
            Window = TimeSpan.FromMinutes(10),
            PermitLimit = planApprovalRateLimit,
            QueueLimit = 0
        });
    });

    // TASK-71: tin nhắn trong cuộc trao đổi với chuyên gia (30 tin / 5 phút / user)
    var expertMessageRateLimit = int.TryParse(Environment.GetEnvironmentVariable("EXPERT_MESSAGE_RATE_LIMIT_PER_5M"), out var emLimit) ? emLimit : 30;
    options.AddPolicy("expert_message_policy", httpContext =>
    {
        var userId = httpContext.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value
            ?? httpContext.User.FindFirst("sub")?.Value;
        var partitionKey = !string.IsNullOrEmpty(userId)
            ? $"expert-msg-user:{userId}"
            : $"expert-msg-ip:{httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown_client"}";
        return RateLimitPartition.GetFixedWindowLimiter(partitionKey, _ => new FixedWindowRateLimiterOptions
        {
            Window = TimeSpan.FromMinutes(5),
            PermitLimit = expertMessageRateLimit,
            QueueLimit = 0
        });
    });

    // Rate limit cho ghi Kế hoạch chăm vườn (TASK-38: 60 requests / 10 phút / user)
    var carePlanRateLimit = int.TryParse(Environment.GetEnvironmentVariable("CARE_PLAN_RATE_LIMIT_PER_10M"), out var cpLimit) ? cpLimit : 60;
    options.AddPolicy("care_plan_policy", httpContext =>
    {
        var userId = httpContext.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value
            ?? httpContext.User.FindFirst("sub")?.Value;
        var partitionKey = !string.IsNullOrEmpty(userId)
            ? $"careplan-user:{userId}"
            : $"careplan-ip:{httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown_client"}";
        return RateLimitPartition.GetFixedWindowLimiter(partitionKey, _ => new FixedWindowRateLimiterOptions
        {
            Window = TimeSpan.FromMinutes(10),
            PermitLimit = carePlanRateLimit,
            QueueLimit = 0
        });
    });

    // TASK-49: xem trước lịch gợi ý (tính toán + gọi thời tiết): 20 lần / 10 phút / user
    var schedulePreviewRateLimit = int.TryParse(Environment.GetEnvironmentVariable("CARE_SCHEDULE_PREVIEW_RATE_LIMIT_PER_10M"), out var spLimit) ? spLimit : 20;
    options.AddPolicy("care_schedule_preview_policy", httpContext =>
    {
        var userId = httpContext.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value
            ?? httpContext.User.FindFirst("sub")?.Value;
        var partitionKey = !string.IsNullOrEmpty(userId)
            ? $"schedule-user:{userId}"
            : $"schedule-ip:{httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown_client"}";
        return RateLimitPartition.GetFixedWindowLimiter(partitionKey, _ => new FixedWindowRateLimiterOptions
        {
            Window = TimeSpan.FromMinutes(10),
            PermitLimit = schedulePreviewRateLimit,
            QueueLimit = 0
        });
    });

    // TASK-70: đọc lịch chung / danh sách dời vì mưa (chỉ đọc, thời tiết có cache 1 giờ). Trang Tài khoản và khung chat
    // gọi lại sau mỗi lần đổi kế hoạch, nên tách khỏi hạn mức xem trước lịch (20 lần / 10 phút) để không chặn nhau.
    var careCalendarReadLimit = int.TryParse(Environment.GetEnvironmentVariable("CARE_CALENDAR_READ_RATE_LIMIT_PER_10M"), out var ccLimit) ? ccLimit : 200;
    options.AddPolicy("care_calendar_read_policy", httpContext =>
    {
        var userId = httpContext.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value
            ?? httpContext.User.FindFirst("sub")?.Value;
        var partitionKey = !string.IsNullOrEmpty(userId)
            ? $"calendar-user:{userId}"
            : $"calendar-ip:{httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown_client"}";
        return RateLimitPartition.GetFixedWindowLimiter(partitionKey, _ => new FixedWindowRateLimiterOptions
        {
            Window = TimeSpan.FromMinutes(10),
            PermitLimit = careCalendarReadLimit,
            QueueLimit = 0
        });
    });

    options.RejectionStatusCode = Microsoft.AspNetCore.Http.StatusCodes.Status429TooManyRequests;
});

// 7. CORS Configuration (Restricted to frontend domains)
builder.Services.AddCors(options =>
{
    var corsOriginsEnv = Environment.GetEnvironmentVariable("CORS_ALLOWED_ORIGINS");
    var origins = !string.IsNullOrWhiteSpace(corsOriginsEnv)
        ? corsOriginsEnv.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
        : new[] { "http://localhost:3000", "http://localhost:5173" };

    options.AddPolicy("AllowFrontend", policy =>
    {
        policy.WithOrigins(origins)
              .AllowAnyMethod()
              .AllowAnyHeader()
              .AllowCredentials();
    });
});

builder.Services.AddControllers();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new() { Title = "Lavitree Core Web API", Version = "v1" });
    c.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme
    {
        Description = "Nhập token JWT dạng: Bearer {token}",
        Name = "Authorization",
        In = ParameterLocation.Header,
        Type = SecuritySchemeType.ApiKey,
        Scheme = "Bearer"
    });
    c.AddSecurityRequirement(_ => new OpenApiSecurityRequirement
    {
        {
            new OpenApiSecuritySchemeReference("Bearer"),
            new List<string>()
        }
    });
});

var app = builder.Build();

// BUG-43: tạo MinIO client ngay lúc khởi động để thiếu khóa thì báo lỗi luôn, không đợi tới request khám bệnh đầu tiên
app.Services.GetRequiredService<IMinioStorageService>();

// 8. HTTP Request Pipeline
if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler();
}
app.UseForwardedHeaders();

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI(c =>
    {
        c.SwaggerEndpoint("/swagger/v1/swagger.json", "Lavitree Core Web API v1");
    });
}

app.UseCors("AllowFrontend");
app.UseAuthentication();
app.UseRateLimiter(); // Đặt sau Authentication để diagnose_policy đọc được tài khoản
app.UseAuthorization();
app.MapControllers();

// BUG-48: kiểm tra sống cho deploy / giám sát. Chỉ trả trạng thái, không lộ cấu hình hay lỗi chi tiết.
app.MapGet("/health", async (LavitreeDbContext db, CancellationToken ct) =>
{
    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
    timeout.CancelAfter(TimeSpan.FromSeconds(5));
    bool dbOk;
    try { dbOk = await db.Database.CanConnectAsync(timeout.Token); }
    catch { dbOk = false; }
    var body = new { status = dbOk ? "ok" : "degraded", database = dbOk ? "ok" : "unreachable" };
    return dbOk ? Results.Ok(body) : Results.Json(body, statusCode: StatusCodes.Status503ServiceUnavailable);
}).AllowAnonymous();

// 5. Automatic Database Migration & Seeding (Idempotent - BUG-08)
using (var scope = app.Services.CreateScope())
{
    var dbContext = scope.ServiceProvider.GetRequiredService<LavitreeDbContext>();
    try
    {
        Console.WriteLine("[App] Đang kiểm tra và tự động áp dụng Migration Entity Framework...");
        await dbContext.Database.MigrateAsync();
        Console.WriteLine("[App] Áp dụng Migration thành công.");
    }
    catch (Exception ex)
    {
        Console.WriteLine($"[App] Lỗi khi chạy migration CSDL: {ex.Message}");
        throw;
    }

    await LavitreeDbContextSeeder.SeedAsync(dbContext);

    try
    {
        await BannedSubstanceLoader.ReloadAsync(dbContext);
        Console.WriteLine($"[App] Đã nạp danh mục chất cấm: {BannedSubstanceRegistry.Terms.Count} cụm so khớp.");
    }
    catch (Exception ex)
    {
        Console.WriteLine($"[App] Không nạp được danh mục chất cấm, dùng danh sách dự phòng: {ex.Message}");
    }
}

if (args.Contains("--seed-only"))
{
    Console.WriteLine("[App] Seeding completed in --seed-only mode. Exiting.");
    return;
}

app.Run();

// Giá trị cấu hình đầu tiên khác rỗng (biến môi trường để trống trong docker-compose coi như chưa đặt)
static string FirstConfigured(params string?[] values) =>
    values.First(v => !string.IsNullOrWhiteSpace(v))!.Trim();
