package com.ptit.lavitree

import com.ptit.lavitree.data.api.LavitreeApiService
import com.ptit.lavitree.data.local.CartStorage
import com.ptit.lavitree.data.local.TokenStorage
import com.ptit.lavitree.data.model.CartItem
import com.ptit.lavitree.data.repository.AuthRepository
import com.ptit.lavitree.data.repository.StoreRepository
import com.ptit.lavitree.viewmodel.StoreViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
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
import java.util.concurrent.atomic.AtomicInteger

/**
 * NIT-203: Core `POST /api/v1/orders` không có idempotency, nên bấm "Đặt hàng" 2 lần liên tiếp
 * mà ViewModel không chặn sẽ tạo 2 đơn COD thật.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class StoreViewModelSubmitOrderTest {

    private lateinit var server: MockWebServer
    private lateinit var viewModel: StoreViewModel
    private val createOrderCalls = AtomicInteger(0)

    @Volatile
    private var createOrderStatus = 201

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                if (request.method == "POST" && request.path == "/api/v1/orders") {
                    val n = createOrderCalls.incrementAndGet()
                    return MockResponse()
                        .setResponseCode(createOrderStatus)
                        .setBody("{\"order_id\":\"ORD-$n\",\"order_status\":\"PENDING\"}")
                        // Giữ đơn đầu "đang gửi" đủ lâu để lời gọi thứ hai chen vào
                        .setHeadersDelay(300, TimeUnit.MILLISECONDS)
                }
                return MockResponse().setBody("{\"items\":[]}")
            }
        }
        server.start()

        val api = Retrofit.Builder()
            .baseUrl(server.url("/"))
            .addConverterFactory(GsonConverterFactory.create())
            .build()
            .create(LavitreeApiService::class.java)
        val context = FakeContext()
        viewModel = StoreViewModel(
            storeRepository = StoreRepository(api),
            cartStorage = CartStorage(context),
            authRepository = AuthRepository(api, TokenStorage(context))
        )
        viewModel.addToCart(
            CartItem(
                productId = 1,
                name = "Chế phẩm sinh học",
                unit = "Gói",
                price = 50_000.0,
                imageUrl = null,
                stockQuantity = 10,
                quantity = 1
            )
        )
    }

    @After
    fun tearDown() {
        server.shutdown()
        Dispatchers.resetMain()
    }

    @Test
    fun submitTwiceInSameFrame_createsOnlyOneOrder() = runBlocking {
        submit()
        assertTrue("Phải khóa đồng bộ ngay sau lời gọi đầu", viewModel.cartOrdersState.value.isSubmittingOrder)
        submit()

        val done = withTimeout(10_000) { viewModel.cartOrdersState.first { it.lastCreatedOrder != null } }
        Thread.sleep(600) // đủ thời gian cho đơn thứ hai (nếu có) tới server

        assertEquals("POST /api/v1/orders chỉ được gọi 1 lần", 1, createOrderCalls.get())
        assertFalse(done.isSubmittingOrder)
        assertTrue(viewModel.cartOrdersState.value.cartItems.isEmpty())
    }

    @Test
    fun submitAfterServerError_isAllowedAgain() = runBlocking {
        // Khóa phải mở lại khi đơn đầu thất bại, nếu không người dùng kẹt vĩnh viễn
        createOrderStatus = 500
        submit()
        withTimeout(10_000) { viewModel.cartOrdersState.first { it.checkoutError != null } }

        createOrderStatus = 201
        submit()
        val done = withTimeout(10_000) { viewModel.cartOrdersState.first { it.lastCreatedOrder != null } }

        assertNotNull(done.lastCreatedOrder)
        assertEquals(2, createOrderCalls.get())
    }

    @Test
    fun invalidForm_doesNotLockSubmitting() {
        viewModel.submitCodOrder("A", "123", "x", "") { }

        assertFalse(viewModel.cartOrdersState.value.isSubmittingOrder)
        assertNotNull(viewModel.cartOrdersState.value.checkoutError)
        assertEquals(0, createOrderCalls.get())
    }

    private fun submit() = viewModel.submitCodOrder(
        receiverName = "Nguyễn Văn Test",
        phoneNumber = "0912345678",
        shippingAddress = "Thôn 1, Xã Test, Hà Nội",
        notes = ""
    ) { }
}
