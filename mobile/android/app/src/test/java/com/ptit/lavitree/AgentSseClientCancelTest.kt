package com.ptit.lavitree

import com.ptit.lavitree.data.api.AgentSseClient
import com.ptit.lavitree.data.model.AgentSseEvent
import com.ptit.lavitree.data.model.ChatRequest
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.Call
import okhttp3.EventListener
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit

/**
 * BUG-201: bấm "Dừng" / đăng xuất phải cắt request SSE ngay cả khi server đang im lặng
 * (luồng IO kẹt trong lệnh đọc socket), không chờ tới dòng tiếp theo hay hết readTimeout 300 giây.
 */
class AgentSseClientCancelTest {

    private lateinit var server: MockWebServer
    private lateinit var scope: CoroutineScope
    private lateinit var okHttpClient: OkHttpClient
    private lateinit var sseClient: AgentSseClient
    private val startedCalls = CopyOnWriteArrayList<Call>()

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        okHttpClient = OkHttpClient.Builder()
            // Giống ApiClient.sseOkHttpClient: nếu hủy không cắt socket thì test sẽ kẹt tới 300 giây
            .readTimeout(300, TimeUnit.SECONDS)
            .eventListener(object : EventListener() {
                override fun callStart(call: Call) {
                    startedCalls.add(call)
                }
            })
            .build()
        sseClient = AgentSseClient(baseUrl = server.url("/").toString(), sseOkHttpClient = okHttpClient)
    }

    @After
    fun tearDown() {
        // Trên mã lỗi, luồng đọc vẫn kẹt: tự cắt để bộ test không treo
        okHttpClient.dispatcher.cancelAll()
        scope.cancel()
        server.shutdown()
    }

    @Test
    fun cancelCollector_whileServerSilentMidStream_cutsRequestImmediately() = runBlocking {
        // Hứa 1 MB nhưng chỉ gửi 1 sự kiện rồi im lặng, kết nối vẫn mở
        server.enqueue(
            sseResponse("event: trace_start\ndata: {\"trace_id\":\"t1\"}\n\n")
                .setHeader("Content-Length", 1_000_000)
        )
        val events = CopyOnWriteArrayList<AgentSseEvent>()
        val firstEvent = CompletableDeferred<Unit>()
        val job = scope.launch {
            sseClient.streamChat(ChatRequest(message = "hi")).collect {
                events.add(it)
                firstEvent.complete(Unit)
            }
        }
        withTimeout(10_000) { firstEvent.await() }

        job.cancel()

        assertNotNull(
            "Job thu SSE không kết thúc trong 2 giây sau khi hủy: request vẫn treo",
            withTimeoutOrNull(2_000) { job.join() }
        )
        assertTrue("Call OkHttp chưa bị hủy", startedCalls.single().isCanceled())
        assertEquals("Không còn request nào đang chạy", 0, okHttpClient.dispatcher.runningCallsCount())
        assertTrue("Người dùng tự dừng thì không được báo lỗi", events.none { it is AgentSseEvent.StreamError })
    }

    @Test
    fun cancelCollector_beforeResponseHeaders_cutsRequestImmediately() = runBlocking {
        // Server nhận request nhưng chưa trả header (Agent chưa phát sự kiện nào)
        server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE))
        val job = scope.launch {
            sseClient.streamChat(ChatRequest(message = "hi")).collect { }
        }
        assertNotNull("Server chưa nhận được request", server.takeRequest(10, TimeUnit.SECONDS))

        job.cancel()

        assertNotNull(
            "Job thu SSE không kết thúc trong 2 giây sau khi hủy: request vẫn treo",
            withTimeoutOrNull(2_000) { job.join() }
        )
        assertTrue("Call OkHttp chưa bị hủy", startedCalls.single().isCanceled())
    }

    @Test
    fun connectionLostMidStream_keepsReceivedEventsAndEmitsStreamError() = runBlocking {
        // Mất mạng thật (không phải người dùng dừng) vẫn phải báo lỗi để app hiện nút "Thử lại"
        val firstEvents = "event: delta\ndata: {\"token\":\"Chào bạn\"}\n\n"
        server.enqueue(
            sseResponse(firstEvents + ": ".padEnd(firstEvents.length * 4, '.'))
                .setSocketPolicy(SocketPolicy.DISCONNECT_DURING_RESPONSE_BODY)
        )

        val events = withTimeout(10_000) {
            sseClient.streamChat(ChatRequest(message = "hi")).toList()
        }

        assertEquals("Chào bạn", (events.first() as AgentSseEvent.Delta).token)
        assertTrue(events.last() is AgentSseEvent.StreamError)
        // ui-ux.md quy tắc SSE số 3: đứt giữa chừng phải báo "Kết nối bị gián đoạn", khác với không kết nối được từ đầu
        val message = (events.last() as AgentSseEvent.StreamError).message
        assertTrue("Thông báo thực tế: $message", message.startsWith("Kết nối bị gián đoạn"))
    }

    @Test
    fun completedStream_emitsAllEventsThenCompletes() = runBlocking {
        server.enqueue(
            sseResponse(
                "event: delta\ndata: {\"token\":\"A\"}\n\n" +
                    ": keep-alive\n\n" +
                    "event: final_answer\ndata: {\"answer\":\"AB\"}\n\n"
            )
        )

        val events = withTimeout(10_000) {
            sseClient.streamChat(ChatRequest(message = "hi")).toList()
        }

        assertEquals(2, events.size)
        assertEquals("AB", (events.last() as AgentSseEvent.FinalAnswer).answer)
    }

    @Test
    fun httpError_emitsStreamErrorWithCode() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(410).setBody("{\"detail\":\"Phiên đã xóa\"}"))

        val events = withTimeout(10_000) {
            sseClient.streamChat(ChatRequest(message = "hi")).toList()
        }

        assertEquals(410, (events.single() as AgentSseEvent.StreamError).httpCode)
    }

    private fun sseResponse(body: String): MockResponse =
        MockResponse()
            .setResponseCode(200)
            .setHeader("Content-Type", "text/event-stream")
            .setBody(body)
}
