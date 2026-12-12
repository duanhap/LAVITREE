package com.ptit.lavitree.data.api

import com.google.gson.Gson
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.google.gson.reflect.TypeToken
import com.ptit.lavitree.data.model.AgentSseEvent
import com.ptit.lavitree.data.model.ApiErrorParser
import com.ptit.lavitree.data.model.ChatRequest
import com.ptit.lavitree.data.model.CitationDto
import com.ptit.lavitree.data.model.ReferenceImageDto
import com.ptit.lavitree.data.model.SuggestedProductDto
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException

/**
 * Bộ phân tích sự kiện SSE thuần JVM (tách khỏi OkHttp/Android để dễ unit test).
 * Tuân thủ `docs/architecture/api-contracts.md` Mục 4.1:
 * `trace_start`, `thought`, `action`, `observation`, `delta`, `final_answer`, `error`.
 */
object AgentSseParser {

    private val citationListType = object : TypeToken<List<CitationDto>>() {}.type
    private val refImageListType = object : TypeToken<List<ReferenceImageDto>>() {}.type
    private val suggestedProductListType = object : TypeToken<List<SuggestedProductDto>>() {}.type

    fun parseEvent(eventName: String, rawData: String, gson: Gson = Gson()): AgentSseEvent? {
        val trimmed = rawData.trim()
        if (trimmed.isEmpty() || trimmed == "[DONE]") return null

        val obj = try {
            val parsed = JsonParser.parseString(trimmed)
            if (parsed.isJsonObject) parsed.asJsonObject else return null
        } catch (_: Exception) {
            return null
        }

        return when (eventName.trim().lowercase()) {
            "trace_start" -> AgentSseEvent.TraceStart(
                traceId = obj.stringOrEmpty("trace_id"),
                conversationId = obj.stringOrNull("conversation_id")
            )
            "thought" -> AgentSseEvent.Thought(
                step = obj.intOrDefault("step", 0),
                thought = obj.stringOrEmpty("thought")
            )
            "action" -> {
                val tool = obj.stringOrEmpty("tool")
                val params = obj.get("params")?.let { summarizeJson(it) }
                AgentSseEvent.Action(
                    step = obj.intOrDefault("step", 0),
                    tool = tool,
                    paramsSummary = params
                )
            }
            "observation" -> {
                val result = obj.get("result")?.let { summarizeJson(it) }
                AgentSseEvent.Observation(
                    step = obj.intOrDefault("step", 0),
                    resultSummary = result
                )
            }
            "delta" -> {
                val token = obj.stringOrNull("token") ?: return null
                AgentSseEvent.Delta(token = token)
            }
            "final_answer" -> {
                val citations: List<CitationDto> =
                    obj.get("citations")?.takeIf { it.isJsonArray }?.let {
                        runCatching { gson.fromJson<List<CitationDto>>(it, citationListType) }.getOrNull()
                    } ?: emptyList()

                val referenceImages: List<ReferenceImageDto> =
                    obj.get("reference_images")?.takeIf { it.isJsonArray }?.let {
                        runCatching { gson.fromJson<List<ReferenceImageDto>>(it, refImageListType) }.getOrNull()
                    } ?: emptyList()

                val suggestedProducts: List<SuggestedProductDto> =
                    obj.get("suggested_products")?.takeIf { it.isJsonArray }?.let {
                        runCatching { gson.fromJson<List<SuggestedProductDto>>(it, suggestedProductListType) }.getOrNull()
                    } ?: emptyList()

                AgentSseEvent.FinalAnswer(
                    traceId = obj.stringOrNull("trace_id"),
                    answer = obj.stringOrEmpty("answer"),
                    guardrailTriggered = obj.stringOrNull("guardrail_triggered"),
                    isOfflineFallback = obj.boolOrFalse("is_offline_fallback"),
                    citations = citations,
                    referenceImages = referenceImages,
                    suggestedProducts = suggestedProducts,
                    totalLatencyMs = obj.longOrNull("total_latency_ms")
                )
            }
            "error" -> {
                val msg = obj.stringOrNull("message")
                    ?: obj.stringOrNull("detail")
                    ?: "Kết nối tới Trợ lý gặp sự cố. Vui lòng thử lại."
                AgentSseEvent.StreamError(message = msg)
            }
            else -> null
        }
    }

    private fun JsonObject.stringOrNull(key: String): String? {
        val el = get(key) ?: return null
        return if (el.isJsonPrimitive && el.asJsonPrimitive.isString) {
            el.asString.takeIf { it.isNotBlank() }
        } else {
            null
        }
    }

    private fun JsonObject.stringOrEmpty(key: String): String =
        stringOrNull(key) ?: ""

    private fun JsonObject.intOrDefault(key: String, default: Int): Int {
        val el = get(key) ?: return default
        return runCatching { if (el.isJsonPrimitive) el.asInt else default }.getOrDefault(default)
    }

    private fun JsonObject.longOrNull(key: String): Long? {
        val el = get(key) ?: return null
        return runCatching { if (el.isJsonPrimitive) el.asLong else null }.getOrNull()
    }

    private fun JsonObject.boolOrFalse(key: String): Boolean {
        val el = get(key) ?: return false
        return runCatching { if (el.isJsonPrimitive) el.asBoolean else false }.getOrDefault(false)
    }

    private fun summarizeJson(element: JsonElement): String? {
        val text = when {
            element.isJsonPrimitive -> element.asString
            else -> element.toString()
        }.trim()
        if (text.isEmpty() || text == "{}" || text == "[]") return null
        return if (text.length > 260) text.take(260) + "…" else text
    }
}

/**
 * Client đọc SSE streaming `POST /api/v1/agent/chat` bằng OkHttp chuyên dụng (`sseOkHttpClient`).
 * - Hỗ trợ hủy tức thì (`Call.cancel()`) khi người dùng bấm nút **Dừng**, đăng xuất hoặc đổi phiên.
 * - Đọc từng dòng `event:` / `data:` trên `Dispatchers.IO`, không đệm toàn bộ body.
 */
class AgentSseClient(
    baseUrl: String,
    private val sseOkHttpClient: OkHttpClient,
    private val gson: Gson = Gson()
) {
    private val chatUrl: String =
        (if (baseUrl.endsWith("/")) baseUrl else "$baseUrl/") + "api/v1/agent/chat"

    fun streamChat(request: ChatRequest): Flow<AgentSseEvent> = callbackFlow {
        val jsonBody = gson.toJson(request)
        val httpRequest = Request.Builder()
            .url(chatUrl)
            .header("Accept", "text/event-stream")
            .header("Cache-Control", "no-cache")
            .post(jsonBody.toRequestBody(JSON_MEDIA_TYPE))
            .build()

        val call = sseOkHttpClient.newCall(httpRequest)

        // BUG-201: execute() và readUtf8Line() chặn luồng và không biết coroutine đã bị hủy.
        // Đọc trong coroutine con để awaitClose bên dưới được đăng ký ngay: khi collector hủy,
        // call.cancel() đóng socket và lệnh đọc đang chặn ném IOException tức thì.
        launch(Dispatchers.IO) {
            var streamStarted = false
            try {
                call.execute().use { response ->
                    if (!response.isSuccessful) {
                        val errBody = runCatching { response.body?.string() }.getOrNull()
                        trySend(
                            AgentSseEvent.StreamError(
                                message = ApiErrorParser.parseHttpError(response.code, errBody),
                                httpCode = response.code
                            )
                        )
                        close()
                        return@launch
                    }

                    val source = response.body?.source()
                    if (source == null) {
                        trySend(AgentSseEvent.StreamError("Máy chủ không trả về dữ liệu phản hồi."))
                        close()
                        return@launch
                    }

                    streamStarted = true
                    var currentEvent = "message"
                    val dataBuffer = StringBuilder()

                    fun dispatchBufferedEvent() {
                        if (dataBuffer.isEmpty()) return
                        val payload = dataBuffer.toString()
                        dataBuffer.setLength(0)
                        val parsed = AgentSseParser.parseEvent(currentEvent, payload, gson)
                        currentEvent = "message"
                        if (parsed != null) {
                            trySend(parsed)
                        }
                    }

                    while (isActive && !source.exhausted()) {
                        val line = source.readUtf8Line() ?: break
                        when {
                            line.isEmpty() -> dispatchBufferedEvent()
                            line.startsWith(":") -> {
                                // Comment / keep-alive heartbeat của SSE -> bỏ qua
                            }
                            line.startsWith("event:") -> {
                                currentEvent = line.removePrefix("event:").trim()
                            }
                            line.startsWith("data:") -> {
                                if (dataBuffer.isNotEmpty()) dataBuffer.append('\n')
                                dataBuffer.append(line.removePrefix("data:").trimStart())
                            }
                        }
                    }
                    // Đẩy nốt sự kiện cuối nếu stream đóng ngay sau dòng data cuối
                    dispatchBufferedEvent()
                }
                close()
            } catch (t: Throwable) {
                // Người dùng bấm Dừng / đăng xuất (call đã hủy) không phải là lỗi kết nối
                if (!call.isCanceled()) {
                    // ui-ux.md (quy tắc SSE số 3): đứt giữa chừng khác với không kết nối được từ đầu
                    val message = if (streamStarted && t is IOException) {
                        "Kết nối bị gián đoạn. Kiểm tra mạng rồi bấm Thử lại."
                    } else {
                        ApiErrorParser.parseException(t)
                    }
                    trySend(AgentSseEvent.StreamError(message))
                }
                close()
            }
        }

        awaitClose {
            call.cancel()
        }
    }.flowOn(Dispatchers.IO)

    companion object {
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
    }
}
