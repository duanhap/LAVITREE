using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Lavitree.Infrastructure.Migrations
{
    /// <summary>
    /// Mô tả bệnh đốm vòng cà chua gọi Target spot là "đốm mắt cua", trong khi sổ tay và phần khám gọi là "đốm mục tiêu".
    /// Hai tên cho một bệnh làm người đọc tưởng là hai bệnh. Chỉ sửa đúng cụm chữ này.
    /// </summary>
    public partial class RenameTargetSpotInEarlyBlightText : Migration
    {
        private const string OldName = "đốm mắt cua (Target spot)";
        private const string NewName = "đốm mục tiêu (Target spot)";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder) => Rename(migrationBuilder, OldName, NewName);

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder) => Rename(migrationBuilder, NewName, OldName);

        private static void Rename(MigrationBuilder migrationBuilder, string from, string to) => migrationBuilder.Sql($@"
UPDATE ""Diseases""
SET ""Symptoms"" = REPLACE(""Symptoms"", '{from}', '{to}')
WHERE ""ClassCode"" = 'Tomato___Early_blight' AND ""Symptoms"" LIKE '%{from}%';");
    }
}
