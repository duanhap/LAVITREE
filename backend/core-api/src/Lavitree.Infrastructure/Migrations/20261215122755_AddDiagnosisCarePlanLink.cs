using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Lavitree.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddDiagnosisCarePlanLink : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "CarePlanId",
                table: "DiagnosisRecords",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_DiagnosisRecords_CarePlanId",
                table: "DiagnosisRecords",
                column: "CarePlanId");

            migrationBuilder.AddForeignKey(
                name: "FK_DiagnosisRecords_CarePlans_CarePlanId",
                table: "DiagnosisRecords",
                column: "CarePlanId",
                principalTable: "CarePlans",
                principalColumn: "Id",
                onDelete: ReferentialAction.SetNull);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_DiagnosisRecords_CarePlans_CarePlanId",
                table: "DiagnosisRecords");

            migrationBuilder.DropIndex(
                name: "IX_DiagnosisRecords_CarePlanId",
                table: "DiagnosisRecords");

            migrationBuilder.DropColumn(
                name: "CarePlanId",
                table: "DiagnosisRecords");
        }
    }
}
