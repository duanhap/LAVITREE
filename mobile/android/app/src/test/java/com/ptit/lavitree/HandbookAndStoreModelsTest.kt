package com.ptit.lavitree

import com.google.gson.Gson
import com.ptit.lavitree.data.model.HandbookArticleResponse
import com.ptit.lavitree.data.model.MedicineSearchResponse
import com.ptit.lavitree.data.model.OrderResponseDto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Kiểm thử hợp đồng dữ liệu PR 3:
 * - Cẩm nang biên tập phẳng (`HandbookController.cs`) + giải mã `faq_json` an toàn.
 * - Cửa hàng vật tư với đơn vị tính `unit`, `resolved_usage` (TASK-32) và quy tắc `canPurchase`.
 * - Đơn hàng COD (`order_id`, `total_price`, so sánh trạng thái `PENDING` không phân biệt hoa thường).
 */
class HandbookAndStoreModelsTest {

    private val gson = Gson()

    @Test
    fun `HandbookArticleResponse parses flat editorial payload and faq_json safely`() {
        val publishedJson = """
            {
              "is_fallback": false,
              "id": 7,
              "disease_id": 10,
              "class_code": "Tomato___Late_blight",
              "title": "Bệnh mốc sương cà chua",
              "summary": "Tóm tắt triệu chứng và cách xử lý.",
              "content_markdown": "## Triệu chứng\n- Đốm úng nước màu nâu xám.",
              "author_name": "Ban Chuyên môn BVTV Lavitree",
              "faq_json": "[{\"question\":\"Phun lúc nào?\",\"answer\":\"Chiều mát không mưa.\"}]",
              "status": "PUBLISHED"
            }
        """.trimIndent()

        val article = gson.fromJson(publishedJson, HandbookArticleResponse::class.java)
        assertTrue(article.hasPublishedEditorial())
        assertEquals("Ban Chuyên môn BVTV Lavitree", article.authorName)

        val faqs = article.parseFaqItems(gson)
        assertEquals(1, faqs.size)
        assertEquals("Phun lúc nào?", faqs[0].question)
        assertEquals("Chiều mát không mưa.", faqs[0].answer)

        // FAQ hỏng cú pháp JSON -> không crash, trả rỗng
        val malformed = article.copy(faqJson = "{broken-json")
        assertTrue(malformed.parseFaqItems(gson).isEmpty())

        // Bài fallback -> hasPublishedEditorial = false
        val fallback = gson.fromJson("""{"is_fallback":true,"class_code":"Apple___healthy"}""", HandbookArticleResponse::class.java)
        assertFalse(fallback.hasPublishedEditorial())
    }

    @Test
    fun `MedicineSearchResponse parses unit, resolved_usage and enforces canPurchase`() {
        val json = """
            {
              "total": 2,
              "disease_code": "Tomato___Late_blight",
              "is_fallback": false,
              "items": [
                {
                  "id": 1,
                  "name": "Ridomil Gold 68WG",
                  "medicine_type": "Hóa học",
                  "price": 65000,
                  "unit": "Gói 100g",
                  "phi_days": 7,
                  "is_allowed": true,
                  "rain_resistant": true,
                  "stock_quantity": 50,
                  "availability": "IN_STOCK",
                  "resolved_usage": {
                    "scope": "PLANT",
                    "plant_name": "Cà chua",
                    "dosage_instruction": "Pha 50g/bình 16L cho cây cà chua",
                    "is_verified": true
                  }
                },
                {
                  "id": 2,
                  "name": "Bẫy dính tham khảo",
                  "medicine_type": "Vật tư canh tác",
                  "price": 0,
                  "unit": "Bộ",
                  "is_allowed": true,
                  "stock_quantity": 0,
                  "availability": "NOT_SOLD"
                }
              ]
            }
        """.trimIndent()

        val response = gson.fromJson(json, MedicineSearchResponse::class.java)
        val items = response.items.orEmpty()
        assertEquals(2, items.size)

        val first = items[0]
        assertEquals("Gói 100g", first.unit)
        assertTrue(first.canPurchase)
        assertNotNull(first.resolvedUsage)
        assertEquals("PLANT", first.resolvedUsage!!.scope)
        assertEquals("Cà chua", first.resolvedUsage!!.plantName)

        val second = items[1]
        assertFalse("NOT_SOLD item must not be purchasable", second.canPurchase)
    }

    @Test
    fun `OrderResponseDto reads total_price and matches PENDING case-insensitively`() {
        val json = """
            {
              "order_id": "ord-778899aa",
              "total_amount": 130000,
              "payment_method": "COD",
              "order_status": "Pending",
              "receiver_name": "Nguyễn Văn An",
              "shipping_address": "Nam Định",
              "phone_number": "0987654321",
              "items": [
                {
                  "product_id": 1,
                  "product_name": "Ridomil Gold 68WG",
                  "quantity": 2,
                  "unit_price": 65000,
                  "total_price": 130000
                }
              ]
            }
        """.trimIndent()

        val order = gson.fromJson(json, OrderResponseDto::class.java)
        assertEquals("ord-778899aa", order.orderId)
        assertTrue(order.isPendingCancellable())
        assertEquals("Chờ xác nhận", order.statusDisplayLabel())
        assertEquals(130000.0, order.items!![0].totalPrice, 0.01)

        val shipped = order.copy(orderStatus = "SHIPPING")
        assertFalse(shipped.isPendingCancellable())
        assertEquals("Đang giao hàng", shipped.statusDisplayLabel())
    }
}
