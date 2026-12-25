package com.ptit.lavitree.ui.screens.history

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Book
import androidx.compose.material.icons.filled.Forum
import androidx.compose.material.icons.filled.MedicalServices
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.ptit.lavitree.data.model.DiagnosisConstants
import com.ptit.lavitree.data.model.DiagnosisStatus
import com.ptit.lavitree.ui.components.CardListSkeleton
import com.ptit.lavitree.ui.components.ErrorStateView
import com.ptit.lavitree.ui.components.FormatUtils
import com.ptit.lavitree.ui.components.ImageCompareSlider
import com.ptit.lavitree.ui.components.MarkdownText
import com.ptit.lavitree.ui.components.ResultStatusBadge
import com.ptit.lavitree.ui.theme.LocalLavitreeStatusColors
import com.ptit.lavitree.viewmodel.HistoryViewModel

/**
 * Chi tiết một ca khám đã lưu (W-08 / M-08 — `GET /api/v1/diagnose/history/{id}`).
 * Hiển thị ảnh gốc ↔ Grad-CAM, ghi chú nông dân, kết luận Bác sĩ Cây trồng (nếu có), phác đồ IPM,
 * sản phẩm gợi ý và nút Hỏi Lavi / Xem trong Sổ tay / Nhờ chuyên gia.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HistoryDetailScreen(
    diagnosisId: String,
    historyViewModel: HistoryViewModel,
    resolveMediaUrl: (String?) -> String?,
    onBack: () -> Unit,
    onAskLavi: (classCode: String, diseaseName: String) -> Unit,
    onOpenHandbook: (classCode: String) -> Unit,
    onOpenProduct: (productId: Int) -> Unit
) {
    val state by historyViewModel.detailState.collectAsState()
    val statusColors = LocalLavitreeStatusColors.current

    var showExpertDialog by rememberSaveable { mutableStateOf(false) }
    var farmerNotes by rememberSaveable { mutableStateOf("") }

    LaunchedEffect(diagnosisId) {
        historyViewModel.loadDetail(diagnosisId)
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("Chi tiết ca khám", style = MaterialTheme.typography.titleLarge) },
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
        val record = state.record
        when {
            state.isLoading -> {
                CardListSkeleton(
                    count = 4,
                    modifier = Modifier
                        .padding(padding)
                        .padding(16.dp)
                )
            }
            !state.errorMessage.isNullOrBlank() || record == null || record.result == null -> {
                ErrorStateView(
                    message = state.errorMessage ?: "Không tìm thấy hồ sơ chẩn đoán.",
                    onRetry = { historyViewModel.loadDetail(diagnosisId) },
                    modifier = Modifier
                        .padding(padding)
                        .padding(16.dp)
                )
            }
            else -> {
                val info = record.result
                val classCode = info.classCode.orEmpty()
                val cleanDisease = FormatUtils.cleanDatasetCodes(info.diseaseName, classCode)
                    .ifBlank { FormatUtils.friendlyNameFromClassCode(classCode) }
                val status = record.resolveStatus()

                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(padding)
                        .verticalScroll(rememberScrollState())
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp)
                ) {
                    Surface(
                        color = MaterialTheme.colorScheme.surfaceVariant,
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = DiagnosisConstants.DISCLAIMER_TEXT,
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(12.dp)
                        )
                    }

                    ResultStatusBadge(status = status)

                    Card(
                        shape = RoundedCornerShape(12.dp),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Text(text = cleanDisease, style = MaterialTheme.typography.headlineSmall)
                            Text(
                                text = "Cây trồng: ${info.plantName ?: "Cây trồng"} • Độ tin cậy của mô hình: ${FormatUtils.formatConfidencePercent(info.confidence)}",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            if (!info.severityLevel.isNullOrBlank()) {
                                Text(
                                    text = "Mức độ: ${info.severityLevel}",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.primary
                                )
                            }
                        }
                    }

                    // Kết luận chuyên gia nếu đã được Bác sĩ Cây trồng thẩm định
                    if (!record.expertNotes.isNullOrBlank()) {
                        Card(
                            shape = RoundedCornerShape(12.dp),
                            colors = CardDefaults.cardColors(containerColor = statusColors.statusOkBg),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(
                                modifier = Modifier.padding(16.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Icon(
                                        imageVector = Icons.Default.MedicalServices,
                                        contentDescription = null,
                                        tint = statusColors.statusOk,
                                        modifier = Modifier.size(18.dp)
                                    )
                                    Spacer(modifier = Modifier.width(6.dp))
                                    Text(
                                        text = "Kết luận của Bác sĩ Cây trồng",
                                        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                                        color = statusColors.statusOk
                                    )
                                }
                                Text(text = record.expertNotes, style = MaterialTheme.typography.bodyLarge)
                                val reviewedAt = FormatUtils.formatDateTimeVi(record.expertReviewedAt)
                                if (reviewedAt.isNotBlank()) {
                                    Text(
                                        text = "Thẩm định lúc: $reviewedAt",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                        }
                    }

                    if (!record.notes.isNullOrBlank()) {
                        Card(
                            shape = RoundedCornerShape(12.dp),
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(modifier = Modifier.padding(14.dp)) {
                                Text(
                                    text = "Ghi chú của bạn",
                                    style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                                Text(text = record.notes, style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                    }

                    // Ảnh gốc ↔ Grad-CAM
                    val origUrl = resolveMediaUrl(record.visualEvidence?.originalImageUrl)
                    val camUrl = resolveMediaUrl(record.visualEvidence?.gradcamImageUrl)
                    if (origUrl != null || camUrl != null) {
                        Card(
                            shape = RoundedCornerShape(12.dp),
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(modifier = Modifier.padding(16.dp)) {
                                ImageCompareSlider(
                                    originalImageModel = origUrl,
                                    gradcamImageModel = camUrl
                                )
                            }
                        }
                    }

                    // Hướng dẫn IPM
                    val steps = record.treatmentGuidelines.orEmpty()
                    if (steps.isNotEmpty()) {
                        Text("Hướng dẫn xử lý IPM", style = MaterialTheme.typography.titleLarge)
                        steps.forEach { step ->
                            Card(
                                shape = RoundedCornerShape(12.dp),
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(
                                    modifier = Modifier.padding(14.dp),
                                    verticalArrangement = Arrangement.spacedBy(4.dp)
                                ) {
                                    Text(
                                        text = "Bước ${step.stepOrder}: ${step.actionTitle.orEmpty()}",
                                        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                                        color = MaterialTheme.colorScheme.primary
                                    )
                                    MarkdownText(markdown = FormatUtils.cleanDatasetCodes(step.instructions, classCode))
                                }
                            }
                        }
                    }

                    // Sản phẩm gợi ý
                    val products = record.recommendedProducts.orEmpty()
                    if (products.isNotEmpty() && !record.isHealthyClass()) {
                        Text("Vật tư tham khảo", style = MaterialTheme.typography.titleLarge)
                        products.forEach { prod ->
                            Card(
                                onClick = { if (prod.id > 0) onOpenProduct(prod.id) },
                                shape = RoundedCornerShape(10.dp),
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(modifier = Modifier.padding(12.dp)) {
                                    Text(
                                        text = prod.name.orEmpty(),
                                        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold)
                                    )
                                    if (prod.price > 0) {
                                        val unit = prod.unit?.takeIf { it.isNotBlank() }?.let { " / $it" }.orEmpty()
                                        Text(
                                            text = "${FormatUtils.formatCurrencyVnd(prod.price)}$unit",
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = MaterialTheme.colorScheme.primary
                                        )
                                    }
                                }
                            }
                        }
                    }

                    state.expertSuccessMessage?.let { ok ->
                        Surface(
                            color = statusColors.statusOkBg,
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(ok, color = statusColors.statusOk, modifier = Modifier.padding(12.dp))
                        }
                    }
                    state.expertErrorMessage?.let { err ->
                        Surface(
                            color = statusColors.statusUncertainBg,
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(err, color = statusColors.statusUncertain, modifier = Modifier.padding(12.dp))
                        }
                    }

                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        // Chưa chắc bệnh thì không mở Lavi với bệnh đang đoán, kẻo Lavi trả lời cách chữa của bệnh sai
                        if (record.resolveStatus() != DiagnosisStatus.UNCERTAIN) {
                            Button(
                                onClick = { onAskLavi(classCode, cleanDisease) },
                                shape = RoundedCornerShape(8.dp),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 50.dp)
                            ) {
                                Icon(Icons.Default.Forum, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(modifier = Modifier.width(8.dp))
                                Text("Hỏi Lavi về ca khám này", fontWeight = FontWeight.SemiBold)
                            }
                        }
                        if (classCode.isNotBlank()) {
                            OutlinedButton(
                                onClick = { onOpenHandbook(classCode) },
                                shape = RoundedCornerShape(8.dp),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 48.dp)
                            ) {
                                Icon(Icons.Default.Book, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(modifier = Modifier.width(8.dp))
                                Text("Xem trong Sổ tay bệnh học")
                            }
                        }
                        OutlinedButton(
                            onClick = { showExpertDialog = true },
                            enabled = !record.requiresExpert && !state.isRequestingExpert,
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp)
                        ) {
                            if (state.isRequestingExpert) {
                                CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                            } else {
                                Icon(Icons.Default.MedicalServices, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(modifier = Modifier.width(8.dp))
                                Text(if (record.requiresExpert) "Đã gửi chuyên gia thẩm định" else "Nhờ chuyên gia thẩm định")
                            }
                        }
                    }
                }
            }
        }
    }

    if (showExpertDialog) {
        AlertDialog(
            onDismissRequest = { showExpertDialog = false },
            title = { Text("Nhờ chuyên gia thẩm định") },
            text = {
                OutlinedTextField(
                    value = farmerNotes,
                    onValueChange = { if (it.length <= 2000) farmerNotes = it },
                    label = { Text("Mô tả thêm tình trạng vườn (tùy chọn)") },
                    maxLines = 4,
                    modifier = Modifier.fillMaxWidth()
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        showExpertDialog = false
                        historyViewModel.requestExpert(diagnosisId, farmerNotes)
                        farmerNotes = ""
                    }
                ) {
                    Text("Gửi")
                }
            },
            dismissButton = {
                TextButton(onClick = { showExpertDialog = false }) {
                    Text("Hủy")
                }
            }
        )
    }
}
