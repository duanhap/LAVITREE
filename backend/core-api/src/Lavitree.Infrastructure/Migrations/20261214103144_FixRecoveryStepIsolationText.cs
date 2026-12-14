using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Lavitree.Infrastructure.Migrations
{
    /// <summary>
    /// Bước "Bón phân phục hồi" của phác đồ mốc sương mẫu ghi "cách ly 7-14 ngày" nên luật thời gian cách ly chặn
    /// nhầm một bước bón phân; chữ "(PHI)" cũng lộ cho nông dân. Chỉ sửa dòng còn đúng nguyên văn chữ mẫu cũ,
    /// không đụng phác đồ admin đã tự sửa.
    /// </summary>
    public partial class FixRecoveryStepIsolationText : Migration
    {
        private const string OldTitle = "3. Bón phân phục hồi và cách ly an toàn (Phục hồi sinh trưởng)";
        private const string NewTitle = "3. Bón phân phục hồi sinh trưởng (Biện pháp canh tác)";
        private const string OldInstructions = "Giảm bón đạm (N), tăng cường Kali và Canxi-Bo để làm dày vách tế bào lá, giúp cây tăng đề kháng tự nhiên. Tuân thủ nghiêm ngặt thời gian cách ly an toàn (PHI) trước khi hái quả.";
        private const string NewInstructions = "Giảm bón đạm (N), tăng cường Kali và Canxi-Bo để làm dày vách tế bào lá, giúp cây tăng đề kháng tự nhiên. Bón phân không phải chờ trước khi hái; nếu đã phun thuốc ở bước 2 thì chỉ hái khi đã qua đủ số ngày phải chờ ghi trên nhãn thuốc đó.";
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql($@"
UPDATE ""TreatmentPlans""
SET ""ActionTitle"" = '{NewTitle}',
    ""Instructions"" = '{NewInstructions}',
    ""IsolationDays"" = 'Không áp dụng'
WHERE ""ActionTitle"" = '{OldTitle}'
  AND ""Instructions"" = '{OldInstructions}'
  AND ""IsolationDays"" = '7-14 ngày';");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql($@"
UPDATE ""TreatmentPlans""
SET ""ActionTitle"" = '{OldTitle}',
    ""Instructions"" = '{OldInstructions}',
    ""IsolationDays"" = '7-14 ngày'
WHERE ""ActionTitle"" = '{NewTitle}'
  AND ""Instructions"" = '{NewInstructions}'
  AND ""IsolationDays"" = 'Không áp dụng';");
        }
    }
}
