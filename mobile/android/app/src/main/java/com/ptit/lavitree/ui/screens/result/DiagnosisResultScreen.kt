package com.ptit.lavitree.ui.screens.result

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.Book
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Forum
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Login
import androidx.compose.material.icons.filled.MedicalServices
import androidx.compose.material.icons.filled.OpenInNew
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Divider
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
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
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.ptit.lavitree.data.model.DiagnosisConstants
import com.ptit.lavitree.data.model.DiagnosisStatus
import com.ptit.lavitree.ui.components.EmptyStateView
import com.ptit.lavitree.ui.components.FormatUtils
import com.ptit.lavitree.ui.components.ImageCompareSlider
import com.ptit.lavitree.ui.components.MarkdownText
import com.ptit.lavitree.ui.components.ResultStatusBadge
import com.ptit.lavitree.ui.components.rememberStatusVisual
import com.ptit.lavitree.ui.theme.LocalLavitreeStatusColors
import com.ptit.lavitree.viewmodel.DiagnoseViewModel

/**
 * Màn hình Kết quả Chẩn đoán (M-03) — tuân thủ TUYỆT ĐỐI thứ tự 8 khối ở `docs/spec/screens.md` Mục 4:
 * 1. Câu miễn trừ cố định
 * 2. Nhãn trạng thái (`ResultStatusBadge`) + `warning_message`
 *    (Nếu `is_ood = true`: CHỈ hiện khối 1 + 2 + nút "Chụp lại")
 * 3. Tên bệnh Top-1 + tên cây + `severity_level` + độ tin cậy của mô hình (%) + Top-3
 * 4. Ảnh gốc ↔ Grad-CAM (`ImageCompareSlider`) + chú giải bắt buộc
 * 5. Hướng dẫn xử lý IPM (đúng N bước từ API + nhãn "Cách ly N ngày")
 * 6. Vật tư gợi ý (ẩn khi rỗng/khỏe mạnh; thu gọn khi `UNCERTAIN`)
 * 7. Nguồn kiểm chứng (`verified_sources`)
 * 8. Hành động: Hỏi Lavi về bệnh này · Nhờ chuyên gia thẩm định · Khám ảnh khác · Gợi ý đăng nhập nếu là Khách
 *
 * Lưu ý `ui-ux.md` Mục 13.4: Tuyệt đối KHÔNG đặt mascot Lavi đang cười trên màn kết quả.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DiagnosisResultScreen(
    diagnoseViewModel: DiagnoseViewModel,
    isAuthenticated: Boolean,
    resolveMediaUrl: (String?) -> String?,
    onBack: () -> Unit,
    onRetakePhoto: () -> Unit,
    onAskLavi: (classCode: String, diseaseName: String) -> Unit,
    onOpenHandbook: (classCode: String) -> Unit,
    onOpenProduct: (productId: Int) -> Unit,
    onNavigateToLogin: () -> Unit
) {
    val state by diagnoseViewModel.uiState.collectAsState()
    val response = state.latestResult
    val context = LocalContext.current
    val statusColors = LocalLavitreeStatusColors.current

    var showExpertDialog by rememberSaveable { mutableStateOf(false) }
    var expertNotesInput by rememberSaveable { mutableStateOf("") }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("Kết quả khám lá", style = MaterialTheme.typography.titleLarge) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.Default.ArrowBack, contentDescription = "Quay lại")
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.surface
                )
            )
        }
    ) { padding ->
        if (response == null) {
            EmptyStateView(
                title = "Chưa có kết quả chẩn đoán",
                description = "Hãy chụp hoặc chọn một ảnh lá cây để bắt đầu kiểm tra.",
                actionLabel = "Khám lá ngay",
                onAction = onRetakePhoto,
                showMascot = false,
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
            )
            return@Scaffold
        }

        val status = response.resolveStatus()
        val statusVisual = rememberStatusVisual(status)
        val warningText = FormatUtils.cleanDatasetCodes(
            response.effectiveWarning(),
            response.result?.classCode
        )

        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            // ================= KHỐI 1: CÂU MIỄN TRỪ CỐ ĐỊNH =================
            Surface(
                color = MaterialTheme.colorScheme.surfaceVariant,
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier.padding(12.dp),
                    verticalAlignment = Alignment.Top
                ) {
                    Icon(
                        imageVector = Icons.Default.Info,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier
                            .padding(top = 2.dp)
                            .size(18.dp)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = DiagnosisConstants.DISCLAIMER_TEXT,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }

            // ================= KHỐI 2: NHÃN TRẠNG THÁI + CẢNH BÁO =================
            Card(
                shape = RoundedCornerShape(12.dp),
                colors = CardDefaults.cardColors(containerColor = statusVisual.containerColor),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    ResultStatusBadge(status = status)
                    if (warningText.isNotBlank()) {
                        Text(
                            text = warningText,
                            style = MaterialTheme.typography.bodyLarge,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                    } else if (status == DiagnosisStatus.OOD) {
                        Text(
                            text = "Ảnh không nằm trong phạm vi cây trồng được hỗ trợ. Vui lòng chụp lại rõ chiếc lá ở khoảng cách 15–20cm.",
                            style = MaterialTheme.typography.bodyLarge,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                    }
                }
            }

            // Nếu OOD: CHỈ hiển thị cảnh báo + nút Chụp lại (screens.md Mục 4)
            // Phải dùng if/else: thoát sớm bằng return@Column trong lambda inline làm hỏng SlotTable
            // của Compose, app văng ngay khi mở kết quả OOD (ArrayIndexOutOfBoundsException).
            if (status == DiagnosisStatus.OOD || response.result == null) {
                Button(
                    onClick = onRetakePhoto,
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 52.dp)
                ) {
                    Icon(Icons.Default.CameraAlt, contentDescription = null, modifier = Modifier.size(20.dp))
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Chụp lại ảnh lá", fontWeight = FontWeight.SemiBold)
                }
            } else {
                val info = response.result
                val classCode = info.classCode.orEmpty()
                val cleanDiseaseName = FormatUtils.cleanDatasetCodes(info.diseaseName, classCode)
                    .ifBlank { FormatUtils.friendlyNameFromClassCode(classCode) }
                val cleanPlantName = FormatUtils.cleanDatasetCodes(info.plantName, classCode)
                    .ifBlank { "Cây trồng" }
                val confidencePct = FormatUtils.formatConfidencePercent(info.confidence)
                val top3List = info.top3.orEmpty()

                // ================= KHỐI 3: TÊN BỆNH TOP-1 + MỨC ĐỘ + ĐỘ TIN CẬY + TOP-3 =================
                Card(
                    shape = RoundedCornerShape(12.dp),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Text(
                            text = cleanDiseaseName,
                            style = MaterialTheme.typography.headlineMedium,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                        Text(
                            text = "Cây trồng: $cleanPlantName",
                            style = MaterialTheme.typography.bodyLarge,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        if (!info.severityLevel.isNullOrBlank()) {
                            Text(
                                text = "Mức độ: ${FormatUtils.cleanDatasetCodes(info.severityLevel, classCode)}",
                                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium),
                                color = statusVisual.contentColor
                            )
                        }

                        Spacer(modifier = Modifier.height(2.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "Độ tin cậy của mô hình",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            Text(
                                text = confidencePct,
                                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                                color = statusVisual.contentColor
                            )
                        }
                        LinearProgressIndicator(
                            progress = { info.confidence.coerceIn(0f, 1f) },
                            color = statusVisual.contentColor,
                            trackColor = statusVisual.containerColor,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(8.dp)
                                .clip(RoundedCornerShape(9999.dp))
                        )

                        // Top-3: mở sẵn khi CONFUSION hoặc UNCERTAIN, thu gọn khi REFERENCE
                        if (top3List.size > 1) {
                            var top3Expanded by remember(status) {
                                mutableStateOf(
                                    status == DiagnosisStatus.CONFUSION || status == DiagnosisStatus.UNCERTAIN
                                )
                            }
                            Divider(color = MaterialTheme.colorScheme.outline)
                            TextButton(
                                onClick = { top3Expanded = !top3Expanded },
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(
                                    text = if (top3Expanded) "Thu gọn các khả năng khác" else "Xem khả năng khác (${top3List.size})",
                                    modifier = Modifier.weight(1f)
                                )
                                Icon(
                                    imageVector = if (top3Expanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                                    contentDescription = null
                                )
                            }
                            if (top3Expanded) {
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    top3List.forEachIndexed { idx, item ->
                                        val itemName = FormatUtils.cleanDatasetCodes(item.diseaseName, item.classCode)
                                            .ifBlank { FormatUtils.friendlyNameFromClassCode(item.classCode) }
                                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                            Row(
                                                modifier = Modifier.fillMaxWidth(),
                                                horizontalArrangement = Arrangement.SpaceBetween
                                            ) {
                                                Text(
                                                    text = "${idx + 1}. $itemName",
                                                    style = MaterialTheme.typography.bodyMedium,
                                                    color = MaterialTheme.colorScheme.onSurface,
                                                    modifier = Modifier.weight(1f)
                                                )
                                                Spacer(modifier = Modifier.width(8.dp))
                                                Text(
                                                    text = FormatUtils.formatConfidencePercent(item.confidence),
                                                    style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                                )
                                            }
                                            LinearProgressIndicator(
                                                progress = { item.confidence.coerceIn(0f, 1f) },
                                                color = MaterialTheme.colorScheme.primary,
                                                trackColor = MaterialTheme.colorScheme.primaryContainer,
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .height(5.dp)
                                                    .clip(RoundedCornerShape(9999.dp))
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // ================= KHỐI 4: SO SÁNH ẢNH GỐC ↔ GRAD-CAM =================
                val origModel: Any? = resolveMediaUrl(response.visualEvidence?.originalImageUrl)
                    ?: state.latestLocalImageUri
                val gradcamModel: Any? = resolveMediaUrl(response.visualEvidence?.gradcamImageUrl)

                if (origModel != null || gradcamModel != null) {
                    Card(
                        shape = RoundedCornerShape(12.dp),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Text(
                                text = "So sánh ảnh gốc và vùng mô hình chú ý",
                                style = MaterialTheme.typography.titleLarge,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                            ImageCompareSlider(
                                originalImageModel = origModel,
                                gradcamImageModel = gradcamModel
                            )
                        }
                    }
                }

                // ================= KHỐI 5: HƯỚNG DẪN XỬ LÝ IPM (ĐÚNG N BƯỚC TỪ API) =================
                val steps = response.treatmentGuidelines.orEmpty()
                if (steps.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text(
                            text = "Hướng dẫn xử lý theo quy trình IPM",
                            style = MaterialTheme.typography.titleLarge,
                            color = MaterialTheme.colorScheme.onBackground
                        )
                        steps.forEach { step ->
                            Card(
                                shape = RoundedCornerShape(12.dp),
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(
                                    modifier = Modifier.padding(16.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    Text(
                                        text = "Bước ${step.stepOrder}: ${FormatUtils.cleanDatasetCodes(step.actionTitle, classCode)}",
                                        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                                        color = MaterialTheme.colorScheme.primary
                                    )
                                    MarkdownText(markdown = FormatUtils.cleanDatasetCodes(step.instructions, classCode))
                                    if (!step.isolationDays.isNullOrBlank()) {
                                        Surface(
                                            color = statusColors.statusConfusionBg,
                                            shape = RoundedCornerShape(9999.dp)
                                        ) {
                                            Text(
                                                text = "Cách ly ${step.isolationDays}",
                                                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                                                color = statusColors.statusConfusion,
                                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // ================= KHỐI 6: VẬT TƯ GỢI Ý =================
                val products = response.recommendedProducts.orEmpty()
                if (products.isNotEmpty() && !response.isHealthyClass()) {
                    var showProducts by remember(status) {
                        mutableStateOf(status != DiagnosisStatus.UNCERTAIN)
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text(
                            text = "Vật tư gợi ý tham khảo",
                            style = MaterialTheme.typography.titleLarge,
                            color = MaterialTheme.colorScheme.onBackground
                        )
                        if (status == DiagnosisStatus.UNCERTAIN) {
                            Surface(
                                onClick = { showProducts = !showProducts },
                                color = statusColors.statusUncertainBg,
                                shape = RoundedCornerShape(10.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Row(
                                    modifier = Modifier.padding(12.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(
                                        text = DiagnosisConstants.UNCERTAIN_PRODUCTS_NOTE,
                                        style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium),
                                        color = statusColors.statusUncertain,
                                        modifier = Modifier.weight(1f)
                                    )
                                    Icon(
                                        imageVector = if (showProducts) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                                        contentDescription = null,
                                        tint = statusColors.statusUncertain
                                    )
                                }
                            }
                        }
                        if (showProducts) {
                            products.forEach { prod ->
                                Card(
                                    onClick = { if (prod.id > 0) onOpenProduct(prod.id) },
                                    shape = RoundedCornerShape(12.dp),
                                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Column(
                                        modifier = Modifier.padding(14.dp),
                                        verticalArrangement = Arrangement.spacedBy(4.dp)
                                    ) {
                                        Text(
                                            text = prod.name.orEmpty(),
                                            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                                            color = MaterialTheme.colorScheme.onSurface
                                        )
                                        if (!prod.activeIngredient.isNullOrBlank()) {
                                            Text(
                                                text = "Hoạt chất: ${prod.activeIngredient}",
                                                style = MaterialTheme.typography.bodyMedium,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant
                                            )
                                        }
                                        val unitSuffix = prod.unit?.takeIf { it.isNotBlank() }?.let { " / $it" }.orEmpty()
                                        if (prod.price > 0) {
                                            Text(
                                                text = "${FormatUtils.formatCurrencyVnd(prod.price)}$unitSuffix",
                                                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                                                color = MaterialTheme.colorScheme.primary
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // ================= KHỐI 7: NGUỒN KIỂM CHỨNG =================
                val sources = response.verifiedSources.orEmpty()
                if (sources.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            text = "Nguồn kiểm chứng",
                            style = MaterialTheme.typography.titleLarge,
                            color = MaterialTheme.colorScheme.onBackground
                        )
                        sources.forEach { src ->
                            val safeUrl = FormatUtils.safeExternalUrl(src.url)
                            Card(
                                onClick = {
                                    if (safeUrl != null) {
                                        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl)))
                                    }
                                },
                                enabled = safeUrl != null,
                                shape = RoundedCornerShape(12.dp),
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Row(
                                    modifier = Modifier.padding(14.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = src.title.orEmpty(),
                                            style = MaterialTheme.typography.titleMedium,
                                            color = MaterialTheme.colorScheme.onSurface
                                        )
                                        if (!src.organization.isNullOrBlank()) {
                                            Text(
                                                text = src.organization,
                                                style = MaterialTheme.typography.bodyMedium,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant
                                            )
                                        }
                                    }
                                    if (safeUrl != null) {
                                        Spacer(modifier = Modifier.width(8.dp))
                                        Icon(
                                            imageVector = Icons.Default.OpenInNew,
                                            contentDescription = "Mở liên kết nguồn",
                                            tint = MaterialTheme.colorScheme.primary
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                // ================= KHỐI 8: HÀNH ĐỘNG & THẨM ĐỊNH CHUYÊN GIA =================
                state.expertSuccessMessage?.let { msg ->
                    Surface(
                        color = statusColors.statusOkBg,
                        shape = RoundedCornerShape(10.dp),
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
                state.expertErrorMessage?.let { err ->
                    Surface(
                        color = statusColors.statusUncertainBg,
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = err,
                            style = MaterialTheme.typography.bodyMedium,
                            color = statusColors.statusUncertain,
                            modifier = Modifier.padding(12.dp)
                        )
                    }
                }

                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (status == DiagnosisStatus.UNCERTAIN) {
                        Button(
                            onClick = onRetakePhoto,
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 50.dp)
                        ) {
                            Icon(Icons.Default.CameraAlt, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(8.dp))
                            Text("Chụp lại cho rõ nét", fontWeight = FontWeight.SemiBold)
                        }
                    }

                    // Chưa chắc bệnh thì không mở Lavi với bệnh đang đoán, kẻo Lavi trả lời cách chữa của bệnh sai
                    if (status != DiagnosisStatus.UNCERTAIN) {
                        Button(
                            onClick = { onAskLavi(classCode, cleanDiseaseName) },
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 50.dp)
                        ) {
                            Icon(Icons.Default.Forum, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(8.dp))
                            Text("Hỏi Lavi về bệnh này", fontWeight = FontWeight.SemiBold)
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

                    if (status == DiagnosisStatus.UNCERTAIN || response.diagnosisId != null) {
                        val alreadyRequested = response.requiresExpert
                        OutlinedButton(
                            onClick = {
                                if (isAuthenticated && response.diagnosisId != null) {
                                    showExpertDialog = true
                                } else {
                                    onNavigateToLogin()
                                }
                            },
                            enabled = !alreadyRequested && !state.isRequestingExpert,
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp)
                        ) {
                            if (state.isRequestingExpert) {
                                CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                                Spacer(modifier = Modifier.width(8.dp))
                                Text("Đang gửi tới chuyên gia...")
                            } else {
                                Icon(Icons.Default.MedicalServices, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(modifier = Modifier.width(8.dp))
                                Text(
                                    text = when {
                                        alreadyRequested -> "Đã gửi chuyên gia thẩm định"
                                        isAuthenticated && response.diagnosisId != null -> "Nhờ chuyên gia thẩm định"
                                        else -> "Đăng nhập để nhờ chuyên gia thẩm định"
                                    }
                                )
                            }
                        }
                    }

                    OutlinedButton(
                        onClick = onRetakePhoto,
                        shape = RoundedCornerShape(8.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                    ) {
                        Text("Khám ảnh khác")
                    }
                }

                // Gợi ý đăng nhập cho Khách vãng lai (screens.md Mục 4)
                if (!isAuthenticated || response.diagnosisId == null) {
                    Card(
                        shape = RoundedCornerShape(12.dp),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(14.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Text(
                                text = DiagnosisConstants.GUEST_HISTORY_PROMPT,
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                            TextButton(onClick = onNavigateToLogin) {
                                Icon(Icons.Default.Login, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(modifier = Modifier.width(6.dp))
                                Text("Đăng nhập ngay", fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                }
            }
        }
    }

    if (showExpertDialog && response?.diagnosisId != null) {
        AlertDialog(
            onDismissRequest = { showExpertDialog = false },
            title = { Text("Nhờ chuyên gia thẩm định") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = "Mô tả thêm tình trạng vườn để Bác sĩ Cây trồng hỗ trợ chính xác hơn (tùy chọn):",
                        style = MaterialTheme.typography.bodyMedium
                    )
                    OutlinedTextField(
                        value = expertNotesInput,
                        onValueChange = { if (it.length <= 2000) expertNotesInput = it },
                        placeholder = { Text("Ví dụ: Vết bệnh lan nhanh ở mặt dưới lá...") },
                        maxLines = 4,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        showExpertDialog = false
                        diagnoseViewModel.requestExpertReview(
                            diagnosisId = response.diagnosisId,
                            farmerNotes = expertNotesInput
                        )
                        expertNotesInput = ""
                    }
                ) {
                    Text("Gửi thẩm định")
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
