package com.ptit.lavitree.ui.screens.handbook

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.MenuBook
import androidx.compose.material.icons.filled.Search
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
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.ptit.lavitree.data.model.DiseaseSummaryDto
import com.ptit.lavitree.ui.components.CardListSkeleton
import com.ptit.lavitree.ui.components.EmptyStateView
import com.ptit.lavitree.ui.components.ErrorStateView
import com.ptit.lavitree.ui.components.FormatUtils
import com.ptit.lavitree.ui.theme.LocalLavitreeStatusColors
import com.ptit.lavitree.viewmodel.HandbookViewModel

/**
 * Sổ tay Bệnh học (M-07): 14 loài cây / 40 mục (38 lớp AI + 2 lớp sổ tay bổ trợ, gồm cả lớp cây khỏe).
 * Tuyệt đối không lộ mã lớp `___` ra giao diện.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HandbookListScreen(
    handbookViewModel: HandbookViewModel,
    onSelectDisease: (classCode: String) -> Unit
) {
    val state by handbookViewModel.listState.collectAsState()
    val filtered = state.filteredDiseases

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text("Sổ tay Bệnh học", style = MaterialTheme.typography.titleLarge)
                        Text(
                            text = "${state.plantNames.size} loài cây • ${state.allDiseases.size} mục tra cứu",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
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
            // Ô tìm kiếm + bộ lọc loài cây
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = state.searchQuery,
                    onValueChange = { handbookViewModel.onSearchQueryChanged(it) },
                    placeholder = { Text("Tìm tên bệnh, cây trồng hoặc tác nhân...") },
                    leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                    trailingIcon = {
                        if (state.searchQuery.isNotEmpty()) {
                            IconButton(onClick = { handbookViewModel.onSearchQueryChanged("") }) {
                                Icon(Icons.Default.Close, contentDescription = "Xóa từ khóa")
                            }
                        }
                    },
                    singleLine = true,
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth()
                )

                if (state.plantNames.isNotEmpty()) {
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        item {
                            FilterChip(
                                selected = state.selectedPlant == null,
                                onClick = { handbookViewModel.onPlantSelected(null) },
                                label = { Text("Tất cả (${state.allDiseases.size})") }
                            )
                        }
                        items(state.plantNames) { plant ->
                            FilterChip(
                                selected = state.selectedPlant == plant,
                                onClick = {
                                    handbookViewModel.onPlantSelected(
                                        if (state.selectedPlant == plant) null else plant
                                    )
                                },
                                label = { Text(plant) }
                            )
                        }
                    }
                }
            }

            when {
                state.isLoading -> {
                    CardListSkeleton(
                        count = 5,
                        modifier = Modifier.padding(horizontal = 16.dp)
                    )
                }
                !state.errorMessage.isNullOrBlank() -> {
                    ErrorStateView(
                        message = state.errorMessage!!,
                        onRetry = { handbookViewModel.loadDiseases() },
                        modifier = Modifier.padding(16.dp)
                    )
                }
                filtered.isEmpty() -> {
                    EmptyStateView(
                        title = "Không tìm thấy mục phù hợp",
                        description = "Hãy thử từ khóa ngắn hơn hoặc chọn lại bộ lọc loài cây.",
                        actionLabel = "Xóa bộ lọc",
                        onAction = {
                            handbookViewModel.onPlantSelected(null)
                            handbookViewModel.onSearchQueryChanged("")
                        },
                        showMascot = true
                    )
                }
                else -> {
                    LazyColumn(
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        items(filtered, key = { it.classCode ?: it.id.toString() }) { disease ->
                            HandbookDiseaseCard(
                                disease = disease,
                                onClick = {
                                    disease.classCode?.takeIf { it.isNotBlank() }?.let(onSelectDisease)
                                }
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun HandbookDiseaseCard(
    disease: DiseaseSummaryDto,
    onClick: () -> Unit
) {
    val statusColors = LocalLavitreeStatusColors.current
    val cleanTitle = FormatUtils.cleanDatasetCodes(disease.commonNameVi, disease.classCode)
        .ifBlank { FormatUtils.friendlyNameFromClassCode(disease.classCode) }
    val cleanPlant = disease.plantName?.takeIf { it.isNotBlank() } ?: "Cây trồng"
    val hasEditorial = disease.handbookStatus.equals("PUBLISHED", ignoreCase = true)

    Card(
        onClick = onClick,
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Surface(
                        color = MaterialTheme.colorScheme.primaryContainer,
                        shape = RoundedCornerShape(9999.dp)
                    ) {
                        Text(
                            text = cleanPlant,
                            style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                            color = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 2.dp)
                        )
                    }
                    if (!disease.pathogenType.isNullOrBlank()) {
                        Surface(
                            color = MaterialTheme.colorScheme.surfaceVariant,
                            shape = RoundedCornerShape(9999.dp)
                        ) {
                            Text(
                                text = disease.pathogenType,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
                            )
                        }
                    }
                    if (hasEditorial) {
                        Surface(
                            color = statusColors.statusOkBg,
                            shape = RoundedCornerShape(9999.dp)
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(
                                    imageVector = Icons.Default.CheckCircle,
                                    contentDescription = null,
                                    tint = statusColors.statusOk,
                                    modifier = Modifier.size(12.dp)
                                )
                                Spacer(modifier = Modifier.width(3.dp))
                                Text(
                                    text = "Cẩm nang",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = statusColors.statusOk
                                )
                            }
                        }
                    }
                }

                Text(
                    text = cleanTitle,
                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )

                if (!disease.pathogenName.isNullOrBlank()) {
                    Text(
                        text = "Tác nhân: ${disease.pathogenName}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                if (disease.approvedKnowledgeCount > 0) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            imageVector = Icons.Default.MenuBook,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.size(14.dp)
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text(
                            text = "${disease.approvedKnowledgeCount} tài liệu khuyến nông đã duyệt",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
            Spacer(modifier = Modifier.width(8.dp))
            Icon(
                imageVector = Icons.Default.ChevronRight,
                contentDescription = "Xem chi tiết",
                tint = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}
