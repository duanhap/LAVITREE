package com.ptit.lavitree.ui.screens.store

import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.ptit.lavitree.data.model.OrderResponseDto
import com.ptit.lavitree.ui.components.CardListSkeleton
import com.ptit.lavitree.ui.components.EmptyStateView
import com.ptit.lavitree.ui.components.ErrorStateView
import com.ptit.lavitree.ui.components.FormatUtils
import com.ptit.lavitree.ui.theme.LocalLavitreeStatusColors
import com.ptit.lavitree.viewmodel.StoreViewModel

/**
 * Màn hình "Đơn hàng của tôi" (M-10 — `GET /api/v1/orders` & `POST /api/v1/orders/{id}/cancel`).
 * Đọc đúng hợp đồng `order_id`, `total_price`, `order_status` (không phân biệt hoa thường cho `PENDING`).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OrdersScreen(
    storeViewModel: StoreViewModel,
    isAuthenticated: Boolean,
    onBack: () -> Unit,
    onNavigateToLogin: () -> Unit,
    onNavigateToStore: () -> Unit
) {
    val state by storeViewModel.cartOrdersState.collectAsState()
    val statusColors = LocalLavitreeStatusColors.current

    var pendingCancelOrderId by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(isAuthenticated) {
        if (isAuthenticated) {
            storeViewModel.loadMyOrders()
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("Đơn hàng của tôi", style = MaterialTheme.typography.titleLarge) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Quay lại")
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.surface
                )
            )
        }
    ) { padding ->
        if (!isAuthenticated) {
            EmptyStateView(
                title = "Đăng nhập để xem đơn hàng",
                description = "Theo dõi trạng thái đơn vật tư COD và quản lý đơn đặt mua của bạn.",
                actionLabel = "Đăng nhập ngay",
                onAction = onNavigateToLogin,
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
            )
            return@Scaffold
        }

        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
        ) {
            state.orderActionMessage?.let { msg ->
                Surface(
                    color = statusColors.statusOkBg,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = msg,
                        style = MaterialTheme.typography.bodyMedium,
                        color = statusColors.statusOk,
                        modifier = Modifier.padding(12.dp)
                    )
                }
            }

            if (!state.ordersError.isNullOrBlank() && state.orders.isNotEmpty()) {
                Surface(
                    color = statusColors.statusUncertainBg,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = state.ordersError!!,
                        style = MaterialTheme.typography.bodyMedium,
                        color = statusColors.statusUncertain,
                        modifier = Modifier.padding(12.dp)
                    )
                }
            }

            when {
                state.isLoadingOrders -> {
                    CardListSkeleton(count = 3, modifier = Modifier.padding(16.dp))
                }
                !state.ordersError.isNullOrBlank() && state.orders.isEmpty() -> {
                    ErrorStateView(
                        message = state.ordersError!!,
                        onRetry = { storeViewModel.loadMyOrders() },
                        modifier = Modifier.padding(16.dp)
                    )
                }
                state.orders.isEmpty() -> {
                    EmptyStateView(
                        title = "Bạn chưa có đơn hàng nào",
                        description = "Các đơn đặt mua vật tư nông nghiệp sẽ hiển thị tại đây.",
                        actionLabel = "Xem Cửa hàng vật tư",
                        onAction = onNavigateToStore,
                        modifier = Modifier.fillMaxSize()
                    )
                }
                else -> {
                    LazyColumn(
                        contentPadding = PaddingValues(16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        items(state.orders, key = { it.orderId }) { order ->
                            OrderCard(
                                order = order,
                                isCancelling = state.cancellingOrderId == order.orderId,
                                onRequestCancel = { pendingCancelOrderId = order.orderId }
                            )
                        }
                    }
                }
            }
        }
    }

    pendingCancelOrderId?.let { orderId ->
        AlertDialog(
            onDismissRequest = { pendingCancelOrderId = null },
            title = { Text("Hủy đơn hàng $orderId?") },
            text = {
                Text("Bạn có chắc muốn hủy đơn hàng này không? Tồn kho sẽ được hoàn lại ngay sau khi hủy.")
            },
            confirmButton = {
                Button(
                    onClick = {
                        pendingCancelOrderId = null
                        storeViewModel.cancelOrder(orderId)
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error)
                ) {
                    Text("Xác nhận hủy")
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingCancelOrderId = null }) {
                    Text("Giữ đơn")
                }
            }
        )
    }
}

@Composable
private fun OrderCard(
    order: OrderResponseDto,
    isCancelling: Boolean,
    onRequestCancel: () -> Unit
) {
    val statusColors = LocalLavitreeStatusColors.current
    val upperStatus = order.orderStatus.trim().uppercase()
    val (badgeFg, badgeBg) = when (upperStatus) {
        "COMPLETED" -> statusColors.statusOk to statusColors.statusOkBg
        "CANCELLED" -> statusColors.statusUncertain to statusColors.statusUncertainBg
        "CONFIRMED", "SHIPPING" -> statusColors.info to statusColors.infoBg
        else -> statusColors.statusConfusion to statusColors.statusConfusionBg
    }

    Card(
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = order.orderId,
                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
                )
                Surface(color = badgeBg, shape = RoundedCornerShape(9999.dp)) {
                    Text(
                        text = order.statusDisplayLabel(),
                        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                        color = badgeFg,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                    )
                }
            }

            val created = FormatUtils.formatDateTimeVi(order.createdAt)
            if (created.isNotBlank()) {
                Text(
                    text = "Đặt lúc: $created • Thanh toán: ${order.paymentMethod}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }

            HorizontalDivider(color = MaterialTheme.colorScheme.outline)

            order.items.orEmpty().forEach { item ->
                val lineTotal = if (item.totalPrice > 0) item.totalPrice else item.unitPrice * item.quantity
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = "${item.productName} × ${item.quantity}",
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.weight(1f)
                    )
                    Text(
                        text = FormatUtils.formatCurrencyVnd(lineTotal),
                        style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium)
                    )
                }
            }

            HorizontalDivider(color = MaterialTheme.colorScheme.outline)

            if (!order.shippingAddress.isNullOrBlank()) {
                Text(
                    text = "Giao tới: ${order.receiverName ?: ""} (${order.phoneNumber ?: ""}) — ${order.shippingAddress}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Tổng thanh toán", style = MaterialTheme.typography.bodyMedium)
                Text(
                    text = FormatUtils.formatCurrencyVnd(order.totalAmount),
                    style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold),
                    color = MaterialTheme.colorScheme.primary
                )
            }

            if (order.isPendingCancellable()) {
                Spacer(modifier = Modifier.height(4.dp))
                OutlinedButton(
                    onClick = onRequestCancel,
                    enabled = !isCancelling,
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error),
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 44.dp)
                ) {
                    if (isCancelling) {
                        CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                    } else {
                        Text("Hủy đơn hàng")
                    }
                }
            }
        }
    }
}
