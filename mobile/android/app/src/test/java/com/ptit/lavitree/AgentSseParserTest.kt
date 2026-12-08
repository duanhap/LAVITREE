package com.ptit.lavitree

import com.google.gson.Gson
import com.ptit.lavitree.data.api.AgentSseClient
import com.ptit.lavitree.data.api.AgentSseParser
import com.ptit.lavitree.data.model.AgentSseEvent
import com.ptit.lavitree.data.model.ChatAnswerFormatting
import com.ptit.lavitree.data.model.ChatRequest
import com.ptit.lavitree.data.model.ImageContextDto
import com.ptit.lavitree.data.model.ImageContextTopDto
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * Kiểm thử bộ đọc SSE streaming (`AgentSseParser` & `AgentSseClient`) với MockWebServer:
 * - Đọc đầy đủ chuỗi `trace_start -> thought -> action -> observation -> delta -> final_answer`.
 * - Giải mã `guardrail_triggered`, `is_offline_fallback`, `citations`, `reference_images`,
 *   `suggested_products` và tách `[DRAFT_RECOMMENDATION]`.
 * - Trả mã lỗi HTTP `410` (phiên đã xóa), `403` (sai chủ sở hữu), `429` (hết lượt Guest).
 * - Gửi đúng cấu trúc `image_context` có `class_code` bắt buộc khớp `main.py`.
 */
class AgentSseParserTest {

    private lateinit var server: MockWebServer
    private val gson = Gson()

    @Before
    fun setUp() {
        server = MockWebServer().apply { start() }
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun `streams full SSE lifecycle including guardrail, citations, products and reference images`() = runBlocking {
        val ssePayload = buildString {
            append("event: trace_start\n")
            append("""data: {"trace_id":"tr-100","conversation_id":"conv-abc","status":"thinking"}""").append("\n\n")
            append("event: thought\n")
            append("""data: {"step":1,"thought":"Kiểm tra thời tiết và thời gian cách ly PHI"}""").append("\n\n")
            append("event: action\n")
            append("""data: {"step":1,"tool":"check_weather_risk","params":{"location":"Hà Nam"}}""").append("\n\n")
            append("event: observation\n")
            append("""data: {"step":1,"result":{"is_rain":true,"rainfall_mm":18}}""").append("\n\n")
            append("event: delta\n")
            append("""data: {"token":"Chào "}""").append("\n\n")
            append("event: delta\n")
            append("""data: {"token":"bạn!"}""").append("\n\n")
            append("event: final_answer\n")
            append(
                """data: {
                    "trace_id": "tr-100",
                    "answer": "[DRAFT_RECOMMENDATION]\nChào bạn! Không nên phun thuốc hóa học khi còn 2 ngày thu hoạch.",
                    "draft_order": null,
                    "guardrail_triggered": "HARVEST_BEFORE_PHI_VIOLATION",
                    "is_offline_fallback": false,
                    "reference_images": [
                      {"image_url":"/lavitree-images/sample.jpg","caption":"Mốc trắng mặt dưới lá","credit":"Khuyến nông"}
                    ],
                    "suggested_products": [
                      {"product_id":3,"product_name":"Trichoderma Bacillus","active_ingredient":"Trichoderma spp.","phi_days":0,"rain_resistant":true,"availability":"IN_STOCK"}
                    ],
                    "citations": [
                      {"source_id":"s1","source_title":"Phòng trừ mốc sương","organization":"Khuyến nông QG","source_url":"https://khuyennongvn.gov.vn/a","excerpt":"Cắt tỉa lá bệnh","is_verbatim":true}
                    ],
                    "total_latency_ms": 1420
                }""".replace("\n", "")
            ).append("\n\n")
        }

        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "text/event-stream")
                .setBody(ssePayload)
        )

        val client = AgentSseClient(
            baseUrl = server.url("/").toString(),
            sseOkHttpClient = OkHttpClient(),
            gson = gson
        )

        val request = ChatRequest(
            message = "Cà chua mốc sương còn 2 ngày thu hoạch",
            location = "Hà Nam",
            harvestDaysLeft = 2,
            currentDiseaseCode = "Tomato___Late_blight",
            imageContext = ImageContextDto(
                classCode = "Tomato___Late_blight",
                diseaseName = "Bệnh mốc sương",
                plantName = "Cà chua",
                confidence = 0.91f,
                isUncertain = false,
                top3 = listOf(
                    ImageContextTopDto(
                        classCode = "Tomato___Late_blight",
                        diseaseName = "Bệnh mốc sương",
                        confidence = 0.91f
                    )
                )
            )
        )

        val events = client.streamChat(request).toList()

        // Xác minh request body gửi lên có đủ trường image_context.class_code
        val recorded = server.takeRequest()
        assertEquals("/api/v1/agent/chat", recorded.path)
        val sentBody = recorded.body.readUtf8()
        assertTrue(sentBody.contains("\"class_code\":\"Tomato___Late_blight\""))

        // Xác minh chuỗi sự kiện SSE nhận được
        val traceStart = events.filterIsInstance<AgentSseEvent.TraceStart>().single()
        assertEquals("tr-100", traceStart.traceId)
        assertEquals("conv-abc", traceStart.conversationId)

        val action = events.filterIsInstance<AgentSseEvent.Action>().single()
        assertEquals("check_weather_risk", action.tool)

        val deltas = events.filterIsInstance<AgentSseEvent.Delta>().joinToString("") { it.token }
        assertEquals("Chào bạn!", deltas)

        val finalEvent = events.filterIsInstance<AgentSseEvent.FinalAnswer>().single()
        assertEquals("HARVEST_BEFORE_PHI_VIOLATION", finalEvent.guardrailTriggered)
        assertFalse(finalEvent.isOfflineFallback)
        assertEquals(1, finalEvent.citations.size)
        assertTrue(finalEvent.citations[0].isVerbatim)
        assertEquals(1, finalEvent.referenceImages.size)
        assertEquals("Khuyến nông", finalEvent.referenceImages[0].credit)
        assertEquals(1, finalEvent.suggestedProducts.size)
        assertEquals(3, finalEvent.suggestedProducts[0].productId)
        assertEquals("Trichoderma Bacillus", finalEvent.suggestedProducts[0].productName)

        val (isDraft, cleanText) = ChatAnswerFormatting.extractDraftTag(finalEvent.answer)
        assertTrue(isDraft)
        assertFalse(cleanText.contains("[DRAFT_RECOMMENDATION]"))
    }

    @Test
    fun `surfaces HTTP 410, 403 and 429 cleanly as StreamError with httpCode`() = runBlocking {
        val client = AgentSseClient(
            baseUrl = server.url("/").toString(),
            sseOkHttpClient = OkHttpClient(),
            gson = gson
        )

        for (code in listOf(410, 403, 429)) {
            server.enqueue(
                MockResponse()
                    .setResponseCode(code)
                    .setBody("""{"detail":"Lỗi kiểm thử mã $code"}""")
            )
            val events = client.streamChat(ChatRequest(message = "Xin chào", conversationId = "conv-old")).toList()
            val err = events.filterIsInstance<AgentSseEvent.StreamError>().singleOrNull()
            assertNotNull("Expected StreamError for HTTP $code", err)
            assertEquals(code, err!!.httpCode)
        }
    }

    @Test
    fun `ignores malformed SSE payloads safely without crashing`() {
        val bad = AgentSseParser.parseEvent("final_answer", "{invalid-json")
        assertEquals(null, bad)

        val offline = AgentSseParser.parseEvent(
            "final_answer",
            """{"answer":"Hướng dẫn dự phòng","is_offline_fallback":true,"citations":[]}"""
        ) as AgentSseEvent.FinalAnswer
        assertTrue(offline.isOfflineFallback)
    }

    @Test
    fun `ignores answer_reset safely and preserves authoritative final_answer`() = runBlocking {
        // TASK-41 mục 2.6: Android parser bỏ qua event lạ (answer_reset), ChatViewModel thay toàn bộ text bằng FinalAnswer.
        val ssePayload = buildString {
            append("event: trace_start\n")
            append("""data: {"trace_id":"tr-41","conversation_id":"conv-41","status":"thinking"}""").append("\n\n")
            append("event: delta\n")
            append("""data: {"token":"Suy nghĩ tạm thời trước khi gọi tool."}""").append("\n\n")
            append("event: answer_reset\n")
            append("""data: {"step":1}""").append("\n\n")
            append("event: delta\n")
            append("""data: {"token":"[DRAFT_RECOMMENDATION] Câu trả lời chính thức."}""").append("\n\n")
            append("event: final_answer\n")
            append("""data: {"trace_id":"tr-41","answer":"[DRAFT_RECOMMENDATION] Câu trả lời chính thức.","is_offline_fallback":false,"citations":[]}""").append("\n\n")
        }

        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "text/event-stream")
                .setBody(ssePayload)
        )

        val client = AgentSseClient(
            baseUrl = server.url("/").toString(),
            sseOkHttpClient = OkHttpClient(),
            gson = gson
        )
        val events = client.streamChat(ChatRequest(message = "Kiểm tra thời tiết")).toList()

        // answer_reset không làm crash hay sinh StreamError
        assertTrue(events.filterIsInstance<AgentSseEvent.StreamError>().isEmpty())
        val finalEvent = events.filterIsInstance<AgentSseEvent.FinalAnswer>().single()
        assertEquals("[DRAFT_RECOMMENDATION] Câu trả lời chính thức.", finalEvent.answer)
    }
}
