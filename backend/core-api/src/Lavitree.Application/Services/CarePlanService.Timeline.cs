using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Application.DTOs;
using Lavitree.Domain.Entities;

namespace Lavitree.Application.Services;

/// <summary>TASK-73 phần 2: dòng thời gian hành trình hồi phục của một kế hoạch (ca khám, kết luận chuyên gia, bước đã làm, ngày hái).</summary>
public partial class CarePlanService
{
    /// <summary>Kế hoạch không thuộc người dùng hoặc đã xóa thì null (controller trả 404).</summary>
    public async Task<CarePlanTimelineResponse?> GetTimelineAsync(Guid userId, Guid planId, CancellationToken ct)
    {
        var plan = await _plans.GetDetailAsync(userId, planId, ct);
        if (plan == null) return null;

        var diagnoses = await _diagnoses.GetByCarePlanAsync(userId, planId, ct);

        var diagIds = diagnoses.Select(d => d.Id).ToList();
        var expertThreads = diagIds.Count == 0
            ? new Dictionary<Guid, ExpertThread>()
            : await _diagnoses.GetThreadsWithConclusionsAsync(diagIds, ct);

        var diagDtos = diagnoses.Select(r =>
        {
            var classCode = r.Disease?.ClassCode ?? string.Empty;
            var isHealthy = classCode.EndsWith("___healthy", StringComparison.OrdinalIgnoreCase);
            var expertDiseaseName = r.ExpertDisease == null
                ? null
                : (!string.IsNullOrWhiteSpace(r.ExpertDisease.CommonNameVi)
                    ? r.ExpertDisease.CommonNameVi
                    : r.ExpertDisease.ClassCode);

            return new CarePlanTimelineDiagnosisDto
            {
                Id = r.Id,
                CreatedAt = r.CreatedAt,
                OriginalImageUrl = r.OriginalImageUrl,
                GradcamImageUrl = r.GradCamImageUrl,
                PlantName = r.Disease?.Plant?.Name ?? "Cây trồng",
                DiseaseName = r.Disease?.CommonNameVi ?? classCode,
                ClassCode = classCode,
                Confidence = r.Confidence,
                IsUncertain = r.IsUncertain,
                RecoveryStatus = isHealthy ? null : r.RecoveryStatus,
                Notes = r.Notes,
                ExpertNotes = r.ExpertNotes,
                ExpertVerdict = r.ExpertVerdict,
                ExpertDiseaseName = expertDiseaseName,
            };
        }).ToList();

        var doneSteps = plan.Steps
            .Where(s => s.Status == "DONE")
            .OrderBy(s => s.DoneAt ?? (s.ScheduledDate.HasValue
                ? s.ScheduledDate.Value.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc)
                : s.CreatedAt))
            .Select(s => new CarePlanTimelineStepDto
            {
                Id = s.Id,
                Title = s.Title,
                StepType = s.StepType,
                ScheduledDate = s.ScheduledDate?.ToString("yyyy-MM-dd"),
                DoneAt = s.DoneAt,
                ProductName = s.Product?.Name,
            })
            .ToList();

        var events = new List<CarePlanTimelineEventDto>();

        foreach (var d in diagnoses)
        {
            var classCode = d.Disease?.ClassCode ?? string.Empty;
            var isHealthy = classCode.EndsWith("___healthy", StringComparison.OrdinalIgnoreCase);
            events.Add(new CarePlanTimelineEventDto
            {
                Kind = "DIAGNOSIS",
                OccurredAt = d.CreatedAt,
                SortKey = d.CreatedAt,
                DiagnosisId = d.Id,
                Title = d.Disease?.CommonNameVi ?? classCode,
                Subtitle = isHealthy ? "Không phát hiện dấu hiệu bệnh" : d.RecoveryStatus,
                ImageUrl = d.OriginalImageUrl,
                GradcamUrl = d.GradCamImageUrl,
                ClassCode = classCode,
                Confidence = d.Confidence,
                RecoveryStatus = isHealthy ? null : d.RecoveryStatus,
            });

            if (d.ExpertReviewedAt.HasValue || !string.IsNullOrWhiteSpace(d.ExpertNotes))
            {
                var at = d.ExpertReviewedAt ?? d.CreatedAt;
                events.Add(new CarePlanTimelineEventDto
                {
                    Kind = "EXPERT_CONCLUSION",
                    OccurredAt = at,
                    SortKey = at,
                    DiagnosisId = d.Id,
                    Title = "Kết luận của chuyên gia",
                    Subtitle = d.ExpertNotes ?? (d.ExpertDisease?.CommonNameVi ?? "Đã xem ca khám"),
                    ClassCode = d.ExpertDisease?.ClassCode,
                });
            }
            else if (expertThreads.TryGetValue(d.Id, out var thread))
            {
                var conclusionMsg = thread.Messages.OrderByDescending(m => m.CreatedAt).FirstOrDefault();
                if (conclusionMsg != null)
                {
                    events.Add(new CarePlanTimelineEventDto
                    {
                        Kind = "EXPERT_CONCLUSION",
                        OccurredAt = conclusionMsg.CreatedAt,
                        SortKey = conclusionMsg.CreatedAt,
                        DiagnosisId = d.Id,
                        Title = "Kết luận của chuyên gia",
                        Subtitle = conclusionMsg.Body,
                    });
                }
            }
        }

        foreach (var s in doneSteps)
        {
            var at = s.DoneAt ?? (DateTime.TryParse(s.ScheduledDate, out var parsed)
                ? DateTime.SpecifyKind(parsed, DateTimeKind.Utc)
                : DateTime.UtcNow);
            events.Add(new CarePlanTimelineEventDto
            {
                Kind = "STEP_DONE",
                OccurredAt = at,
                SortKey = at,
                Title = s.Title,
                Subtitle = s.ProductName != null ? $"Đã hoàn thành · {s.ProductName}" : "Đã hoàn thành",
            });
        }

        if (plan.HarvestDate.HasValue)
        {
            var harvestDt = plan.HarvestDate.Value.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            events.Add(new CarePlanTimelineEventDto
            {
                Kind = "HARVEST_MILESTONE",
                OccurredAt = harvestDt,
                SortKey = harvestDt,
                Title = "Dự kiến thu hoạch",
                Subtitle = plan.HarvestDate.Value.ToString("dd/MM/yyyy"),
            });
        }

        return new CarePlanTimelineResponse
        {
            PlanId = plan.Id,
            PlanTitle = plan.Title,
            PlantId = plan.PlantId,
            PlantName = plan.Plant?.Name,
            HarvestDate = plan.HarvestDate?.ToString("yyyy-MM-dd"),
            Diagnoses = diagDtos,
            CompletedSteps = doneSteps,
            Events = events.OrderBy(e => e.SortKey).ToList(),
        };
    }
}
