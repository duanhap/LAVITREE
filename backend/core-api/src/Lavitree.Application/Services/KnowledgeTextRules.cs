using System.Text.RegularExpressions;
using System.Web;

namespace Lavitree.Application.Services;

/// <summary>
/// Quy tắc văn bản dùng chung của kho tri thức: chuẩn hoá URL, cắt đoạn bài báo khi Agent không trả lời,
/// loại nội dung trích dẫn và phạm vi nguồn. Chuyển nguyên văn từ KnowledgeController.
/// </summary>
public static class KnowledgeTextRules
{
    /// <summary>Khoá theo URL đã chuẩn hoá, dùng chung giữa lưu bài mới và sửa bài đã lưu để hai thao tác không ghi đè nhau.</summary>
    public static readonly System.Collections.Concurrent.ConcurrentDictionary<string, SemaphoreSlim> UrlLocks = new();

    public static readonly HashSet<string> VerbatimUnitTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "SYMPTOMS", "CAUSE_CONDITIONS", "PREVENTION", "TREATMENT", "SUMMARY"
    };

    public static string CollapseWhitespace(string text) => Regex.Replace(text, @"\s+", " ").Trim();

    public static string NormalizeMultilineText(string text)
    {
        if (string.IsNullOrWhiteSpace(text)) return string.Empty;
        var normalized = Regex.Replace(text.Trim(), @"\r\n?", "\n");
        normalized = Regex.Replace(normalized, @"[ \t]+", " ");
        normalized = Regex.Replace(normalized, @"[ \t]*\n[ \t]*", "\n");
        return normalized.Trim();
    }

    /// <summary>
    /// Đoạn AI cắt có đúng là chữ của bài không. So từng dòng theo dãy từ và số (bỏ dấu câu, gạch đầu dòng, số thứ tự đầu dòng);
    /// cho phép thiếu phần trong ngoặc vì trang gốc hay chèn số trích dẫn hoặc "(Hình 1)" giữa câu. Đổi, thêm hay bớt từ khác thì không đạt.
    /// </summary>
    public static bool IsVerbatimOf(string articleText, string segmentText)
    {
        var article = WordRun(articleText);
        var articleNoParens = WordRun(DropParens(articleText));
        return segmentText.Split('\n')
            .Select(line => Regex.Replace(line.Trim(), @"^(?:\[(?:Hỏi|Đáp|Trả lời)\]:?\s*|[^\p{L}\p{N}]*\d+(?:\.\d+)*[.)]\s+)", ""))
            .Where(line => line.Any(char.IsLetterOrDigit))
            .All(line => article.Contains(WordRun(line), StringComparison.Ordinal)
                || articleNoParens.Contains(WordRun(DropParens(line)), StringComparison.Ordinal));
    }

    private static string DropParens(string text) => Regex.Replace(text, @"\([^()]*\)|\[[^\[\]]*\]", " ");

    private static string WordRun(string text) => " " + string.Join(' ',
        Regex.Matches(text.Normalize(System.Text.NormalizationForm.FormKC).ToLowerInvariant(), @"\p{L}[\p{L}\p{M}]*|\p{N}+").Select(m => m.Value)) + " ";

    public static string ContentTypeForUnit(string unitType) => unitType switch
    {
        "SYMPTOMS" => "Triệu chứng",
        "CAUSE_CONDITIONS" => "Nguyên nhân & Điều kiện phát sinh",
        "PREVENTION" => "Biện pháp phòng ngừa",
        "TREATMENT" => "Biện pháp điều trị",
        "SUMMARY" => "Tóm tắt / Tổng quan",
        _ => unitType
    };

    public static string ResolveSourceScope(string? requestedScope, string? sourceUrl, string? organization)
    {
        if (!string.IsNullOrWhiteSpace(requestedScope))
        {
            var trimmed = requestedScope.Trim();
            if (trimmed.Contains("quốc tế", StringComparison.OrdinalIgnoreCase)
                || trimmed.Contains("nước ngoài", StringComparison.OrdinalIgnoreCase)
                || trimmed.Contains("international", StringComparison.OrdinalIgnoreCase)
                || trimmed.Contains("foreign", StringComparison.OrdinalIgnoreCase))
            {
                return "Quốc tế";
            }
            if (trimmed.Contains("việt nam", StringComparison.OrdinalIgnoreCase)
                || trimmed.Contains("vietnam", StringComparison.OrdinalIgnoreCase)
                || trimmed.Equals("vn", StringComparison.OrdinalIgnoreCase))
            {
                return "Việt Nam";
            }
        }

        var url = (sourceUrl ?? string.Empty).ToLowerInvariant();
        var org = (organization ?? string.Empty).ToLowerInvariant();

        string host = string.Empty;
        if (Uri.TryCreate(sourceUrl, UriKind.Absolute, out var parsedUri))
        {
            host = parsedUri.Host.ToLowerInvariant();
        }

        if (host.EndsWith(".vn"))
        {
            return "Việt Nam";
        }

        if ((host.EndsWith(".edu") || host.EndsWith(".gov") || host.Contains(".ac.")) && !host.EndsWith(".vn"))
        {
            return "Quốc tế";
        }

        if (host.Contains("extension.")
            || host.Contains("cabi.org")
            || host.Contains("fao.org")
            || host.Contains("apsnet.org")
            || host.Contains("mdpi.com")
            || host.Contains("sciencedirect.com")
            || org.Contains("extension")
            || org.Contains("university")
            || org.Contains("usda")
            || org.Contains("cabi")
            || org.Contains("fao")
            || org.Contains("đại học tiểu bang"))
        {
            return "Quốc tế";
        }

        if (org.Contains("việt nam")
            || org.Contains("khuyến nông")
            || org.Contains("cục bvtv")
            || org.Contains("nông nghiệp")
            || org.Contains("viện cây")
            || org.Contains("học viện nông nghiệp")
            || org.Contains("sở nn"))
        {
            return "Việt Nam";
        }

        return "Việt Nam";
    }

    // Đuôi do Google, Facebook, Zalo... gắn vào link khi bấm từ kết quả tìm kiếm hay bài chia sẻ: không đổi nội dung bài.
    // Giữ giống TRACKING_KEYS ở web (features/admin/lib/url.ts).
    private static readonly HashSet<string> TrackingQueryKeys = new(StringComparer.OrdinalIgnoreCase)
    {
        "srsltid", "gclid", "gbraid", "wbraid", "gad_source", "gad_campaignid", "dclid", "_gl", "_ga",
        "fbclid", "msclkid", "yclid", "ttclid", "twclid", "igshid", "zarsrc", "mc_cid", "mc_eid", "ref", "source",
    };

    public static string NormalizeUrl(string url)
    {
        if (string.IsNullOrWhiteSpace(url)) return string.Empty;
        url = url.Trim();

        var hashIdx = url.IndexOf('#');
        if (hashIdx >= 0)
        {
            url = url[..hashIdx];
        }

        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri))
        {
            return string.Empty;
        }

        if (!string.Equals(uri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
        {
            return string.Empty;
        }

        var scheme = "https";
        var host = uri.Host.ToLowerInvariant();
        if (host.StartsWith("www."))
        {
            host = host[4..];
        }
        var port = (uri.Port == 80 || uri.Port == 443 || uri.IsDefaultPort) ? "" : $":{uri.Port}";
        var path = uri.AbsolutePath.TrimEnd('/');

        var query = uri.Query;
        if (!string.IsNullOrEmpty(query))
        {
            var queryParams = HttpUtility.ParseQueryString(query);
            var trackingKeys = queryParams.AllKeys
                .Where(k => string.IsNullOrWhiteSpace(k) ||
                            k.StartsWith("utm", StringComparison.OrdinalIgnoreCase) ||
                            TrackingQueryKeys.Contains(k))
                .ToList();

            foreach (var k in trackingKeys)
            {
                queryParams.Remove(k);
            }

            query = queryParams.Count > 0 ? "?" + queryParams.ToString() : "";
        }

        return $"{scheme}://{host}{port}{path}{query}".TrimEnd('/');
    }

    // Số điện thoại VN (0xxx xxx xxx, +84...) đi kèm từ khóa liên hệ/quảng cáo: hotline lọt khi dán bài
    private static readonly Regex PhoneRegex = new(@"(\+84|\b0)\d{2,3}[\s.\-]?\d{3}[\s.\-]?\d{3,4}\b", RegexOptions.Compiled);
    private static readonly Regex ContactKeywordRegex = new(
        @"hotline|zalo|liên hệ|tư vấn miễn phí|đặt hàng|mua hàng|gọi ngay|inbox|fanpage|bạn đang đọc bài viết|đăng ký nhận bản tin|chia sẻ facebook",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex SectionHeadingRegex = new(@"(:\s*$)|(^(\d+|[IVX]+|[a-zđ])[.)]\s+\S)", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex CommonHeadingWordsRegex = new(
        @"^(introduction|symptoms(\s+and\s+signs)?|signs(\s+and\s+symptoms)?|disease\s+cycle|causal\s+agent|pathogen|management|control|chemical\s+control|cultural\s+control|biological\s+control|diagnostic\s+procedures|prevention|treatment|summary|overview|giới\s+thiệu|triệu\s+chứng(\s+và\s+dấu\s+hiệu)?|dấu\s+hiệu\s+nhận\s+biết|nguyên\s+nhân(\s+và\s+điều\s+kiện\s+phát\s+sinh)?|đặc\s+điểm\s+phát\s+sinh|điều\s+kiện\s+phát\s+sinh|vòng\s+đời|tác\s+hại|biện\s+pháp\s+phòng\s+trừ|biện\s+pháp\s+phòng\s+ngừa|biện\s+pháp\s+quản\s+lý|cách\s+trị|phòng\s+ngừa|điều\s+trị|hoạt\s+chất\s+khuyến\s+cáo)$",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex MetadataKeyLineRegex = new(
        @"^(?:original\s+publication\s+date|originally\s+published|first\s+published|publication\s*date|reviewed\s*\/\s*revised|revised\s*\/\s*reviewed|date\s*revised|last\s*(?:updated|reviewed|modified)|published(?:\s*(?:date|on|in))?|updated(?:\s*(?:on|in))?|revised(?:\s*(?:on|in))?|reviewed(?:\s*(?:on|in))?|authors?|written\s+by|prepared\s+by|người\s*viết|cơ\s*quan|tác\s*giả|ngày\s*(?:đăng|xuất\s*bản|cập\s*nhật)|cập\s*nhật)\b",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex HeadingStarterExclusionRegex = new(
        @"^(đây là|đó là|biện pháp này|cách này|khi |nếu |dù |mặc dù |ngoài ra|tuy nhiên|do đó|vì vậy|trong bài|dưới đây là)(?=\s|$)",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex RoleLineRegex = new(
        @"\b(professor|specialist|director|researcher|research\s+(?:specialist|assistant|associate|technician)|extension\s+(?:specialist|agent|educator)|scientist|technician|entomology|plant\s+pathology|pathology|horticulture|agronomy|lecturer)\b",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex PromoLinkRegex = new(
        @"^[•\-*]?\s*(website|trang\s*chủ|fanpage|youtube|shopee|lazada|tiktok|hệ\s*thống\s*cửa\s*hàng)\s*:",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    public static bool IsContactOrAdNoise(string text) =>
        text.Length <= 300 && ContactKeywordRegex.IsMatch(text) &&
        (PhoneRegex.IsMatch(text) || text.Length <= 120);

    public static string StripMarkdownInline(string text) =>
        Regex.Replace(text.Trim(), @"^(?:#{1,6}|[•\-*+])\s+", "").Replace("**", "").Trim();

    public static bool IsStandaloneMetadataBlock(string text)
    {
        var trimmed = Regex.Replace(text.Trim(), @"^(?:[#>*\-•+]+\s*)+", "").Replace("**", "").Trim();
        if (string.IsNullOrEmpty(trimmed) || trimmed.Contains('\n') || trimmed.Length > 240) return false;
        return MetadataKeyLineRegex.IsMatch(trimmed)
            && (trimmed.Contains(':') || Regex.IsMatch(trimmed, @"\b\d{4}\b"));
    }

    public static bool IsTitleHeaderBlock(string text, int idx)
    {
        var trimmed = text.Trim();
        if (string.IsNullOrEmpty(trimmed) || trimmed.Contains('\n') || IsStandaloneMetadataBlock(trimmed)) return false;
        if (Regex.IsMatch(trimmed, @"^#\s+\S")) return true;
        return idx == 0 && !Regex.IsMatch(trimmed, @"^#{2,6}\s+") && trimmed.Length < 140 && !Regex.IsMatch(trimmed, @"[.!?;]$");
    }

    public static bool IsQuestionOrFaqBlock(string text)
    {
        var trimmed = text.Trim();
        if (trimmed.Contains('\n')) return false;
        var plain = StripMarkdownInline(trimmed);
        return plain.Length <= 250
            && Regex.IsMatch(plain, @"\?\s*$")
            && (Regex.IsMatch(plain, @"^(?:(?:\d+(?:\.\d+)*[.)/]?|[a-zđ][.)])\s*)?(?:\*\*)?[^\n*]{4,150}\?", RegexOptions.IgnoreCase)
                || Regex.IsMatch(plain, @"\b(khi nào|ở đâu|tại sao|như thế nào|bao nhiêu|là gì|có được không|có nên|có thể)\b", RegexOptions.IgnoreCase));
    }

    public static bool IsNumberedSubHeading(string text)
    {
        var trimmed = text.Trim();
        if (trimmed.Contains('\n')) return false;
        var plain = StripMarkdownInline(trimmed);
        return Regex.IsMatch(plain, @"^(?:\d+\.\d+\.?|[a-zđ][.)])\s+\S", RegexOptions.IgnoreCase) && plain.Length <= 140;
    }

    public static bool IsPureNumberMarker(string text)
    {
        if (string.IsNullOrWhiteSpace(text)) return false;
        var stripped = Regex.Replace(text.Trim(), @"^[•\-*+–—\s\u00A0\u200B]+", "");
        stripped = Regex.Replace(stripped, @"[\s\u00A0\u200B*_#]", "");
        return Regex.IsMatch(stripped, @"^(?:\d+(?:\.\d+)*|[a-zđ]|[IVX]+)[.)/:]?$", RegexOptions.IgnoreCase);
    }

    // Dòng mở đầu bằng "Biện pháp canh tác", "Lưu ý khi phun"...: có thể là tiêu đề tiểu mục hoặc câu văn
    public static bool StartsWithSubMeasure(string text)
    {
        var trimmed = text.Trim();
        if (trimmed.Contains('\n')) return false;
        var plain = StripMarkdownInline(trimmed);
        return Regex.IsMatch(plain, @"^(?:###\s*)?(?:[-•*+–—]\s*)?(?:(?:\d+(?:\.\d+)*|[a-zđ])[.)/]\s*)?(?:biện pháp|kỹ thuật|phương pháp)\s+(?:canh tác|sinh học|hóa học|vật lý|cơ giới|thủ công|chăm sóc|bảo vệ|sử dụng|giống|xử lý)\b", RegexOptions.IgnoreCase)
            || Regex.IsMatch(plain, @"^(?:###\s*)?(?:[-•*+–—]\s*)?(?:lưu ý|hướng dẫn|nguyên tắc)\s+(?:khi\s+phun|khi\s+dùng|sử dụng|canh tác)\b", RegexOptions.IgnoreCase);
    }

    // Chỉ dòng ngắn không phải câu hoàn chỉnh mới là tiêu đề. Câu văn phải giữ nguyên từng ký tự (TASK-A03),
    // nếu coi là tiêu đề sẽ bị thêm "### " và ":". Giữ cùng quy tắc với subMeasureHeading.ts của web.
    public static bool IsSubMeasureHeading(string text)
    {
        if (!StartsWithSubMeasure(text)) return false;
        var plain = Regex.Replace(StripMarkdownInline(text), @"^(?:\d+(?:\.\d+)*|[a-zđ])[.)/]\s*", "", RegexOptions.IgnoreCase);
        return plain.Length <= 140
            && !Regex.IsMatch(plain, @"[.!?;,…][""'”’»)\]]*$")   // kết thúc như một câu
            && !Regex.IsMatch(plain, @"[.!?…]\s+\p{Lu}")        // có hơn một câu
            && !Regex.IsMatch(plain, @":\s*\S");               // "Nhãn: nội dung" trên cùng một dòng
    }

    public static bool IsSectionHeading(string text)
    {
        var trimmed = text.Trim();
        if (string.IsNullOrEmpty(trimmed) || trimmed.Contains('\n') || IsStandaloneMetadataBlock(trimmed) || Regex.IsMatch(trimmed, @"^#\s+\S"))
        {
            return false;
        }

        // Câu hỏi kết thúc bằng '?' không phải là Section Heading
        if (IsQuestionOrFaqBlock(trimmed)) return false;

        // Các tiểu mục như "Biện pháp sinh học:", "Biện pháp canh tác:" không được coi là Section Break độc lập
        if (StartsWithSubMeasure(trimmed)) return false;

        var plain = StripMarkdownInline(trimmed);
        if (plain.Length < 3 || plain.Length > 140 || HeadingStarterExclusionRegex.IsMatch(plain)) return false;

        // Mọi đề mục H2 (##) và H3 (###) đều là Section Heading
        if (Regex.IsMatch(trimmed, @"^#{2,6}\s+\S")) return true;

        var withoutTrailingColon = plain.TrimEnd();
        var endsWithColon = withoutTrailingColon.EndsWith(':')
            && !withoutTrailingColon[..^1].Contains(':')
            && !Regex.IsMatch(plain, @"\.\s+\S");
        // Đề mục có số: "1.", "1.1", "2/", "I.", "II.", "a)"
        var numberedHeading = Regex.IsMatch(plain, @"^(\d+(\.\d+)*|[IVX]+|[a-zđ])[.)/]\s+[A-ZÀ-Ỹ\d]", RegexOptions.IgnoreCase)
            && !plain.EndsWith('.');
        return endsWithColon || numberedHeading || CommonHeadingWordsRegex.IsMatch(plain);
    }

    public static bool IsSubItemBlock(string b)
    {
        var trimmed = b.Trim();
        if (string.IsNullOrEmpty(trimmed)) return false;
        // Bullet points, gạch đầu dòng, dấu mũi tên
        if (Regex.IsMatch(trimmed, @"^(?:[•\-*+]|--?>|==?>)\s*\S")) return true;
        if (IsQuestionOrFaqBlock(trimmed)) return true;
        if (IsSubMeasureHeading(trimmed)) return true;
        // Tiêu đề mục (như 1.1, 1.2 hoặc ### ...) KHÔNG phải là sub-item để tránh bị gom vào đuôi đoạn trước!
        if (IsSectionHeading(trimmed)) return false;
        if (trimmed.Length <= 400 && Regex.IsMatch(trimmed, @"^(?:[•\-*+]|--?>|==?>\s*)?(?:\*\*)?(?:\d+(\.\d+)*[.)/]?\s*)?[^:.\n!?*]{2,80}(?:\*\*)?:\s*(?:\*\*)?\s*\S?"))
        {
            return true;
        }
        return false;
    }

    public static string FormatSubItemMarkdown(string b)
    {
        var trimmed = b.Trim();
        if (trimmed.Contains('\n')) return trimmed;
        if (IsSubMeasureHeading(trimmed))
        {
            var cleanMeasure = Regex.Replace(trimmed, @"^#{1,6}\s+", "");
            cleanMeasure = Regex.Replace(cleanMeasure.Replace("**", ""), @"^[-•*+–—]\s*", "").Trim();
            return $"### {(cleanMeasure.EndsWith(':') ? cleanMeasure : $"{cleanMeasure}:")}";
        }
        if (Regex.IsMatch(trimmed, @"^#{1,6}\s+")) return trimmed;
        trimmed = Regex.Replace(trimmed, @"^(?:[-•*+–—]\s+)+([-•*+–—]\s+)", "$1");
        trimmed = Regex.Replace(trimmed, @"^[-•*+–—]\s+[-•*+–—]\s+", "- ");
        if (trimmed.StartsWith("• ")) return $"- {trimmed[2..]}";
        if (Regex.IsMatch(trimmed, @"^([-*+]\s+|\d+[.)]\s+|--?>\s+)")) return trimmed;
        if (trimmed.Length <= 265 && !StartsWithSubMeasure(trimmed) && !trimmed.Contains("**") && !Regex.IsMatch(trimmed, @"^#{1,6}\s+"))
        {
            var m = Regex.Match(trimmed, @"^([^:.\n!?*]{2,60}):\s+(\S[\s\S]*)$");
            if (m.Success)
            {
                return $"- **{m.Groups[1].Value.Trim()}:** {m.Groups[2].Value.Trim()}";
            }
        }
        return trimmed;
    }

    public static bool IsIncompleteLeadIn(string text)
    {
        var plain = text.Replace("**", "").Trim();
        return (Regex.IsMatch(plain, @":\s*$") && plain.Length <= 380)
            || (!plain.Contains('\n') && Regex.IsMatch(plain, @"\?\s*$") && plain.Length <= 160);
    }

    public static string CoalesceArticleParagraphs(string rawText)
    {
        if (string.IsNullOrWhiteSpace(rawText)) return string.Empty;
        const int maxGroupChars = 2200;
        var rawBlocks = Regex.Split(rawText, @"\r?\n\s*\r?\n")
            .Select(s => Regex.Replace(s.Trim(), @"[ \t]+", " "))
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .ToList();

        var output = new List<string>();
        var pendingHeading = string.Empty;
        var currentGroup = string.Empty;
        var currentHasSubItems = false;

        void Flush()
        {
            if (!string.IsNullOrEmpty(currentGroup))
            {
                output.Add(currentGroup);
                currentGroup = string.Empty;
                currentHasSubItems = false;
            }
        }

        for (int idx = 0; idx < rawBlocks.Count; idx++)
        {
            var rawBlock = rawBlocks[idx];
            var trimmedBlock = rawBlock.Trim();
            if (string.IsNullOrEmpty(trimmedBlock) || IsPureNumberMarker(trimmedBlock))
            {
                continue;
            }

            var plain = StripMarkdownInline(rawBlock);
            var isRole = !plain.Contains('\n') && plain.Length <= 120 && !Regex.IsMatch(plain, @"[.!?;]$") && RoleLineRegex.IsMatch(plain);
            var isStray = PromoLinkRegex.IsMatch(plain)
                || (idx > 0 && !rawBlock.Contains('\n') && plain.Length < 90 && !IsStandaloneMetadataBlock(rawBlock) && !IsSectionHeading(rawBlock) && !IsSubItemBlock(rawBlock) && !StartsWithSubMeasure(rawBlock) && !isRole && !Regex.IsMatch(plain, @"[.!?:;]"));
            if (isStray) continue;

            if (IsStandaloneMetadataBlock(rawBlock) || IsTitleHeaderBlock(rawBlock, idx))
            {
                pendingHeading = string.Empty;
                Flush();
                output.Add(rawBlock);
                continue;
            }

            if (IsSectionHeading(rawBlock))
            {
                var prefixMatch = Regex.Match(rawBlock.Trim(), @"^(#{2,6})\s+");
                var prefix = prefixMatch.Success ? prefixMatch.Groups[1].Value : "##";
                var headingBody = Regex.Replace(rawBlock.Trim(), @"^#{2,6}\s+", "").Replace("**", "").Trim();
                var newHeading = $"{prefix} {headingBody}";

                if (!string.IsNullOrEmpty(pendingHeading))
                {
                    pendingHeading = $"{pendingHeading}\n{newHeading}";
                    continue;
                }

                Flush();
                pendingHeading = newHeading;
                continue;
            }

            var b = FormatSubItemMarkdown(rawBlock);

            if (!string.IsNullOrEmpty(pendingHeading))
            {
                currentGroup = $"{pendingHeading}\n{b}";
                currentHasSubItems = IsSubItemBlock(b);
                pendingHeading = string.Empty;
                continue;
            }

            if (!string.IsNullOrEmpty(currentGroup))
            {
                var startsWithHeading = Regex.IsMatch(b, @"^#{1,6}\s+") && !IsNumberedSubHeading(b) && !IsQuestionOrFaqBlock(b);
                var sub = IsSubItemBlock(b);
                var isShortFaqPair = IsQuestionOrFaqBlock(currentGroup) || Regex.IsMatch(b, @"^--?>\s+");
                var shouldMerge = !startsWithHeading && (IsIncompleteLeadIn(currentGroup)
                    || isShortFaqPair
                    || (sub && (currentGroup.Length <= 1800 || currentHasSubItems))
                    || (currentGroup.Length < 450 && b.Length < 450));
                if (shouldMerge && currentGroup.Length + 1 + b.Length <= maxGroupChars)
                {
                    currentGroup = $"{currentGroup}\n{b}";
                    if (sub) currentHasSubItems = true;
                    continue;
                }
                Flush();
            }

            currentGroup = b;
            currentHasSubItems = IsSubItemBlock(b);
        }
        Flush();
        if (!string.IsNullOrEmpty(pendingHeading))
        {
            output.Add(pendingHeading);
            pendingHeading = string.Empty;
        }

        return string.Join("\n\n", output);
    }

    public static readonly HashSet<string> ValidMentionKinds = new(StringComparer.Ordinal)
    {
        "CHEMICAL", "BIOLOGICAL", "SUPPLY", "PRACTICE"
    };

    /// <summary>
    /// TASK-31: khóa "cây" của gợi ý = phần trước "___" của mã bệnh (Tomato___Late_blight → tomato).
    /// Gợi ý không có mã bệnh → "" (nhóm "Chưa rõ cây"). Dùng để gộp / thao tác hàng loạt theo (tên vật tư + cây).
    /// </summary>
    public static string SuggestionPlantKey(string? modelClass)
    {
        if (string.IsNullOrWhiteSpace(modelClass)) return string.Empty;
        var code = modelClass.Trim();
        var idx = code.IndexOf("___", StringComparison.Ordinal);
        return (idx > 0 ? code[..idx] : code).ToLowerInvariant();
    }
}
