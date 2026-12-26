using System;
using System.Linq;
using System.Security.Claims;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Api.Security;
using Lavitree.Api.Services;
using Lavitree.Application.DTOs;
using Lavitree.Application.Services;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Lavitree.Api.Controllers;

[ApiController]
[Route("api/v1/admin/users")]
[Authorize(Policy = AuthPolicies.AdminOnly)]
public class AdminUsersController : ControllerBase
{
    private readonly LavitreeDbContext _dbContext;
    private readonly IMemoryCache _cache;

    public AdminUsersController(LavitreeDbContext dbContext, IMemoryCache cache)
    {
        _dbContext = dbContext;
        _cache = cache;
    }

    private Guid? CurrentUserId
    {
        get
        {
            var raw = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub");
            return Guid.TryParse(raw, out var id) ? id : null;
        }
    }

    [HttpGet]
    public async Task<IActionResult> GetUsers(
        [FromQuery] string? search = null,
        [FromQuery] string? role = null,
        [FromQuery] string? status = null,
        CancellationToken cancellationToken = default)
    {
        var query = _dbContext.Users.AsNoTracking().AsQueryable();

        if (!string.IsNullOrWhiteSpace(role) && role != "ALL")
        {
            var r = role.Trim().ToUpperInvariant();
            query = query.Where(u => u.Role == r);
        }

        if (!string.IsNullOrWhiteSpace(status) && status != "ALL")
        {
            if (status.Equals("ACTIVE", StringComparison.OrdinalIgnoreCase))
                query = query.Where(u => !u.IsDeleted);
            else if (status.Equals("LOCKED", StringComparison.OrdinalIgnoreCase))
                query = query.Where(u => u.IsDeleted);
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            var q = search.Trim().ToLower();
            query = query.Where(u =>
                u.FullName.ToLower().Contains(q) ||
                u.Email.ToLower().Contains(q) ||
                (u.Phone != null && u.Phone.ToLower().Contains(q)));
        }

        var users = await query
            .OrderByDescending(u => u.CreatedAt)
            .Select(u => new
            {
                id = u.Id,
                full_name = u.FullName,
                email = u.Email,
                phone = u.Phone,
                role = u.Role,
                is_active = !u.IsDeleted,
                created_at = u.CreatedAt,
                diagnosis_count = u.DiagnosisRecords.Count(d => !d.IsDeleted),
                order_count = u.Orders.Count(o => !o.IsDeleted),
            })
            .ToListAsync(cancellationToken);

        return Ok(users);
    }

    [HttpGet("{id:guid}/activity")]
    public async Task<IActionResult> GetUserActivity(Guid id, CancellationToken cancellationToken = default)
    {
        var user = await _dbContext.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == id, cancellationToken);

        if (user == null)
        {
            return NotFound(new { detail = "Không tìm thấy tài khoản." });
        }

        var diagnoses = await _dbContext.DiagnosisRecords
            .AsNoTracking()
            .Include(d => d.Disease)
            .Where(d => d.UserId == id && !d.IsDeleted)
            .OrderByDescending(d => d.CreatedAt)
            .Take(10)
            .Select(d => new
            {
                id = d.Id,
                predicted_class = d.Disease != null ? d.Disease.CommonNameVi : string.Empty,
                confidence = d.Confidence,
                requires_expert = d.RequiresExpert,
                created_at = d.CreatedAt
            })
            .ToListAsync(cancellationToken);

        var orders = await _dbContext.Orders
            .AsNoTracking()
            .Where(o => o.UserId == id && !o.IsDeleted)
            .OrderByDescending(o => o.CreatedAt)
            .Take(10)
            .Select(o => new
            {
                id = o.Id,
                total_amount = o.TotalAmount,
                status = o.Status,
                created_at = o.CreatedAt
            })
            .ToListAsync(cancellationToken);

        return Ok(new
        {
            user = new
            {
                id = user.Id,
                full_name = user.FullName,
                email = user.Email,
                phone = user.Phone,
                role = user.Role,
                is_active = !user.IsDeleted,
                created_at = user.CreatedAt
            },
            diagnoses,
            orders
        });
    }

    /// <summary>
    /// POST /api/v1/admin/users/experts
    /// Quản trị viên tạo sẵn tài khoản chuyên gia rồi trao cho người đó; trang đăng ký chỉ tạo tài khoản nông dân.
    /// </summary>
    [HttpPost("experts")]
    public async Task<IActionResult> CreateExpert([FromBody] RegisterRequestDto dto, CancellationToken cancellationToken = default)
    {
        var email = dto.Email.Trim().ToLowerInvariant();
        var fullName = dto.FullName.Trim();
        if (fullName.Length == 0)
        {
            return BadRequest(new { detail = "Họ và tên không được để trống." });
        }
        // Kể cả tài khoản đã khóa: cột email là duy nhất
        if (await _dbContext.Users.AnyAsync(u => u.Email == email, cancellationToken))
        {
            return Conflict(new { detail = "Email này đã có tài khoản. Muốn người đó làm chuyên gia thì dùng nút Đổi vai trò." });
        }

        var user = new User
        {
            Id = Guid.NewGuid(),
            Email = email,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(dto.Password),
            FullName = fullName,
            Phone = string.IsNullOrWhiteSpace(dto.Phone) ? null : dto.Phone.Trim(),
            Role = UserRoles.Expert,
            CreatedAt = DateTime.UtcNow
        };
        _dbContext.Users.Add(user);
        AdminAudit.Add(_dbContext, User, AdminActions.UserCreate, "USER", user.Id, $"Tạo tài khoản chuyên gia {email}");
        try
        {
            await _dbContext.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException { SqlState: "23505" })
        {
            return Conflict(new { detail = "Email này đã có tài khoản." });
        }

        return StatusCode(StatusCodes.Status201Created, new { id = user.Id, email = user.Email, role = user.Role });
    }

    public class UpdateRoleDto
    {
        [JsonPropertyName("role")]
        public string Role { get; set; } = string.Empty;
    }

    [HttpPatch("{id:guid}/role")]
    public async Task<IActionResult> UpdateRole(Guid id, [FromBody] UpdateRoleDto dto, CancellationToken cancellationToken = default)
    {
        if (UserRoles.ValidateChange(CurrentUserId, id, dto.Role) is { } invalid)
        {
            return BadRequest(new { detail = invalid });
        }
        var role = UserRoles.Normalize(dto.Role)!;

        var user = await _dbContext.Users.FirstOrDefaultAsync(u => u.Id == id, cancellationToken);
        if (user == null)
        {
            return NotFound(new { detail = "Không tìm thấy tài khoản." });
        }

        if (!string.Equals(user.Role, role, StringComparison.OrdinalIgnoreCase))
        {
            AdminAudit.Add(_dbContext, User, AdminActions.UserRole, "USER", user.Id, $"{user.Email}: {user.Role} → {role}");
        }
        user.Role = role;
        user.UpdatedAt = DateTime.UtcNow;
        await _dbContext.SaveChangesAsync(cancellationToken);
        if (role != UserRoles.Expert)
        {
            // Chỉ chuyên gia giữ được ca. Thôi làm chuyên gia thì ca về "chưa ai nhận", nếu không sẽ không ai trả lời được
            await ExpertThreadRules.HeldBy(_dbContext.ExpertThreads, id).ExecuteUpdateAsync(
                s => s.SetProperty(t => t.AssignedExpertId, (Guid?)null).SetProperty(t => t.AssignedAt, (DateTime?)null), cancellationToken);
        }
        // Vé cũ mang vai trò cũ: từ chối ngay, người đó phải đăng nhập lại để nhận vai trò mới
        TokenRevocationCheck.Forget(_cache, id);

        return Ok(new { id = user.Id, role = user.Role });
    }

    public class UpdateStatusDto
    {
        [JsonPropertyName("is_active")]
        public bool IsActive { get; set; }
    }

    [HttpPatch("{id:guid}/status")]
    public async Task<IActionResult> UpdateStatus(Guid id, [FromBody] UpdateStatusDto dto, CancellationToken cancellationToken = default)
    {
        if (CurrentUserId == id && !dto.IsActive)
        {
            return BadRequest(new { detail = "Không thể tự khóa tài khoản đang đăng nhập." });
        }

        var user = await _dbContext.Users.FirstOrDefaultAsync(u => u.Id == id, cancellationToken);
        if (user == null)
        {
            return NotFound(new { detail = "Không tìm thấy tài khoản." });
        }

        if (user.IsDeleted == dto.IsActive)
        {
            AdminAudit.Add(_dbContext, User, dto.IsActive ? AdminActions.UserUnlock : AdminActions.UserLock, "USER", user.Id,
                dto.IsActive ? $"Mở khóa {user.Email}" : $"Khóa {user.Email}");
        }
        user.IsDeleted = !dto.IsActive;
        user.UpdatedAt = DateTime.UtcNow;
        await _dbContext.SaveChangesAsync(cancellationToken);
        TokenRevocationCheck.Forget(_cache, id);

        return Ok(new { id = user.Id, is_active = !user.IsDeleted });
    }

    public class ResetPasswordDto
    {
        [JsonPropertyName("new_password")]
        public string NewPassword { get; set; } = string.Empty;
    }

    [HttpPost("{id:guid}/reset-password")]
    public async Task<IActionResult> ResetPassword(Guid id, [FromBody] ResetPasswordDto dto, CancellationToken cancellationToken = default)
    {
        var pwd = (dto.NewPassword ?? string.Empty).Trim();
        if (pwd.Length < 6)
        {
            return BadRequest(new { detail = "Mật khẩu mới phải có ít nhất 6 ký tự." });
        }

        var user = await _dbContext.Users.FirstOrDefaultAsync(u => u.Id == id, cancellationToken);
        if (user == null)
        {
            return NotFound(new { detail = "Không tìm thấy tài khoản." });
        }

        user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(pwd);
        user.UpdatedAt = DateTime.UtcNow;
        AdminAudit.Add(_dbContext, User, AdminActions.UserResetPassword, "USER", user.Id, $"Đặt lại mật khẩu cho {user.Email}");
        await _dbContext.SaveChangesAsync(cancellationToken);

        return Ok(new { message = "Đã đặt lại mật khẩu thành công." });
    }
}
