using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Lavitree.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddExpertThreadAssignee : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTime>(
                name: "AssignedAt",
                table: "ExpertThreads",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "AssignedExpertId",
                table: "ExpertThreads",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_ExpertThreads_Assignee_Activity",
                table: "ExpertThreads",
                columns: new[] { "AssignedExpertId", "LastActivityAt" });

            migrationBuilder.AddForeignKey(
                name: "FK_ExpertThreads_Users_AssignedExpertId",
                table: "ExpertThreads",
                column: "AssignedExpertId",
                principalTable: "Users",
                principalColumn: "Id",
                onDelete: ReferentialAction.SetNull);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_ExpertThreads_Users_AssignedExpertId",
                table: "ExpertThreads");

            migrationBuilder.DropIndex(
                name: "IX_ExpertThreads_Assignee_Activity",
                table: "ExpertThreads");

            migrationBuilder.DropColumn(
                name: "AssignedAt",
                table: "ExpertThreads");

            migrationBuilder.DropColumn(
                name: "AssignedExpertId",
                table: "ExpertThreads");
        }
    }
}
