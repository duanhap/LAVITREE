package com.ptit.lavitree.ui.screens.history

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.MedicalServices
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.ptit.lavitree.data.model.DiagnosisHistoryItemDto
import com.ptit.lavitree.data.model.resolveDiagnosisStatus
import com.ptit.lavitree.ui.components.CardListSkeleton
import com.ptit.lavitree.ui.components.EmptyStateView
import com.ptit.lavitree.ui.components.ErrorStateView
import com.ptit.lavitree.ui.components.FormatUtils
import com.ptit.lavitree.ui.components.ResultStatusBadge
import com.ptit.lavitree.ui.theme.LocalLavitreeStatusColors
import com.ptit.lavitree.viewmodel.HistoryViewModel

/**
 * Màn hình Lịch sử khám lá cá nhân (M-08 — `GET /api/v1/diagnose/history`, yêu cầu đăng nhập).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HistoryListScreen(
    historyViewModel: HistoryViewModel,
    isAuthenticated: Boolean,
    resolveMediaUrl: (String?) -> String?,
    onBack: () -> Unit,
    onNavigateToLogin: () -> Unit,
    onNavigateToScan: () -> Unit,
    onSelectRecord: (diagnosisId: String) -> Unit
) {
    val state by historyViewModel.listState.collectAsState()

    LaunchedEffect(isAuthenticated) {
        if (isAuthenticated) {
            historyViewModel.loadFirstPage()
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("Lịch sử khám lá", style = MaterialTheme.typography.titleLarge) },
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
                title = "Đăng nhập để xem lịch sử khám lá",
                description = "Các ca khám khi đã đăng nhập sẽ được lưu lại để bạn dễ theo dõi quá trình phục hồi của vườn.",
                actionLabel = "Đăng nhập ngay",
                onAction = onNavigateToLogin,
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
            )
            return@Scaffold
        }

        when {
            state.isLoading -> {
                CardListSkeleton(
                    count = 4,
                    modifier = Modifier
                        .padding(padding)
                        .padding(16.dp)
                )
            }
            !state.errorMessage.isNullOrBlank() && state.items.isEmpty() -> {
                ErrorStateView(
                    message = state.errorMessage!!,
                    onRetry = { historyViewModel.loadFirstPage() },
                    modifier = Modifier
                        .padding(padding)
                        .padding(16.dp)
                )
            }
            state.items.isEmpty() -> {
                EmptyStateView(
                    title = "Chưa có lần khám lá nào",
                    description = "Chụp ảnh lá cây đầu tiên để Lavitree chẩn đoán và lưu vào sổ theo dõi của bạn.",
                    actionLabel = "Khám lá ngay",
                    onAction = onNavigateToScan,
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(padding)
                )
            }
            else -> {
                LazyColumn(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(padding),
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    items(state.items, key = { it.id ?: it.hashCode().toString() }) { item ->
                        HistoryItemCard(
                            item = item,
                            imageUrl = resolveMediaUrl(item.originalImageUrl),
                            onClick = { item.id?.takeIf { it.isNotBlank() }?.let(onSelectRecord) }
                        )
                    }
                    if (state.hasMore) {
                        item {
                            OutlinedButton(
                                onClick = { historyViewModel.loadNextPage() },
                                enabled = !state.isLoadingMore,
                                shape = RoundedCornerShape(8.dp),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 48.dp)
                            ) {
                                if (state.isLoadingMore) {
                                    CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                                } else {
                                    Text("Tải thêm (${state.items.size}/${state.totalRecords})")
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun HistoryItemCard(
    item: DiagnosisHistoryItemDto,
    imageUrl: String?,
    onClick: () -> Unit
) {
    val statusColors = LocalLavitreeStatusColors.current
    val status = resolveDiagnosisStatus(
        isOod = false,
        isUncertain = item.isUncertain,
        confusionGroup = item.confusionGroup
    )
    val cleanDisease = FormatUtils.cleanDatasetCodes(item.diseaseName, item.classCode)
        .ifBlank { FormatUtils.friendlyNameFromClassCode(item.classCode) }

    Card(
        onClick = onClick,
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            if (imageUrl != null) {
                AsyncImage(
                    model = imageUrl,
                    contentDescription = cleanDisease,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .size(72.dp)
                        .clip(RoundedCornerShape(10.dp))
                )
                Spacer(modifier = Modifier.width(12.dp))
            }
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Text(
                    text = cleanDisease,
                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = "${item.plantName ?: "Cây trồng"} • ${FormatUtils.formatConfidencePercent(item.confidence)}",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                val dateText = FormatUtils.formatDateTimeVi(item.createdAt)
                if (dateText.isNotBlank()) {
                    Text(
                        text = dateText,
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                ResultStatusBadge(status = status)
                if (item.requiresExpert) {
                    Surface(
                        color = statusColors.infoBg,
                        shape = RoundedCornerShape(9999.dp)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = Icons.Default.MedicalServices,
                                contentDescription = null,
                                tint = statusColors.info,
                                modifier = Modifier.size(12.dp)
                            )
                            Spacer(modifier = Modifier.width(4.dp))
                            Text(
                                text = "Đã gửi chuyên gia",
                                style = MaterialTheme.typography.labelSmall,
                                color = statusColors.info
                            )
                        }
                    }
                }
            }
            Icon(
                imageVector = Icons.Default.ChevronRight,
                contentDescription = "Xem chi tiết",
                tint = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}
