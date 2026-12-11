using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Lavitree.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddVisionInferenceLogs : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "ExpertDiseaseId",
                table: "DiagnosisRecords",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ExpertVerdict",
                table: "DiagnosisRecords",
                type: "character varying(16)",
                maxLength: 16,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "VisionInferenceLogs",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: true),
                    Outcome = table.Column<string>(type: "character varying(24)", maxLength: 24, nullable: false),
                    Top1ClassCode = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    Confidence = table.Column<float>(type: "real", nullable: true),
                    EnergyScore = table.Column<float>(type: "real", nullable: true),
                    VegetationRatio = table.Column<float>(type: "real", nullable: true),
                    ConfusionGroup = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    ModelVersion = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    InferenceMs = table.Column<int>(type: "integer", nullable: true),
                    TotalMs = table.Column<int>(type: "integer", nullable: false),
                    ImageBytes = table.Column<int>(type: "integer", nullable: true),
                    DiagnosisRecordId = table.Column<Guid>(type: "uuid", nullable: true),
                    ErrorCode = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_VisionInferenceLogs", x => x.Id);
                    table.CheckConstraint("CK_VisionInferenceLogs_Outcome", "\"Outcome\" IN ('CONFIDENT', 'UNCERTAIN', 'OOD', 'INVALID_IMAGE', 'AI_UNAVAILABLE', 'STORAGE_ERROR', 'INTERNAL_ERROR')");
                });

            migrationBuilder.CreateIndex(
                name: "IX_DiagnosisRecords_ExpertDiseaseId",
                table: "DiagnosisRecords",
                column: "ExpertDiseaseId");

            migrationBuilder.AddCheckConstraint(
                name: "CK_DiagnosisRecords_ExpertVerdict",
                table: "DiagnosisRecords",
                sql: "\"ExpertVerdict\" IS NULL OR \"ExpertVerdict\" IN ('CORRECT', 'INCORRECT', 'INCONCLUSIVE')");

            migrationBuilder.CreateIndex(
                name: "IX_VisionInferenceLogs_CreatedAt",
                table: "VisionInferenceLogs",
                column: "CreatedAt",
                descending: new bool[0]);

            migrationBuilder.CreateIndex(
                name: "IX_VisionInferenceLogs_DiagnosisRecordId",
                table: "VisionInferenceLogs",
                column: "DiagnosisRecordId");

            migrationBuilder.CreateIndex(
                name: "IX_VisionInferenceLogs_Outcome_CreatedAt",
                table: "VisionInferenceLogs",
                columns: new[] { "Outcome", "CreatedAt" });

            migrationBuilder.AddForeignKey(
                name: "FK_DiagnosisRecords_Diseases_ExpertDiseaseId",
                table: "DiagnosisRecords",
                column: "ExpertDiseaseId",
                principalTable: "Diseases",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_DiagnosisRecords_Diseases_ExpertDiseaseId",
                table: "DiagnosisRecords");

            migrationBuilder.DropTable(
                name: "VisionInferenceLogs");

            migrationBuilder.DropIndex(
                name: "IX_DiagnosisRecords_ExpertDiseaseId",
                table: "DiagnosisRecords");

            migrationBuilder.DropCheckConstraint(
                name: "CK_DiagnosisRecords_ExpertVerdict",
                table: "DiagnosisRecords");

            migrationBuilder.DropColumn(
                name: "ExpertDiseaseId",
                table: "DiagnosisRecords");

            migrationBuilder.DropColumn(
                name: "ExpertVerdict",
                table: "DiagnosisRecords");
        }
    }
}
