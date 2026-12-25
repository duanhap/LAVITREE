using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Application.Services;
using Lavitree.Domain.Entities;
using Lavitree.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Lavitree.Infrastructure.Services;

public static class HandbookSourceQueries
{
    /// <summary>
    /// Bỏ các đoạn sinh ra từ bài Sổ tay: dùng cho mọi chỗ đếm hoặc hiện "tài liệu căn cứ".
    /// Bài Sổ tay viết lại từ tài liệu nên không được tự làm căn cứ cho chính nó.
    /// </summary>
    public static IQueryable<KnowledgeSource> ExceptHandbook(this IQueryable<KnowledgeSource> sources) =>
        sources.Where(s => !s.SourceUrl.StartsWith(HandbookPassages.UrlPrefix));
}

/// <summary>
/// Giữ các đoạn Lavi đọc khớp với bài Sổ tay đang đăng. Đăng hoặc sửa bài thì thay đoạn cũ;
/// về nháp hoặc "cần rà soát" thì Lavi thôi dùng, tới khi có người xác nhận lại.
/// Không tự lưu: nơi gọi lưu chung với bài để không bao giờ lệch nhau, rồi mới báo Lavi dựng lại chỉ mục.
/// </summary>
public class HandbookKnowledgeSync
{
    private readonly LavitreeDbContext _db;

    public HandbookKnowledgeSync(LavitreeDbContext db) => _db = db;

    public static List<HandbookPassages.Passage> PassagesOf(HandbookDisease article) =>
        article.Status == "PUBLISHED"
            ? HandbookPassages.Split(article.ContentMarkdown, article.Summary, article.FaqJson)
            : new List<HandbookPassages.Passage>();

    /// <summary>Đặt các đoạn của bài đúng như nội dung bài. Trả về true nếu có gì thay đổi.</summary>
    public async Task<bool> ApplyAsync(HandbookDisease article, Disease disease, string? note, CancellationToken ct)
    {
        var url = HandbookPassages.UrlFor(article.ClassCode);
        var rows = await _db.KnowledgeSources.Where(s => !s.IsDeleted && s.SourceUrl == url).ToListAsync(ct);
        return Replace(rows, article, disease, note, added => _db.KnowledgeSources.Add(added));
    }

    /// <summary>Đoạn không đổi chữ thì giữ nguyên mã, đoạn cũ đánh dấu xóa (còn lại trong CSDL để tra), đoạn mới thêm vào.</summary>
    public static bool Replace(List<KnowledgeSource> rows, HandbookDisease article, Disease disease, string? note, Action<KnowledgeSource> add)
    {
        var now = DateTime.UtcNow;
        var date = (article.LastReviewedAt ?? now).AddHours(7).ToString("dd/MM/yyyy");
        var left = rows.ToList();
        var changed = false;
        var order = 0;
        foreach (var p in PassagesOf(article))
        {
            order++;
            var same = left.FirstOrDefault(r => r.UnitType == p.UnitType && r.EvidenceText == p.Text);
            if (same != null)
            {
                left.Remove(same);
                if (same.SourceTitle == article.Title && same.IsManualApproved) continue;
                same.SourceTitle = article.Title;
                same.IsManualApproved = true;
                same.UpdatedAt = now;
                changed = true;
                continue;
            }
            changed = true;
            add(new KnowledgeSource
            {
                ModelClass = article.ClassCode,
                PlantName = disease.Plant?.Name ?? string.Empty,
                DiseaseName = disease.CommonNameVi,
                SourceUrl = HandbookPassages.UrlFor(article.ClassCode),
                SourceTitle = article.Title,
                Organization = HandbookPassages.Organization,
                PublishedDate = date,
                SourceScope = "Việt Nam",
                SourceQuality = "Sổ tay đã đăng",
                EvidenceText = p.Text,
                UnitType = p.UnitType,
                ContentType = KnowledgeTextRules.ContentTypeForUnit(p.UnitType),
                IsVerbatim = false,
                IsManualApproved = true,
                ReviewerNotes = note,
                CreatedAt = now.AddMilliseconds(order),
                UpdatedAt = now
            });
        }
        foreach (var old in left)
        {
            old.IsDeleted = true;
            old.UpdatedAt = now;
            changed = true;
        }
        return changed;
    }

    /// <summary>Con số trong bài khác với kho thuốc hoặc tài liệu đã duyệt của đúng bệnh này.</summary>
    public async Task<List<DoseConflictFinder.Conflict>> FindConflictsAsync(HandbookDisease article, Disease disease, CancellationToken ct)
    {
        var products = await MedicinesAsync(ct);
        var names = NamesOf(products);
        var mine = FactsOf(article, names);
        if (mine.Count == 0) return new List<DoseConflictFinder.Conflict>();

        var others = StoreFacts(products, disease);
        var sources = await _db.KnowledgeSources.AsNoTracking().ExceptHandbook()
            .Where(s => !s.IsDeleted && s.IsManualApproved && s.ModelClass == article.ClassCode)
            .Select(s => new { s.EvidenceText, s.SourceTitle, s.SourceUrl }).ToListAsync(ct);
        foreach (var s in sources) others.AddRange(DoseConflictFinder.Extract(s.EvidenceText, names, s.SourceTitle, s.SourceUrl));
        return DoseConflictFinder.Compare(mine, others);
    }

    /// <summary>
    /// Vừa duyệt tài liệu mới: bài Sổ tay đang đăng ghi số khác thì chuyển "cần rà soát" và tạm rút khỏi Lavi.
    /// Trả về số bài bị gắn cờ (đã lưu).
    /// </summary>
    public async Task<int> FlagContradictedAsync(IReadOnlyCollection<Guid> newSourceIds, CancellationToken ct)
    {
        var added = await _db.KnowledgeSources.AsNoTracking().ExceptHandbook()
            .Where(s => newSourceIds.Contains(s.Id) && !s.IsDeleted && s.IsManualApproved)
            .Select(s => new { s.ModelClass, s.EvidenceText, s.SourceTitle, s.SourceUrl }).ToListAsync(ct);
        if (added.Count == 0) return 0;
        var classes = added.Select(s => s.ModelClass).Distinct().ToList();
        var articles = await _db.HandbookDiseases.Include(h => h.Disease).ThenInclude(d => d.Plant)
            .Where(h => h.Status == "PUBLISHED" && classes.Contains(h.ClassCode)).ToListAsync(ct);
        if (articles.Count == 0) return 0;

        var names = NamesOf(await MedicinesAsync(ct));
        var flagged = 0;
        foreach (var article in articles)
        {
            var facts = added.Where(s => s.ModelClass == article.ClassCode)
                .SelectMany(s => DoseConflictFinder.Extract(s.EvidenceText, names, s.SourceTitle, s.SourceUrl)).ToList();
            var conflicts = DoseConflictFinder.Compare(FactsOf(article, names), facts);
            if (conflicts.Count == 0) continue;
            var c = conflicts[0];
            article.Status = "NEEDS_REVIEW";
            article.ReviewReason = $"Tài liệu mới duyệt ghi khác bài về {c.Medicine}: bài ghi \"{c.InArticle}\", \"{c.Source}\" ghi \"{c.Elsewhere}\". Vui lòng xem lại con số nào đúng.";
            article.UpdatedAt = DateTime.UtcNow;
            await ApplyAsync(article, article.Disease, null, ct);
            flagged++;
        }
        if (flagged > 0) await _db.SaveChangesAsync(ct);
        return flagged;
    }

    private static List<DoseConflictFinder.Fact> FactsOf(HandbookDisease article, IReadOnlyCollection<string> names) =>
        HandbookPassages.Split(article.ContentMarkdown, article.Summary, article.FaqJson)
            .SelectMany(p => DoseConflictFinder.Extract(p.Text, names, article.Title)).ToList();

    private Task<List<Product>> MedicinesAsync(CancellationToken ct) =>
        _db.Products.AsNoTracking().Include(p => p.UsageRules).Where(p => !p.IsDeleted && p.PhiDays != null).ToListAsync(ct);

    private static IEnumerable<string> NamesOf(Product p) =>
        new[] { p.Name.Trim() }.Concat(Regex.Split(p.ActiveIngredient ?? string.Empty, @"[+,;/&()]")
            .Select(x => Regex.Replace(x, @"\s*\d+([.,]\d+)?\s*(%|g/kg|g/l|g)?\s*(w/w|w/v)?", " ").Trim())
            .Where(x => x.Length >= 4));

    private static List<string> NamesOf(List<Product> products) =>
        products.SelectMany(NamesOf).Distinct(StringComparer.OrdinalIgnoreCase).ToList();

    private static List<DoseConflictFinder.Fact> StoreFacts(List<Product> products, Disease disease)
    {
        var facts = new List<DoseConflictFinder.Fact>();
        foreach (var p in products)
        {
            var source = $"Kho thuốc: {p.Name}";
            var rule = p.UsageRules.Where(r => !r.IsDeleted && r.IsVerified && r.PlantId == disease.PlantId && (r.DiseaseId == null || r.DiseaseId == disease.Id))
                .OrderByDescending(r => r.DiseaseId != null).FirstOrDefault()?.Profile;
            foreach (var name in NamesOf(p))
            {
                facts.Add(new DoseConflictFinder.Fact(name, DoseConflictFinder.Phi, p.PhiDays!.Value, p.PhiDays.Value, $"cách ly {p.PhiDays} ngày", source));
                if (rule is not { DoseAmount: > 0, WaterLiters: > 0 }) continue;
                var scale = rule.DoseUnit?.Trim().ToLowerInvariant() switch { "g" or "gr" or "gam" or "ml" or "cc" => 1m, "kg" or "lít" or "l" => 1000m, _ => 0m };
                if (scale == 0) continue;
                var perLiter = rule.DoseAmount.Value * scale / rule.WaterLiters.Value;
                facts.Add(new DoseConflictFinder.Fact(name, DoseConflictFinder.Dose, perLiter, perLiter, $"{rule.DoseAmount:0.##} {rule.DoseUnit} cho {rule.WaterLiters:0.##} lít nước", source));
            }
        }
        return facts;
    }
}
