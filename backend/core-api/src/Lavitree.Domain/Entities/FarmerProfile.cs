using System;
using Lavitree.Domain.Common;

namespace Lavitree.Domain.Entities;

/// <summary>
/// Hồ sơ vườn dài hạn của nông dân phục vụ LTM cá nhân hóa ngữ cảnh tư vấn (TASK-14).
/// </summary>
public class FarmerProfile : BaseEntity
{
    public Guid Id { get; set; } = Guid.NewGuid();

    public Guid UserId { get; set; }
    public User User { get; set; } = null!;

    /// <summary>Địa phương canh tác mặc định (vd: "Đà Lạt", "Hà Nam").</summary>
    public string? DefaultLocation { get; set; }

    /// <summary>Mảng JSON các loại cây trồng chính của nông hộ (vd: ["Cà chua", "Khoai tây"]).</summary>
    public string PrimaryCropsJson { get; set; } = "[]";

    public bool IsVietGap { get; set; } = false;
    public bool IsOrganic { get; set; } = false;

    /// <summary>Ghi chú thêm về quy mô vườn / phương pháp canh tác.</summary>
    public string? FarmNotes { get; set; }
}
