using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Lavitree.Infrastructure.Migrations
{
    /// <summary>
    /// UAT 26/12: trước đây quản trị viên trả lời nông dân nên đang đứng tên nhiều ca. Giờ chỉ chuyên gia nhận, trả lời và trả ca được,
    /// nên các ca đó kẹt lại khi nông dân hỏi tiếp. Đưa về "chưa ai nhận"; ai đã trả lời vẫn còn trong từng tin nhắn.
    /// </summary>
    public partial class ReleaseCasesHeldByNonExperts : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.Sql(@"
UPDATE ""ExpertThreads"" t
SET ""AssignedExpertId"" = NULL, ""AssignedAt"" = NULL
FROM ""Users"" u
WHERE u.""Id"" = t.""AssignedExpertId"" AND UPPER(u.""Role"") <> 'EXPERT';");

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Không khôi phục được ai từng giữ ca, và cũng không nên: quản trị viên không trả lời được nữa
        }
    }
}
