using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Serialization;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Services;

/// <summary>Tình trạng liều của một thuốc trên một cây.</summary>
public class PlantDoseState
{
    public const string Ok = "ok";
    /// <summary>Liều cũ chưa duyệt hoặc chưa có số: chuyên gia mở ra xem và lưu lại thì mới dùng.</summary>
    public const string Review = "review";
    public const string Missing = "missing";

    [JsonPropertyName("plant_name")]
    public string PlantName { get; set; } = string.Empty;

    [JsonPropertyName("state")]
    public string State { get; set; } = Missing;
}

public class ProductDoseCoverage
{
    [JsonPropertyName("id")]
    public int Id { get; set; }

    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    [JsonPropertyName("medicine_type")]
    public string MedicineType { get; set; } = string.Empty;

    [JsonPropertyName("active_ingredient")]
    public string? ActiveIngredient { get; set; }

    [JsonPropertyName("is_allowed")]
    public bool IsAllowed { get; set; }

    [JsonPropertyName("plants")]
    public List<PlantDoseState> Plants { get; set; } = new();

    /// <summary>Còn cây thiếu liều hoặc có liều cần xem lại. Thuốc đã dừng lưu hành thì không tính.</summary>
    [JsonPropertyName("needs_work")]
    public bool NeedsWork => IsAllowed && Plants.Any(p => p.State != PlantDoseState.Ok);
}

public static class DoseCoverage
{
    /// <param name="linked">Bệnh đã gắn với thuốc, đã nạp Plant.</param>
    /// <param name="rules">Các liều chưa xóa của thuốc, đã nạp Plant.</param>
    public static List<PlantDoseState> ForProduct(IEnumerable<Disease> linked, IEnumerable<ProductUsageRule> rules)
    {
        var diseases = linked.Where(d => !d.ClassCode.Contains("healthy", System.StringComparison.OrdinalIgnoreCase)).ToList();
        var active = rules.Where(r => !r.IsDeleted).ToList();
        var names = new Dictionary<int, string>();
        foreach (var d in diseases) names[d.PlantId] = d.Plant?.Name ?? string.Empty;
        foreach (var r in active) names[r.PlantId] = r.Plant?.Name ?? string.Empty;

        return names.OrderBy(n => n.Value).Select(n =>
        {
            var ofPlant = active.Where(r => r.PlantId == n.Key).ToList();
            var ids = diseases.Where(d => d.PlantId == n.Key).Select(d => d.Id).ToList();
            string state;
            if (ofPlant.Any(r => !r.IsVerified || r.Profile?.HasDose != true)) state = PlantDoseState.Review;
            else if (ofPlant.Any(r => r.DiseaseId == null) || ids.All(id => ofPlant.Any(r => r.DiseaseId == id))) state = PlantDoseState.Ok;
            else state = PlantDoseState.Missing;
            return new PlantDoseState { PlantName = n.Value, State = state };
        }).ToList();
    }
}
