package com.ptit.lavitree.ui.screens.store

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AddShoppingCart
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Eco
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.ReceiptLong
import androidx.compose.material.icons.filled.Science
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.ptit.lavitree.data.model.MedicineItemDto
import com.ptit.lavitree.data.model.UserDto
import com.ptit.lavitree.ui.components.CardListSkeleton
import com.ptit.lavitree.ui.components.EmptyStateView
import com.ptit.lavitree.ui.components.ErrorStateView
import com.ptit.lavitree.ui.components.FormatUtils
import com.ptit.lavitree.ui.theme.LocalLavitreeStatusColors
import com.ptit.lavitree.viewmodel.StoreViewModel

private val TYPE_FILTERS = listOf(
    "ALL" to "Tất cả",
    "Sinh học" to "Sinh học",
    "Hóa học" to "Hóa học",
    "Vật tư canh tác" to "Vật tư canh tác"
)

/**
 * Cửa hàng Vật tư Nông nghiệp (M-09 — `GET /api/v1/medicines/search`):
 * - Hiển thị rõ đơn vị tính `unit`, thời gian cách ly PHI, khả năng kháng mưa và liều theo cây `resolved_usage`.
 * - Bộ lọc theo loại vật tư, PHI ≤ 3 ngày, kháng mưa, chỉ hàng đang bán.
 * - Tích hợp Giỏ hàng & đặt COD + lối tắt tới "Đơn hàng của tôi".
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StoreListScreen(
    storeViewModel: StoreViewModel,
    currentUser: UserDto?,
    isAuthenticated: Boolean,
    resolveMediaUrl: (String?) -> String?,
    onOpenProductDetail: (productId: Int) -> Unit,
    onNavigateToOrders: () -> Unit,
    onNavigateToLogin: () -> Unit
) {
    val state by storeViewModel.listState.collectAsState()
    val cartState by storeViewModel.cartOrdersState.collectAsState()
    val filtered = state.filteredProducts

    var showCartSheet by rememberSaveable { mutableStateOf(false) }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("Cửa hàng vật tư", style = MaterialTheme.typography.titleLarge) },
                actions = {
                    if (isAuthenticated) {
                        IconButton(onClick = onNavigateToOrders) {
                            Icon(
                                imageVector = Icons.Default.ReceiptLong,
                                contentDescription = "Đơn hàng của tôi",
                                tint = MaterialTheme.colorScheme.primary
                            )
                        }
                    }
                    IconButton(onClick = { showCartSheet = true }) {
                        BadgedBox(
                            badge = {
                                if (cartState.totalItemCount > 0) {
                                    Badge {
                                        Text("${cartState.totalItemCount}")
                                    }
                                }
                            }
                        ) {
                            Icon(
                                imageVector = Icons.Default.ShoppingCart,
                                contentDescription = "Mở giỏ hàng",
                                tint = MaterialTheme.colorScheme.primary
                            )
                        }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.surface
                )
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = state.searchQuery,
                    onValueChange = { storeViewModel.onSearchChanged(it) },
                    placeholder = { Text("Tìm tên thuốc, hoạt chất hoặc vật tư...") },
                    leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                    trailingIcon = {
                        if (state.searchQuery.isNotEmpty()) {
                            IconButton(onClick = { storeViewModel.onSearchChanged("") }) {
                                Icon(Icons.Default.Close, contentDescription = "Xóa tìm kiếm")
                            }
                        }
                    },
                    singleLine = true,
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth()
                )

                if (!state.activeDiseaseCode.isNullOrBlank()) {
                    val diseaseLabel = state.activeDiseaseName
                        ?: FormatUtils.friendlyNameFromClassCode(state.activeDiseaseCode)
                    Surface(
                        color = MaterialTheme.colorScheme.primaryContainer,
                        shape = RoundedCornerShape(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "Đang lọc theo bệnh: $diseaseLabel",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.weight(1f)
                            )
                            TextButton(onClick = { storeViewModel.clearDiseaseFilter() }) {
                                Text("Bỏ lọc")
                            }
                        }
                    }
                }

                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(TYPE_FILTERS) { (code, label) ->
                        FilterChip(
                            selected = state.selectedType == code,
                            onClick = { storeViewModel.onTypeFilterChanged(code) },
                            label = { Text(label) }
                        )
                    }
                    item {
                        FilterChip(
                            selected = state.onlyShortPhi,
                            onClick = { storeViewModel.toggleShortPhi() },
                            label = { Text("PHI ≤ 3 ngày") }
                        )
                    }
                    item {
                        FilterChip(
                            selected = state.onlyRainResistant,
                            onClick = { storeViewModel.toggleRainResistant() },
                            label = { Text("Kháng mưa") }
                        )
                    }
                    item {
                        FilterChip(
                            selected = state.onlyInStock,
                            onClick = { storeViewModel.toggleOnlyInStock() },
                            label = { Text("Còn hàng") }
                        )
                    }
                }
            }

            when {
                state.isLoading -> {
                    CardListSkeleton(count = 4, modifier = Modifier.padding(horizontal = 16.dp))
                }
                !state.errorMessage.isNullOrBlank() -> {
                    ErrorStateView(
                        message = state.errorMessage!!,
                        onRetry = { storeViewModel.loadProducts() },
                        modifier = Modifier.padding(16.dp)
                    )
                }
                filtered.isEmpty() -> {
                    EmptyStateView(
                        title = "Không có vật tư phù hợp",
                        description = "Hãy thử bỏ bớt bộ lọc hoặc tìm bằng tên hoạt chất khác.",
                        actionLabel = "Xem toàn bộ vật tư",
                        onAction = {
                            storeViewModel.onSearchChanged("")
                            storeViewModel.onTypeFilterChanged("ALL")
                            if (state.onlyShortPhi) storeViewModel.toggleShortPhi()
                            if (state.onlyRainResistant) storeViewModel.toggleRainResistant()
                            if (state.onlyInStock) storeViewModel.toggleOnlyInStock()
                            if (state.activeDiseaseCode != null) storeViewModel.clearDiseaseFilter()
                        }
                    )
                }
                else -> {
                    LazyColumn(
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        items(filtered, key = { it.id }) { product ->
                            StoreProductCard(
                                product = product,
                                imageUrl = resolveMediaUrl(product.imageUrl),
                                onOpenDetail = { onOpenProductDetail(product.id) },
                                onAddToCart = { storeViewModel.addToCart(product) }
                            )
                        }
                    }
                }
            }
        }
    }

    if (showCartSheet) {
        CartCheckoutSheet(
            cartState = cartState,
            currentUser = currentUser,
            isAuthenticated = isAuthenticated,
            resolveMediaUrl = resolveMediaUrl,
            onDismiss = {
                storeViewModel.clearCheckoutFeedback()
                showCartSheet = false
            },
            onUpdateQty = { productId, delta -> storeViewModel.updateCartQuantity(productId, delta) },
            onRemoveItem = { productId -> storeViewModel.removeFromCart(productId) },
            onNavigateToLogin = {
                showCartSheet = false
                onNavigateToLogin()
            },
            onSubmitOrder = { name, phone, address, notes ->
                storeViewModel.submitCodOrder(
                    receiverName = name,
                    phoneNumber = phone,
                    shippingAddress = address,
                    notes = notes
                ) {
                    showCartSheet = false
                    onNavigateToOrders()
                }
            }
        )
    }
}

@Composable
private fun StoreProductCard(
    product: MedicineItemDto,
    imageUrl: String?,
    onOpenDetail: () -> Unit,
    onAddToCart: () -> Unit
) {
    val statusColors = LocalLavitreeStatusColors.current
    val isBio = product.medicineType.equals("Sinh học", ignoreCase = true)
    val isSupply = product.medicineType.equals("Vật tư canh tác", ignoreCase = true)
    val fallbackIcon = when {
        isSupply -> Icons.Default.Inventory2
        isBio -> Icons.Default.Eco
        else -> Icons.Default.Science
    }

    Card(
        onClick = onOpenDetail,
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(verticalAlignment = Alignment.Top) {
                Box(
                    modifier = Modifier
                        .size(76.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant),
                    contentAlignment = Alignment.Center
                ) {
                    if (imageUrl != null) {
                        AsyncImage(
                            model = imageUrl,
                            contentDescription = product.name,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize()
                        )
                    } else {
                        Icon(
                            imageVector = fallbackIcon,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(34.dp)
                        )
                    }
                }

                Spacer(modifier = Modifier.width(12.dp))

                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Text(
                        text = product.name,
                        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                    if (!product.activeIngredient.isNullOrBlank()) {
                        Text(
                            text = "Hoạt chất: ${product.activeIngredient}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                    }

                    val unitLabel = product.unit?.takeIf { it.isNotBlank() } ?: "Chai"
                    Text(
                        text = if (product.price > 0) {
                            "${FormatUtils.formatCurrencyVnd(product.price)} / $unitLabel"
                        } else {
                            "Vật tư tham khảo"
                        },
                        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                        color = MaterialTheme.colorScheme.primary
                    )

                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Surface(
                            color = if (isBio) statusColors.statusOkBg else MaterialTheme.colorScheme.surfaceVariant,
                            shape = RoundedCornerShape(9999.dp)
                        ) {
                            Text(
                                text = product.medicineType,
                                style = MaterialTheme.typography.labelSmall,
                                color = if (isBio) statusColors.statusOk else MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
                            )
                        }
                        if (product.phiDays != null) {
                            Surface(
                                color = statusColors.statusConfusionBg,
                                shape = RoundedCornerShape(9999.dp)
                            ) {
                                Text(
                                    text = "PHI ${product.phiDays} ngày",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = statusColors.statusConfusion,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
                                )
                            }
                        }
                        if (product.rainResistant) {
                            Surface(
                                color = statusColors.infoBg,
                                shape = RoundedCornerShape(9999.dp)
                            ) {
                                Text(
                                    text = "Kháng mưa",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = statusColors.info,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
                                )
                            }
                        }
                    }
                }
            }

            // Hiển thị liều phân giải theo cây/bệnh (`resolved_usage` TASK-32) nếu đang lọc theo bệnh
            val resolved = product.resolvedUsage
            val dosagePreview = resolved?.dosageInstruction?.takeIf { it.isNotBlank() }
                ?: resolved?.doseText?.takeIf { it.isNotBlank() }
                ?: product.dosageInstruction?.takeIf { it.isNotBlank() }

            if (!dosagePreview.isNullOrBlank()) {
                val scopePrefix = when (resolved?.scope?.uppercase()) {
                    "DISEASE" -> "Liều riêng theo bệnh: "
                    "PLANT" -> "Liều theo cây ${resolved.plantName.orEmpty()}: "
                    "PACKAGE" -> "Liều chung bao bì: "
                    else -> "Cách dùng: "
                }
                Text(
                    text = "$scopePrefix$dosagePreview",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }

            if (product.canPurchase) {
                Button(
                    onClick = onAddToCart,
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 44.dp)
                ) {
                    Icon(Icons.Default.AddShoppingCart, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Thêm vào giỏ hàng", fontWeight = FontWeight.SemiBold)
                }
            } else {
                Surface(
                    color = MaterialTheme.colorScheme.surfaceVariant,
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = if (product.availability.equals("NOT_SOLD", ignoreCase = true)) {
                            "Mặt hàng tham khảo — tìm mua tại đại lý địa phương"
                        } else {
                            "Tạm hết hàng trong kho"
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(10.dp)
                    )
                }
            }
        }
    }
}
