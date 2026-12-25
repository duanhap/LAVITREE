using System.Text.Json;
using System.Text.RegularExpressions;

namespace Lavitree.Application.Services;

/// <summary>
/// Cắt một bài Sổ tay thành các đoạn để Lavi đọc: theo tiêu đề mục, mỗi đoạn đúng một loại nội dung.
/// Đoạn nằm chung bảng KnowledgeSources, nhận ra bằng đường dẫn bài Sổ tay. Chỉ dùng quy tắc, không gọi AI:
/// chữ Lavi đọc đúng là chữ chuyên gia đã đăng.
/// </summary>
public static class HandbookPassages
{
    public const string UrlPrefix = "https://lavitree.io.vn/handbook/";
    public const string EditElsewhere = "Đây là bài Sổ tay của Lavitree. Sửa ở trang Sổ tay rồi bấm Đăng bài, Lavi tự học theo.";
    public const string Organization = "Sổ tay Lavitree";
    public const int MaxChars = 1200;
    private const int MinChars = 40;

    public sealed record Passage(string UnitType, string Text);

    public static string UrlFor(string classCode) => UrlPrefix + Uri.EscapeDataString(classCode);

    public static bool IsHandbookUrl(string? url) =>
        Regex.IsMatch(url ?? string.Empty, @"^\s*https?://(www\.)?lavitree\.io\.vn/handbook(/|\?|$)", RegexOptions.IgnoreCase);

    public static List<Passage> Split(string? markdown, string? summary, string? faqJson)
    {
        var faq = ReadFaq(faqJson);
        var passages = new List<Passage>();
        if (!string.IsNullOrWhiteSpace(summary)) passages.Add(new Passage("SUMMARY", "Tóm tắt: " + Plain(summary)));

        foreach (var section in Sections(markdown))
        {
            var unit = UnitOf(section.Heading, section.Parent);
            // Danh sách link không phải kiến thức; câu hỏi trong bài đã có ở phần câu hỏi riêng thì không đọc hai lần
            if (unit == null || (unit == "FAQ" && faq.Count > 0)) continue;
            var type = unit == "FAQ" ? "SUMMARY" : unit;
            foreach (var body in Pack(section.Blocks, MaxChars - section.Heading.Length - 2))
                passages.Add(new Passage(type, section.Heading.Length > 0 ? $"{section.Heading}:\n{body}" : body));
        }
        foreach (var body in Pack(faq, MaxChars)) passages.Add(new Passage("SUMMARY", body));

        return Merge(passages).Where(p => p.Text.Length >= MinChars).ToList();
    }

    private sealed record Section(string Heading, string Parent, List<string> Blocks);

    private static List<Section> Sections(string? markdown)
    {
        var result = new List<Section>();
        var parent = string.Empty;
        var current = new Section(string.Empty, string.Empty, new List<string>());
        string[]? columns = null;

        foreach (var raw in (markdown ?? string.Empty).Replace("\r\n", "\n").Split('\n'))
        {
            var line = raw.Trim();
            var heading = Regex.Match(line, @"^(#{1,6})\s+(.+)$");
            if (heading.Success)
            {
                if (current.Blocks.Count > 0) result.Add(current);
                var name = Regex.Replace(Plain(heading.Groups[2].Value), @"^\d+(\.\d+)*\.?\s+", "");
                if (heading.Groups[1].Length <= 2) parent = name;
                current = new Section(name, parent, new List<string>());
                columns = null;
                continue;
            }
            if (line.Length == 0 || Regex.IsMatch(line, @"^([-*_]\s*){3,}$"))
            {
                columns = null;
                continue;
            }
            if (line.StartsWith('|'))
            {
                var cells = line.Trim('|').Split('|').Select(Plain).ToArray();
                if (cells.All(c => Regex.IsMatch(c, @"^:?-*:?$"))) continue;
                if (columns == null)
                {
                    columns = cells;
                    continue;
                }
                // Mỗi hàng của bảng thành một câu có tên cột, để cắt ở đâu cũng còn nghĩa
                var row = cells.Select((c, i) => c.Length == 0 ? "" : i == 0 || i >= columns.Length ? c : $"{columns[i]}: {c}");
                current.Blocks.Add("- " + string.Join(". ", row.Where(c => c.Length > 0).Select(c => c.TrimEnd('.'))) + ".");
                continue;
            }
            columns = null;
            var text = Plain(Regex.Replace(line, @"^>\s*", ""));
            if (text.Length == 0) continue;
            current.Blocks.Add(Regex.IsMatch(line, @"^([-*+]|\d+[.)])\s+") ? "- " + Regex.Replace(text, @"^([-*+]|\d+[.)])\s+", "") : text);
        }
        if (current.Blocks.Count > 0) result.Add(current);
        return result;
    }

    /// <summary>Loại nội dung theo tên mục; mục con không nói rõ thì theo mục cha. null = bỏ.</summary>
    internal static string? UnitOf(string heading, string parent)
    {
        foreach (var name in new[] { heading.ToLowerInvariant(), parent.ToLowerInvariant() })
        {
            if (Regex.IsMatch(name, "nguồn tham khảo|tài liệu tham khảo|nguồn trích")) return null;
            if (Regex.IsMatch(name, "câu hỏi|hỏi đáp|faq")) return "FAQ";
            if (Regex.IsMatch(name, "hóa học|hoá học|hoạt chất|sinh học|thuốc|điều trị|chữa")) return "TREATMENT";
            if (Regex.IsMatch(name, "triệu chứng|nhận biết|giai đoạn|phân biệt")) return "SYMPTOMS";
            if (Regex.IsMatch(name, "canh tác|vệ sinh|phòng ngừa|phòng trừ|phòng bệnh|quản lý")) return "PREVENTION";
            if (Regex.IsMatch(name, "điều kiện|nguyên nhân|tác nhân|phát sinh|lây lan")) return "CAUSE_CONDITIONS";
        }
        return "SUMMARY";
    }

    /// <summary>Gom các ý liền nhau cho tới đủ dài; ý nào tự nó quá dài thì cắt ở cuối câu.</summary>
    private static IEnumerable<string> Pack(IEnumerable<string> blocks, int max)
    {
        var current = string.Empty;
        foreach (var piece in blocks.SelectMany(b => b.Length <= max ? new[] { b } : CutLong(b, max)))
        {
            if (current.Length > 0 && current.Length + 1 + piece.Length > max)
            {
                yield return current;
                current = string.Empty;
            }
            current = current.Length == 0 ? piece : current + "\n" + piece;
        }
        if (current.Length > 0) yield return current;
    }

    private static IEnumerable<string> CutLong(string block, int max)
    {
        var current = string.Empty;
        foreach (var sentence in Regex.Split(block, @"(?<=[.!?;])\s+"))
        {
            var rest = sentence;
            while (rest.Length > max)
            {
                var at = rest.LastIndexOf(' ', max - 1);
                if (at <= 0) at = max;
                if (current.Length > 0) { yield return current; current = string.Empty; }
                yield return rest[..at].Trim();
                rest = rest[at..].Trim();
            }
            if (current.Length > 0 && current.Length + 1 + rest.Length > max) { yield return current; current = string.Empty; }
            current = current.Length == 0 ? rest : current + " " + rest;
        }
        if (current.Length > 0) yield return current;
    }

    /// <summary>Các mục con ngắn cùng loại nằm liền nhau ("Giai đoạn chớm bệnh", "Giai đoạn nặng") thì để chung một đoạn.</summary>
    private static List<Passage> Merge(List<Passage> passages)
    {
        var result = new List<Passage>();
        foreach (var p in passages)
        {
            if (result.Count > 0 && result[^1].UnitType == p.UnitType && result[^1].Text.Length + 1 + p.Text.Length <= MaxChars)
                result[^1] = result[^1] with { Text = result[^1].Text + "\n" + p.Text };
            else result.Add(p);
        }
        return result;
    }

    private static List<string> ReadFaq(string? json)
    {
        try
        {
            using var doc = JsonDocument.Parse(string.IsNullOrWhiteSpace(json) ? "[]" : json);
            if (doc.RootElement.ValueKind != JsonValueKind.Array) return new List<string>();
            return doc.RootElement.EnumerateArray()
                .Where(e => e.ValueKind == JsonValueKind.Object)
                .Select(e => (Q: Field(e, "question"), A: Field(e, "answer")))
                .Where(x => x.Q.Length > 0 && x.A.Length > 0)
                .Select(x => $"Hỏi: {x.Q}\nĐáp: {x.A}").ToList();
        }
        catch (JsonException)
        {
            return new List<string>();
        }
    }

    private static string Field(JsonElement item, string name) =>
        item.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? Plain(v.GetString()!) : string.Empty;

    /// <summary>Bỏ ký hiệu Markdown và thẻ HTML, giữ nguyên chữ và số.</summary>
    private static string Plain(string text)
    {
        var s = Regex.Replace(text, @"!\[[^\]]*\]\([^)]*\)", "");
        s = Regex.Replace(s, @"\[([^\]]+)\]\([^)]*\)", "$1");
        s = Regex.Replace(s, @"<br\s*/?>", " ", RegexOptions.IgnoreCase);
        s = Regex.Replace(s, @"</?[a-zA-Z][^>]*>", "");
        s = Regex.Replace(s, @"\*{2,}|`|(?<![\p{L}\p{N}])[*_](?=\S)|(?<=\S)[*_](?![\p{L}\p{N}])", "");
        return Regex.Replace(s, @"\s+", " ").Trim();
    }
}
