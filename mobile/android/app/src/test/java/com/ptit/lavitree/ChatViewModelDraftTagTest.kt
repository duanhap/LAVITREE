package com.ptit.lavitree

import com.google.gson.Gson
import com.ptit.lavitree.data.api.AgentSseClient
import com.ptit.lavitree.data.api.LavitreeApiService
import com.ptit.lavitree.data.local.TokenStorage
import com.ptit.lavitree.data.model.ChatAnswerFormatting
import com.ptit.lavitree.data.model.ChatMessageItem
import com.ptit.lavitree.data.repository.AuthRepository
import com.ptit.lavitree.data.repository.ChatRepository
import com.ptit.lavitree.data.repository.DiagnosisRepository
import com.ptit.lavitree.viewmodel.ChatViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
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
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.util.concurrent.TimeUnit

/**
 * Nhãn nội bộ `[DRAFT_RECOMMENDATION]` (agent-service gắn ở đầu câu trả lời) không được hiện cho
 * nông dân ở bất kỳ trạng thái nào: đang stream, bị ngắt, bấm dừng hay đã xong. Ý nghĩa "đề xuất
 * nháp" vẫn phải tới người dùng qua `isDraft` (banner trong bong bóng chat).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ChatViewModelDraftTagTest {

    private lateinit var server: MockWebServer
    private lateinit var viewModel: ChatViewModel

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        server = MockWebServer().apply { start() }
        val api = Retrofit.Builder()
            .baseUrl(server.url("/"))
            .addConverterFactory(GsonConverterFactory.create())
            .build()
            .create(LavitreeApiService::class.java)
        viewModel = ChatViewModel(
            chatRepository = ChatRepository(AgentSseClient(server.url("/").toString(), OkHttpClient()), api),
            diagnosisRepository = DiagnosisRepository(api),
            authRepository = AuthRepository(api, TokenStorage(FakeContext()))
        )
    }

    @After
    fun tearDown() {
        server.shutdown()
        Dispatchers.resetMain()
    }

    @Test
    fun interruptedStream_hidesTagAndKeepsDraftNotice() = runBlocking {
        enqueue(deltas("[DRAFT_RECOMMENDATION] ", "Chào bạn, ", "cà chua bị mốc sương."))

        val (last, seen) = sendAndAwaitEnd()

        assertEquals("Chào bạn, cà chua bị mốc sương.", last.text)
        assertTrue("Câu trả lời dở dang vẫn phải có banner đề xuất nháp", last.isDraft)
        assertNotNull(last.interruptedError)
        assertNoTag(seen)
    }

    @Test
    fun tagSplitAcrossTokens_isNeverShown() = runBlocking {
        enqueue(deltas("[DRA", "FT_RECOMM", "ENDATION]", " Chào", " bạn."))

        val (last, seen) = sendAndAwaitEnd()

        assertEquals("Chào bạn.", last.text)
        assertTrue(last.isDraft)
        assertNoTag(seen)
    }

    @Test
    fun streamCutInsideTag_showsNothingInsteadOfHalfTag() = runBlocking {
        enqueue(deltas("[DRAFT_RECO"))

        val (last, seen) = sendAndAwaitEnd()

        assertEquals("", last.text)
        assertFalse("Chưa có nội dung thì không hiện banner", last.isDraft)
        assertNoTag(seen)
    }

    @Test
    fun stoppedByUser_hidesTag() = runBlocking {
        val firstPart = deltas("[DRAFT_RECOMMENDATION] ", "Chào bạn")
        server.enqueue(
            MockResponse()
                .setHeader("Content-Type", "text/event-stream")
                .setBody(firstPart + deltas(" phần sau không kịp tới"))
                .throttleBody(firstPart.toByteArray().size.toLong(), 5, TimeUnit.SECONDS)
        )
        viewModel.sendQuickQuestion("Cà chua bị gì?")
        val streaming = withTimeout(10_000) {
            viewModel.uiState.first { it.messages.lastOrNull()?.text?.endsWith("Chào bạn") == true }
        }.messages.last()
        assertTrue(streaming.isStreaming)
        assertEquals("Chào bạn", streaming.text)

        viewModel.stopStreaming()

        val stopped = viewModel.uiState.value.messages.last()
        assertEquals("Chào bạn", stopped.text)
        assertTrue(stopped.isDraft)
        assertFalse(stopped.isStreaming)
    }

    @Test
    fun finalAnswer_hidesTagAndKeepsDraftNotice() = runBlocking {
        enqueue(
            deltas("[DRAFT_RECOMMENDATION] ", "Chào") +
                "event: final_answer\ndata: {\"answer\":\"[DRAFT_RECOMMENDATION] Chào bạn.\"}\n\n"
        )

        val (last, seen) = sendAndAwaitEnd()

        assertEquals("Chào bạn.", last.text)
        assertTrue(last.isDraft)
        assertNoTag(seen)
    }

    @Test
    fun answerWithoutTag_isUntouched() = runBlocking {
        enqueue(deltas("Xem [tài liệu](https://example.com), ", "liều [50g]."))

        val (last, _) = sendAndAwaitEnd()

        assertEquals("Xem [tài liệu](https://example.com), liều [50g].", last.text)
        assertFalse(last.isDraft)
    }

    @Test
    fun reopenedMessage_hidesTag() {
        // openSession() dùng đúng hàm này cho tin nhắn đã lưu
        assertEquals(
            true to "Chào bạn.",
            ChatAnswerFormatting.extractDraftTag("[DRAFT_RECOMMENDATION] Chào bạn.")
        )
        assertEquals(false to "Chào bạn.", ChatAnswerFormatting.extractDraftTag("Chào bạn."))
    }

    private fun deltas(vararg tokens: String): String = tokens.joinToString("") {
        "event: delta\ndata: ${Gson().toJson(mapOf("token" to it))}\n\n"
    }

    private fun enqueue(body: String) {
        server.enqueue(MockResponse().setHeader("Content-Type", "text/event-stream").setBody(body))
    }

    /** Gửi câu hỏi, chờ stream đóng; trả tin cuối và mọi nội dung từng xuất hiện trên UI. */
    private suspend fun sendAndAwaitEnd(): Pair<ChatMessageItem, List<String>> = withTimeout(10_000) {
        val seen = mutableListOf<String>()
        val watcher = launch(Dispatchers.Unconfined) {
            viewModel.uiState.collect { s -> s.messages.lastOrNull { !it.isUser }?.let { seen += it.text } }
        }
        viewModel.sendQuickQuestion("Cà chua bị gì?")
        val done = viewModel.uiState.first { s ->
            !s.isStreaming && s.messages.lastOrNull()?.let { !it.isUser && !it.isStreaming } == true
        }
        watcher.cancel()
        done.messages.last() to seen
    }

    private fun assertNoTag(seen: List<String>) {
        val leaked = seen.filter { it.contains("DRA") || it.contains("[") }
        assertTrue("Nhãn nội bộ lộ ra màn hình: $leaked", leaked.isEmpty())
    }
}
