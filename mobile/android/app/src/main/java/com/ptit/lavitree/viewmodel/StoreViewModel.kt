package com.ptit.lavitree.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken
import com.ptit.lavitree.data.local.CartStorage
import com.ptit.lavitree.data.model.AppResult
import com.ptit.lavitree.data.model.CartItem
import com.ptit.lavitree.data.model.CreateOrderItemRequest
import com.ptit.lavitree.data.model.CreateOrderRequest
import com.ptit.lavitree.data.model.MedicineItemDto
import com.ptit.lavitree.data.model.OrderResponseDto
import com.ptit.lavitree.data.repository.AuthRepository
import com.ptit.lavitree.data.repository.ProductDetailBundle
import com.ptit.lavitree.data.repository.StoreRepository
import com.ptit.lavitree.ui.components.FormatUtils
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class StoreListUiState(
    val allProducts: List<MedicineItemDto> = emptyList(),
    val searchQuery: String = "",
    val selectedType: String = "ALL", // ALL | Sinh học | Hóa học | Vật tư canh tác
    val onlyShortPhi: Boolean = false, // PHI <= 3 ngày
    val onlyRainResistant: Boolean = false,
    val onlyInStock: Boolean = false,
    val activeDiseaseCode: String? = null,
    val activeDiseaseName: String? = null,
    val isLoading: Boolean = false,
    val errorMessage: String? = null
) {
    val filteredProducts: List<MedicineItemDto>
        get() {
            val q = searchQuery.trim().lowercase()
            return allProducts.filter { item ->
                val matchesQuery = q.isEmpty() ||
                    item.name.lowercase().contains(q) ||
                    (item.activeIngredient?.lowercase()?.contains(q) == true)
                val matchesType = selectedType == "ALL" ||
                    item.medicineType.equals(selectedType, ignoreCase = true)
                val matchesPhi = !onlyShortPhi || (item.phiDays != null && item.phiDays <= 3)
                val matchesRain = !onlyRainResistant || item.rainResistant
                val matchesStock = !onlyInStock || item.canPurchase
                matchesQuery && matchesType && matchesPhi && matchesRain && matchesStock
            }
        }
}

data class ProductDetailUiState(
    val productId: Int = 0,
    val bundle: ProductDetailBundle? = null,
    val isLoading: Boolean = false,
    val errorMessage: String? = null
)

data class CartAndOrdersUiState(
    val cartItems: List<CartItem> = emptyList(),
    val isSubmittingOrder: Boolean = false,
    val checkoutError: String? = null,
    val lastCreatedOrder: OrderResponseDto? = null,
    val orders: List<OrderResponseDto> = emptyList(),
    val isLoadingOrders: Boolean = false,
    val ordersError: String? = null,
    val cancellingOrderId: String? = null,
    val orderActionMessage: String? = null
) {
    val totalItemCount: Int get() = cartItems.sumOf { it.quantity }
    val estimatedTotal: Double get() = cartItems.sumOf { it.lineTotal }
}

class StoreViewModel(
    private val storeRepository: StoreRepository,
    private val cartStorage: CartStorage,
    private val authRepository: AuthRepository,
    private val gson: Gson = Gson()
) : ViewModel() {

    private val _listState = MutableStateFlow(StoreListUiState())
    val listState: StateFlow<StoreListUiState> = _listState.asStateFlow()

    private val _detailState = MutableStateFlow(ProductDetailUiState())
    val detailState: StateFlow<ProductDetailUiState> = _detailState.asStateFlow()

    private val _cartOrdersState = MutableStateFlow(CartAndOrdersUiState())
    val cartOrdersState: StateFlow<CartAndOrdersUiState> = _cartOrdersState.asStateFlow()

    private var currentOwnerKey: String = "guest"
    private val cartListType = object : TypeToken<List<CartItem>>() {}.type

    init {
        viewModelScope.launch {
            authRepository.session.collect { session ->
                val newOwner = if (session != null && !session.isExpired()) session.user.id else "guest"
                currentOwnerKey = newOwner
                val saved = loadCartFor(newOwner)
                _cartOrdersState.update {
                    it.copy(
                        cartItems = saved,
                        orders = if (newOwner == "guest") emptyList() else it.orders,
                        checkoutError = null,
                        ordersError = null
                    )
                }
            }
        }
        loadProducts()
    }

    fun loadProducts(diseaseCode: String? = _listState.value.activeDiseaseCode, diseaseName: String? = _listState.value.activeDiseaseName) {
        viewModelScope.launch {
            _listState.update {
                it.copy(
                    activeDiseaseCode = diseaseCode,
                    activeDiseaseName = diseaseName,
                    isLoading = true,
                    errorMessage = null
                )
            }
            when (val res = storeRepository.searchMedicines(diseaseCode = diseaseCode)) {
                is AppResult.Success -> {
                    _listState.update {
                        it.copy(allProducts = res.data, isLoading = false, errorMessage = null)
                    }
                }
                is AppResult.Error -> {
                    _listState.update { it.copy(isLoading = false, errorMessage = res.message) }
                }
            }
        }
    }

    fun clearDiseaseFilter() {
        loadProducts(diseaseCode = null, diseaseName = null)
    }

    fun onSearchChanged(query: String) {
        _listState.update { it.copy(searchQuery = query) }
    }

    fun onTypeFilterChanged(type: String) {
        _listState.update { it.copy(selectedType = type) }
    }

    fun toggleShortPhi() {
        _listState.update { it.copy(onlyShortPhi = !it.onlyShortPhi) }
    }

    fun toggleRainResistant() {
        _listState.update { it.copy(onlyRainResistant = !it.onlyRainResistant) }
    }

    fun toggleOnlyInStock() {
        _listState.update { it.copy(onlyInStock = !it.onlyInStock) }
    }

    fun loadProductDetail(productId: Int) {
        if (productId <= 0) return
        viewModelScope.launch {
            _detailState.value = ProductDetailUiState(productId = productId, isLoading = true)
            when (val res = storeRepository.getProductDetailBundle(productId)) {
                is AppResult.Success -> {
                    _detailState.value = ProductDetailUiState(
                        productId = productId,
                        bundle = res.data,
                        isLoading = false
                    )
                }
                is AppResult.Error -> {
                    _detailState.value = ProductDetailUiState(
                        productId = productId,
                        isLoading = false,
                        errorMessage = res.message
                    )
                }
            }
        }
    }

    // ======================== GIỎ HÀNG ========================

    fun addToCart(product: MedicineItemDto) {
        if (!product.canPurchase) return
        addOrIncrementCart(
            CartItem(
                productId = product.id,
                name = product.name,
                unit = product.unit ?: "Chai",
                price = product.price,
                imageUrl = product.imageUrl,
                stockQuantity = product.stockQuantity,
                quantity = 1
            )
        )
    }

    fun addToCart(item: CartItem) {
        addOrIncrementCart(item)
    }

    private fun addOrIncrementCart(newItem: CartItem) {
        val current = _cartOrdersState.value.cartItems.toMutableList()
        val idx = current.indexOfFirst { it.productId == newItem.productId }
        if (idx >= 0) {
            val existing = current[idx]
            val maxQty = existing.stockQuantity.coerceIn(1, 100)
            val nextQty = (existing.quantity + newItem.quantity).coerceAtMost(maxQty)
            current[idx] = existing.copy(quantity = nextQty)
        } else {
            current.add(newItem.copy(quantity = newItem.quantity.coerceIn(1, newItem.stockQuantity.coerceIn(1, 100))))
        }
        persistCart(current)
    }

    fun updateCartQuantity(productId: Int, delta: Int) {
        val current = _cartOrdersState.value.cartItems.toMutableList()
        val idx = current.indexOfFirst { it.productId == productId }
        if (idx < 0) return
        val item = current[idx]
        val next = item.quantity + delta
        if (next <= 0) {
            current.removeAt(idx)
        } else {
            val maxQty = item.stockQuantity.coerceIn(1, 100)
            current[idx] = item.copy(quantity = next.coerceAtMost(maxQty))
        }
        persistCart(current)
    }

    fun removeFromCart(productId: Int) {
        val updated = _cartOrdersState.value.cartItems.filterNot { it.productId == productId }
        persistCart(updated)
    }

    fun clearCheckoutFeedback() {
        _cartOrdersState.update { it.copy(checkoutError = null, lastCreatedOrder = null) }
    }

    fun submitCodOrder(
        receiverName: String,
        phoneNumber: String,
        shippingAddress: String,
        notes: String,
        onOrderCreated: (OrderResponseDto) -> Unit
    ) {
        // NIT-203: Core chưa có idempotency cho POST /orders, bấm 2 lần sẽ tạo 2 đơn thật
        if (_cartOrdersState.value.isSubmittingOrder) return

        val items = _cartOrdersState.value.cartItems
        val cleanName = receiverName.trim()
        val cleanPhone = phoneNumber.trim()
        val cleanAddress = shippingAddress.trim()
        val cleanNotes = notes.trim()

        val validationError = when {
            items.isEmpty() -> "Giỏ hàng đang trống."
            cleanName.length < 2 -> "Họ và tên người nhận tối thiểu 2 ký tự."
            !FormatUtils.isValidVietnamesePhone(cleanPhone) ->
                "Số di động Việt Nam gồm 10 chữ số, bắt đầu bằng 03, 05, 07, 08 hoặc 09."
            cleanAddress.length < 5 -> "Địa chỉ giao hàng tối thiểu 5 ký tự (Thôn/Xã, Huyện, Tỉnh)."
            cleanNotes.length > 300 -> "Ghi chú tối đa 300 ký tự."
            else -> null
        }

        if (validationError != null) {
            _cartOrdersState.update { it.copy(checkoutError = validationError) }
            return
        }

        val request = CreateOrderRequest(
            items = items.map { CreateOrderItemRequest(productId = it.productId, quantity = it.quantity) },
            receiverName = cleanName,
            phoneNumber = cleanPhone,
            shippingAddress = cleanAddress,
            notes = cleanNotes.takeIf { it.isNotEmpty() },
            paymentMethod = "COD"
        )

        // Khóa đồng bộ trước khi launch để chặn cả lời gọi thứ hai trong cùng frame
        _cartOrdersState.update { it.copy(isSubmittingOrder = true, checkoutError = null) }
        viewModelScope.launch {
            when (val res = storeRepository.createOrder(request)) {
                is AppResult.Success -> {
                    persistCart(emptyList())
                    _cartOrdersState.update {
                        it.copy(
                            isSubmittingOrder = false,
                            checkoutError = null,
                            lastCreatedOrder = res.data
                        )
                    }
                    loadMyOrders()
                    onOrderCreated(res.data)
                }
                is AppResult.Error -> {
                    _cartOrdersState.update {
                        it.copy(isSubmittingOrder = false, checkoutError = res.message)
                    }
                }
            }
        }
    }

    // ======================== ĐƠN HÀNG CỦA TÔI ========================

    fun loadMyOrders() {
        if (!authRepository.isLoggedIn()) return
        viewModelScope.launch {
            _cartOrdersState.update {
                it.copy(isLoadingOrders = true, ordersError = null, orderActionMessage = null)
            }
            when (val res = storeRepository.getMyOrders()) {
                is AppResult.Success -> {
                    _cartOrdersState.update {
                        it.copy(orders = res.data, isLoadingOrders = false, ordersError = null)
                    }
                }
                is AppResult.Error -> {
                    _cartOrdersState.update {
                        it.copy(isLoadingOrders = false, ordersError = res.message)
                    }
                }
            }
        }
    }

    fun cancelOrder(orderId: String) {
        if (!authRepository.isLoggedIn()) return
        viewModelScope.launch {
            _cartOrdersState.update {
                it.copy(cancellingOrderId = orderId, ordersError = null, orderActionMessage = null)
            }
            when (val res = storeRepository.cancelOrder(orderId)) {
                is AppResult.Success -> {
                    _cartOrdersState.update { st ->
                        st.copy(
                            cancellingOrderId = null,
                            orderActionMessage = "Đã hủy đơn hàng ${res.data.orderId}.",
                            orders = st.orders.map { existing ->
                                if (existing.orderId == orderId) res.data else existing
                            }
                        )
                    }
                }
                is AppResult.Error -> {
                    _cartOrdersState.update {
                        it.copy(cancellingOrderId = null, ordersError = res.message)
                    }
                    // Đồng bộ lại trạng thái mới nhất (ví dụ 409 do cửa hàng vừa xác nhận đơn)
                    if (res.httpCode == 409) {
                        loadMyOrders()
                    }
                }
            }
        }
    }

    private fun loadCartFor(ownerKey: String): List<CartItem> {
        val json = cartStorage.readCartJson(ownerKey) ?: return emptyList()
        return runCatching { gson.fromJson<List<CartItem>>(json, cartListType).orEmpty() }
            .getOrDefault(emptyList())
    }

    private fun persistCart(items: List<CartItem>) {
        cartStorage.writeCartJson(currentOwnerKey, gson.toJson(items))
        _cartOrdersState.update { it.copy(cartItems = items) }
    }

    class Factory(
        private val storeRepository: StoreRepository,
        private val cartStorage: CartStorage,
        private val authRepository: AuthRepository
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return StoreViewModel(storeRepository, cartStorage, authRepository) as T
        }
    }
}
