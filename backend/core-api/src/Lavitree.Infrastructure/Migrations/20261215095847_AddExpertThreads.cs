using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Lavitree.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddExpertThreads : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "ExpertThreads",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    DiagnosisRecordId = table.Column<Guid>(type: "uuid", nullable: true),
                    PlanApprovalId = table.Column<Guid>(type: "uuid", nullable: true),
                    Status = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false, defaultValue: "WAITING"),
                    LastActivityAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    FarmerLastReadAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    ExpertLastReadAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    IsDeleted = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ExpertThreads", x => x.Id);
                    table.CheckConstraint("CK_ExpertThreads_OneCase", "(\"DiagnosisRecordId\" IS NULL) <> (\"PlanApprovalId\" IS NULL)");
                    table.CheckConstraint("CK_ExpertThreads_Status", "\"Status\" IN ('WAITING', 'DISCUSSING', 'CLOSED')");
                    table.ForeignKey(
                        name: "FK_ExpertThreads_ChatPlanApprovals_PlanApprovalId",
                        column: x => x.PlanApprovalId,
                        principalTable: "ChatPlanApprovals",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ExpertThreads_DiagnosisRecords_DiagnosisRecordId",
                        column: x => x.DiagnosisRecordId,
                        principalTable: "DiagnosisRecords",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ExpertThreads_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "ExpertThreadMessages",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityAlwaysColumn),
                    ThreadId = table.Column<Guid>(type: "uuid", nullable: false),
                    SenderUserId = table.Column<Guid>(type: "uuid", nullable: true),
                    SenderName = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    SenderRole = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    Kind = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    Body = table.Column<string>(type: "text", nullable: false),
                    ImageUrl = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    ClientId = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ExpertThreadMessages", x => x.Id);
                    table.CheckConstraint("CK_ExpertThreadMessages_Kind", "\"Kind\" IN ('TEXT', 'CONCLUSION', 'REOPENED')");
                    table.CheckConstraint("CK_ExpertThreadMessages_Role", "\"SenderRole\" IN ('FARMER', 'EXPERT')");
                    table.ForeignKey(
                        name: "FK_ExpertThreadMessages_ExpertThreads_ThreadId",
                        column: x => x.ThreadId,
                        principalTable: "ExpertThreads",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ExpertThreadMessages_Users_SenderUserId",
                        column: x => x.SenderUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateIndex(
                name: "IX_ExpertThreadMessages_SenderUserId",
                table: "ExpertThreadMessages",
                column: "SenderUserId");

            migrationBuilder.CreateIndex(
                name: "IX_ExpertThreadMessages_Thread_Id",
                table: "ExpertThreadMessages",
                columns: new[] { "ThreadId", "Id" });

            migrationBuilder.CreateIndex(
                name: "UX_ExpertThreadMessages_Client",
                table: "ExpertThreadMessages",
                columns: new[] { "ThreadId", "SenderUserId", "ClientId" },
                unique: true,
                filter: "\"ClientId\" IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_ExpertThreads_Status_Activity",
                table: "ExpertThreads",
                columns: new[] { "Status", "LastActivityAt" });

            migrationBuilder.CreateIndex(
                name: "IX_ExpertThreads_User_Activity",
                table: "ExpertThreads",
                columns: new[] { "UserId", "LastActivityAt" });

            migrationBuilder.CreateIndex(
                name: "UX_ExpertThreads_Diagnosis",
                table: "ExpertThreads",
                column: "DiagnosisRecordId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "UX_ExpertThreads_PlanApproval",
                table: "ExpertThreads",
                column: "PlanApprovalId",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "ExpertThreadMessages");

            migrationBuilder.DropTable(
                name: "ExpertThreads");
        }
    }
}
