package com.ptit.lavitree

import com.ptit.lavitree.data.api.AuthInterceptor
import com.ptit.lavitree.data.local.SessionTokenStore
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger

/**
 * Kiểm thử an toàn xác thực của `AuthInterceptor` (TASK-10 Mục 2):
 * 1. Chỉ gắn JWT khi scheme + host + port trùng `API_BASE_URL`.
 * 2. Không gửi JWT sang host/port khác kể cả khi bị 302 redirect.
 * 3. `401` của `/api/v1/auth/login` KHÔNG xóa token và KHÔNG báo hết phiên.
 * 4. `401` chỉ xóa phiên khi request mang đúng token đang lưu (chống race phản hồi trễ).
 */
class AuthInterceptorTest {

    private lateinit var apiServer: MockWebServer
    private lateinit var externalServer: MockWebServer

    private class InMemoryTokenStore(
        @Volatile var token: String? = null
    ) : SessionTokenStore {
        override fun getCurrentToken(): String? = token

        override fun clearIfTokenMatches(expectedToken: String): Boolean {
            if (token != null && token == expectedToken) {
                token = null
                return true
            }
            return false
        }
    }

    @Before
    fun setUp() {
        apiServer = MockWebServer().apply { start() }
        externalServer = MockWebServer().apply { start() }
    }

    @After
    fun tearDown() {
        apiServer.shutdown()
        externalServer.shutdown()
    }

    @Test
    fun `attaches Bearer token only for matching API_BASE_URL origin`() {
        val store = InMemoryTokenStore(token = "jwt-secret-token")
        val expiredCalls = AtomicInteger(0)
        val client = OkHttpClient.Builder()
            .addNetworkInterceptor(
                AuthInterceptor(
                    apiBaseUrl = apiServer.url("/").toString(),
                    tokenStore = store,
                    onSessionExpired = { expiredCalls.incrementAndGet() }
                )
            )
            .build()

        apiServer.enqueue(MockResponse().setResponseCode(200).setBody("{}"))
        val sameOriginReq = Request.Builder().url(apiServer.url("/api/v1/auth/me")).build()
        client.newCall(sameOriginReq).execute().close()

        val recordedApi = apiServer.takeRequest()
        assertEquals("Bearer jwt-secret-token", recordedApi.getHeader("Authorization"))

        // Gửi tới host/port khác (ví dụ ảnh ngoài hoặc dịch vụ bên thứ ba) -> tuyệt đối không gửi JWT
        externalServer.enqueue(MockResponse().setResponseCode(200).setBody("img"))
        val externalReq = Request.Builder().url(externalServer.url("/images/leaf.jpg")).build()
        client.newCall(externalReq).execute().close()

        val recordedExternal = externalServer.takeRequest()
        assertNull(recordedExternal.getHeader("Authorization"))
        assertEquals(0, expiredCalls.get())
    }

    @Test
    fun `does not leak JWT when API redirects to another origin`() {
        val store = InMemoryTokenStore(token = "jwt-secret-token")
        val client = OkHttpClient.Builder()
            .addNetworkInterceptor(
                AuthInterceptor(
                    apiBaseUrl = apiServer.url("/").toString(),
                    tokenStore = store
                )
            )
            .build()

        val redirectTarget = externalServer.url("/public/photo.jpg").toString()
        apiServer.enqueue(
            MockResponse()
                .setResponseCode(302)
                .addHeader("Location", redirectTarget)
        )
        externalServer.enqueue(MockResponse().setResponseCode(200).setBody("ok"))

        val req = Request.Builder().url(apiServer.url("/api/v1/diagnose/image")).build()
        client.newCall(req).execute().close()

        val firstHop = apiServer.takeRequest()
        val secondHop = externalServer.takeRequest()
        assertEquals("Bearer jwt-secret-token", firstHop.getHeader("Authorization"))
        assertNull("JWT must NOT be sent to redirect target on different port/host", secondHop.getHeader("Authorization"))
    }

    @Test
    fun `401 from auth login does not clear token or trigger session expired`() {
        val store = InMemoryTokenStore(token = "existing-session-token")
        val expiredCalls = AtomicInteger(0)
        val client = OkHttpClient.Builder()
            .addNetworkInterceptor(
                AuthInterceptor(
                    apiBaseUrl = apiServer.url("/").toString(),
                    tokenStore = store,
                    onSessionExpired = { expiredCalls.incrementAndGet() }
                )
            )
            .build()

        apiServer.enqueue(MockResponse().setResponseCode(401).setBody("""{"detail":"Sai mật khẩu"}"""))
        val loginReq = Request.Builder().url(apiServer.url("/api/v1/auth/login")).build()
        client.newCall(loginReq).execute().close()

        val recorded = apiServer.takeRequest()
        assertNull("Login request must not attach Bearer token", recorded.getHeader("Authorization"))
        assertEquals("existing-session-token", store.token)
        assertEquals(0, expiredCalls.get())
    }

    @Test
    fun `401 clears session only if sent token matches current token`() {
        val store = InMemoryTokenStore(token = "old-token")
        val expiredCalls = AtomicInteger(0)
        val client = OkHttpClient.Builder()
            .addNetworkInterceptor(
                AuthInterceptor(
                    apiBaseUrl = apiServer.url("/").toString(),
                    tokenStore = store,
                    onSessionExpired = { expiredCalls.incrementAndGet() }
                )
            )
            .build()

        // Ca 1: request mang đúng token hiện tại -> 401 -> xóa phiên & gọi onSessionExpired
        apiServer.enqueue(MockResponse().setResponseCode(401))
        client.newCall(Request.Builder().url(apiServer.url("/api/v1/diagnose/history")).build()).execute().close()
        assertNull(store.token)
        assertEquals(1, expiredCalls.get())

        // Ca 2: người dùng vừa đăng nhập phiên mới ("new-token"), request cũ mang "old-token" bị 401 -> KHÔNG xóa "new-token"
        store.token = "new-token"
        apiServer.enqueue(MockResponse().setResponseCode(401))
        val staleReq = Request.Builder()
            .url(apiServer.url("/api/v1/diagnose/history"))
            .header("Authorization", "Bearer old-token")
            .build()
        client.newCall(staleReq).execute().close()

        assertEquals("new-token", store.token)
        assertEquals(1, expiredCalls.get())
    }
}
