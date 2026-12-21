using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Lavitree.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class RelaxExpertThreadOneCase : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "CK_ExpertThreads_OneCase",
                table: "ExpertThreads");

            migrationBuilder.AddCheckConstraint(
                name: "CK_ExpertThreads_OneCase",
                table: "ExpertThreads",
                sql: "\"DiagnosisRecordId\" IS NULL OR \"PlanApprovalId\" IS NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "CK_ExpertThreads_OneCase",
                table: "ExpertThreads");

            migrationBuilder.AddCheckConstraint(
                name: "CK_ExpertThreads_OneCase",
                table: "ExpertThreads",
                sql: "(\"DiagnosisRecordId\" IS NULL) <> (\"PlanApprovalId\" IS NULL)");
        }
    }
}
