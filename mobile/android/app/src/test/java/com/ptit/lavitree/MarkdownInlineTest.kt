package com.ptit.lavitree

import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import com.ptit.lavitree.ui.components.parseInlineMarkdown
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** Màn Kết quả khám lá từng in nguyên dấu `**` và `*` trong hướng dẫn xử lý (điện thoại thật, 23/12). */
class MarkdownInlineTest {

    @Test
    fun `guide step shows bold and italic without raw asterisks`() {
        val parsed = parseInlineMarkdown(
            "**Chọn giống kháng bệnh:** Ưu tiên giống kháng nấm *Alternaria solani* như **TN 686, VL 2000**."
        )
        assertEquals("Chọn giống kháng bệnh: Ưu tiên giống kháng nấm Alternaria solani như TN 686, VL 2000.", parsed.text)
        assertEquals(2, parsed.spanStyles.count { it.item.fontWeight == FontWeight.SemiBold })
        val italic = parsed.spanStyles.single { it.item.fontStyle == FontStyle.Italic }
        assertEquals("Alternaria solani", parsed.text.substring(italic.start, italic.end))
    }

    @Test
    fun `italic inside bold is also parsed`() {
        val parsed = parseInlineMarkdown("**Diệt nấm *Alternaria solani* sớm**")
        assertEquals("Diệt nấm Alternaria solani sớm", parsed.text)
        assertFalse(parsed.text.contains("*"))
    }
}
