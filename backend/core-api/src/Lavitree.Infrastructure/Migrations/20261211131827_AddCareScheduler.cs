using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Lavitree.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddCareScheduler : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "CK_CarePlanSteps_StepType",
                table: "CarePlanSteps");

            migrationBuilder.AddColumn<string>(
                name: "TimeOfDay",
                table: "CarePlanSteps",
                type: "character varying(20)",
                maxLength: 20,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "CareScheduleBusyDates",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    Date = table.Column<DateOnly>(type: "date", nullable: false),
                    Note = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_CareScheduleBusyDates", x => x.Id);
                    table.ForeignKey(
                        name: "FK_CareScheduleBusyDates_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "CareSchedulePreferences",
                columns: table => new
                {
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    BusyWeekdays = table.Column<int>(type: "integer", nullable: false),
                    MaxSpraysPerDay = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    PreferredTimeOfDay = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    UpdatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_CareSchedulePreferences", x => x.UserId);
                    table.CheckConstraint("CK_CareSchedulePreferences_BusyWeekdays", "\"BusyWeekdays\" BETWEEN 0 AND 127");
                    table.CheckConstraint("CK_CareSchedulePreferences_MaxSpraysPerDay", "\"MaxSpraysPerDay\" BETWEEN 1 AND 3");
                    table.CheckConstraint("CK_CareSchedulePreferences_TimeOfDay", "\"PreferredTimeOfDay\" IS NULL OR \"PreferredTimeOfDay\" IN ('SANG_SOM', 'CHIEU_MAT')");
                    table.ForeignKey(
                        name: "FK_CareSchedulePreferences_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.AddCheckConstraint(
                name: "CK_CarePlanSteps_StepType",
                table: "CarePlanSteps",
                sql: "\"StepType\" IN ('SPRAY', 'FERTILIZE', 'CULTURAL', 'RECHECK', 'HARVEST', 'NOTE')");

            migrationBuilder.CreateIndex(
                name: "UX_CareScheduleBusyDates_User_Date",
                table: "CareScheduleBusyDates",
                columns: new[] { "UserId", "Date" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "CareScheduleBusyDates");

            migrationBuilder.DropTable(
                name: "CareSchedulePreferences");

            migrationBuilder.DropCheckConstraint(
                name: "CK_CarePlanSteps_StepType",
                table: "CarePlanSteps");

            migrationBuilder.DropColumn(
                name: "TimeOfDay",
                table: "CarePlanSteps");

            migrationBuilder.AddCheckConstraint(
                name: "CK_CarePlanSteps_StepType",
                table: "CarePlanSteps",
                sql: "\"StepType\" IN ('SPRAY', 'CULTURAL', 'RECHECK', 'HARVEST', 'NOTE')");
        }
    }
}
