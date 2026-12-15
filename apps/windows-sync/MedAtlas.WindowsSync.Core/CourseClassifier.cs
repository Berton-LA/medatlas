using System.Text;
using System.Text.RegularExpressions;

namespace MedAtlas.WindowsSync.Core;

public static class CourseClassifier
{
    private static readonly Dictionary<string, string> BuiltinLabels = new(StringComparer.Ordinal)
    {
        ["IMMUNO_MICRO"] = "微生物及免疫學",
        ["INT"] = "基礎醫學整合 / 人體導論 (INT)",
        ["MUS"] = "肌肉骨骼系統 (MUS)",
        ["INF"] = "感染症與微生物 (INF)",
        ["PUL"] = "呼吸系統 (PUL)",
        ["HISTOLOGY_LAB"] = "組織學實驗",
        ["PATHOLOGY_LAB"] = "病理學實驗",
        ["GROSS_ANATOMY_LAB"] = "大體解剖學實驗",
        ["NEURO_ANATOMY_LAB"] = "神經解剖學",
        ["PHYSIOLOGY_LAB"] = "生理學實驗",
        ["MICRO_IMMUNO_LAB"] = "微免實驗",
    };

    private static readonly Regex LabFormatRegex = new(@"實驗|跑台|ospe|spotter|玻片", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex NeuroRegex = new(@"神經解剖|神解|neuroanatomy", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex HistoLabRegex = new(@"組織學實驗|組織實|histology\s*lab", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex PathoLabRegex = new(@"病理學實驗|病理實|pathology\s*lab|病理", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex GrossLabRegex = new(@"大體解剖|大體實驗|gross\s*anatomy", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex PhysioLabRegex = new(@"生理學實驗|生理實|physiology\s*lab", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex MicroLabRegex = new(@"微免實驗|微生物實驗|免疫實驗", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex PulRegex = new(@"\bpul\b|呼吸系統|呼吸內科", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex HistoWordRegex = new(@"組織|切片|histology", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex InfRegex = new(@"\binf\b|感染症|傳染病", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex ImmunoRegex = new(@"微免|微生物|免疫|\bimmuno\b|\bmicro\b|\bmhc\b|\bbcr\b|\btcr\b", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex MusRegex = new(@"\bmus\b|肌骨|肌肉骨骼|骨骼肌肉", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex IntRegex = new(@"\bint\b|人導|人體導論|基礎醫學整合", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex GenericFolderRegex = new(@"^(考古共筆彙整|(?:\d+\.\s*)?大[一二三四五六][上下]?|上課簡報|共筆|筆記|考古|第一次考試|第二次考試)$", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    public static CourseClassificationResult Classify(
        string folderPath,
        string fileName,
        string? scopeKey = null,
        IReadOnlyList<UserFolderCourseRule>? userRules = null)
    {
        var normPath = folderPath.Normalize(NormalizationForm.FormKC);
        var normName = fileName.Normalize(NormalizationForm.FormKC);
        var hay = $"{normPath} / {normName}".ToLowerInvariant();

        if (userRules is not null && !string.IsNullOrEmpty(scopeKey))
        {
            var pathKey = normPath.TrimEnd('/');
            var matched = userRules.Where(r => r.ScopeKey == scopeKey)
                .Select(r => (Rule: r, Prefix: r.FolderPath.Normalize(NormalizationForm.FormKC).TrimEnd('/')))
                .Where(x => x.Prefix.Length > 0 &&
                    (pathKey.Equals(x.Prefix, StringComparison.OrdinalIgnoreCase) ||
                     pathKey.StartsWith(x.Prefix + "/", StringComparison.OrdinalIgnoreCase)))
                .OrderByDescending(x => x.Prefix.Length)
                .Select(x => x.Rule).FirstOrDefault();
            if (matched is not null)
            {
                return new CourseClassificationResult(
                    matched.CourseId,
                    new[] { matched.CourseId },
                    matched.CourseLabel,
                    matched.CourseId.EndsWith("_LAB", StringComparison.Ordinal),
                    false,
                    "user_folder_rule");
            }
        }

        var courseIds = new List<string>();
        var isLab = LabFormatRegex.IsMatch(hay);

        if (NeuroRegex.IsMatch(hay)) { courseIds.Add("NEURO_ANATOMY_LAB"); isLab = true; }
        if (HistoLabRegex.IsMatch(hay)) { courseIds.Add("HISTOLOGY_LAB"); isLab = true; }
        if (PathoLabRegex.IsMatch(hay)) { courseIds.Add("PATHOLOGY_LAB"); isLab = true; }
        if (GrossLabRegex.IsMatch(hay)) { courseIds.Add("GROSS_ANATOMY_LAB"); isLab = true; }
        if (PhysioLabRegex.IsMatch(hay)) { courseIds.Add("PHYSIOLOGY_LAB"); isLab = true; }
        if (MicroLabRegex.IsMatch(hay)) { courseIds.Add("MICRO_IMMUNO_LAB"); isLab = true; }

        if (PulRegex.IsMatch(hay))
        {
            courseIds.Add("PUL");
            if (HistoWordRegex.IsMatch(hay) && !courseIds.Contains("HISTOLOGY_LAB"))
            {
                courseIds.Add("HISTOLOGY_LAB");
                isLab = true;
            }
        }

        if (InfRegex.IsMatch(hay))
        {
            courseIds.Add("INF");
        }
        else if (ImmunoRegex.IsMatch(hay) && !courseIds.Contains("MICRO_IMMUNO_LAB"))
        {
            courseIds.Add("IMMUNO_MICRO");
        }

        if (MusRegex.IsMatch(hay)) courseIds.Add("MUS");
        if (IntRegex.IsMatch(hay)) courseIds.Add("INT");

        if (courseIds.Count == 0)
        {
            var candidate = normPath
                .Split('/', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .FirstOrDefault(s => s != normName && !GenericFolderRegex.IsMatch(s));
            if (!string.IsNullOrWhiteSpace(candidate) && candidate.Length is >= 2 and <= 32 && Regex.IsMatch(candidate, @"[\p{L}\p{N}]"))
            {
                var slug = "CUSTOM_" + Regex.Replace(candidate, @"[^\p{L}\p{N}]+", "_").Trim('_');
                return new CourseClassificationResult(
                    slug,
                    new[] { slug },
                    candidate,
                    isLab,
                    false,
                    "path_and_title_rules");
            }

            return new CourseClassificationResult(
                "UNCLASSIFIED",
                new[] { "UNCLASSIFIED" },
                "未分類／待核對",
                isLab,
                true,
                "unclassified_fallback");
        }

        var primary = courseIds[0];
        var label = BuiltinLabels.TryGetValue(primary, out var l) ? l : primary;
        return new CourseClassificationResult(primary, courseIds, label, isLab, false, "path_and_title_rules");
    }
}
