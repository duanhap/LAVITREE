package com.ptit.lavitree.ui.screens.handbook

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Forum
import androidx.compose.material.icons.filled.ShoppingBag
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.ptit.lavitree.data.model.HandbookFaqItem
import com.ptit.lavitree.data.model.KnowledgeSourceItemDto
import com.ptit.lavitree.ui.components.CardListSkeleton
import com.ptit.lavitree.ui.components.ErrorStateView
import com.ptit.lavitree.ui.components.FormatUtils
import com.ptit.lavitree.ui.components.MarkdownText
import com.ptit.lavitree.ui.theme.LocalLavitreeStatusColors
import com.ptit.lavitree.viewmodel.HandbookViewModel

private val UNIT_TYPE_SECTIONS = listOf(
    "SYMPTOMS" to "Triệu chứng nhận diện",
    "CAUSE_CONDITIONS" to "Nguyên nhân & Điều kiện phát sinh",
    "PREVENTION" to "Biện pháp phòng ngừa",
    "TREATMENT" to "Hướng dẫn xử lý & Quản lý",
    "SUMMARY" to "Tổng hợp khuyến nông"
)

/**
 * Trang chi tiết bệnh trong Sổ tay (M-07 — TASK-27 & TASK-20):
 * - Ưu tiên hiển thị Cẩm nang biên tập (`GET /api/v1/handbook/articles/{classCode}`) gồm Markdown + FAQ.
 * - Khi `is_fallback = true`, tự động ghép các đoạn trích tri thức đã duyệt (`KnowledgeSources`) theo mục.
 * - Hiển thị ảnh triệu chứng thực địa (`KnowledgeImages`), sản phẩm liên quan và nút Hỏi Lavi.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HandbookDetailScreen(
    classCode: String,
    handbookViewModel: HandbookViewModel,
    resolveMediaUrl: (String?) -> String?,
    onBack: () -> Unit,
    onAskLavi: (classCode: String, diseaseName: String) -> Unit,
    onNavigateToScan: () -> Unit,
    onOpenProduct: (productId: Int) -> Unit
) {
    val state by handbookViewModel.detailState.collectAsState()
    val context = LocalContext.current
    val statusColors = LocalLavitreeStatusColors.current

    LaunchedEffect(classCode) {
        handbookViewModel.loadDiseaseDetail(classCode)
    }

    val bundle = state.bundle
    val disease = bundle?.disease
    val cleanDiseaseName = disease?.let {
        FormatUtils.cleanDatasetCodes(it.commonNameVi, it.classCode)
            .ifBlank { FormatUtils.friendlyNameFromClassCode(it.classCode) }
    } ?: FormatUtils.friendlyNameFromClassCode(classCode)

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        text = cleanDiseaseName,
                        style = MaterialTheme.typography.titleLarge,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                },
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
        when {
            state.isLoading -> {
                CardListSkeleton(
                    count = 4,
                    modifier = Modifier
                        .padding(padding)
                        .padding(16.dp)
                )
            }
            !state.errorMessage.isNullOrBlank() || bundle == null || disease == null -> {
                ErrorStateView(
                    message = state.errorMessage ?: "Không tải được thông tin chi tiết bệnh.",
                    onRetry = { handbookViewModel.loadDiseaseDetail(classCode) },
                    modifier = Modifier
                        .padding(padding)
                        .padding(16.dp)
                )
            }
            else -> {
                val editorial = bundle.editorialArticle
                val hasEditorial = editorial?.hasPublishedEditorial() == true
                val faqItems = remember(editorial) { editorial?.parseFaqItems().orEmpty() }

                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(padding)
                        .verticalScroll(rememberScrollState())
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp)
                ) {
                    // Header bệnh học
                    Card(
                        shape = RoundedCornerShape(12.dp),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Surface(
                                    color = MaterialTheme.colorScheme.primaryContainer,
                                    shape = RoundedCornerShape(9999.dp)
                                ) {
                                    Text(
                                        text = disease.plantName ?: "Cây trồng",
                                        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                                        color = MaterialTheme.colorScheme.primary,
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp)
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
                                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp)
                                        )
                                    }
                                }
                                if (hasEditorial) {
                                    Surface(
                                        color = statusColors.statusOkBg,
                                        shape = RoundedCornerShape(9999.dp)
                                    ) {
                                        Row(
                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Icon(
                                                imageVector = Icons.Default.CheckCircle,
                                                contentDescription = null,
                                                tint = statusColors.statusOk,
                                                modifier = Modifier.size(13.dp)
                                            )
                                            Spacer(modifier = Modifier.width(4.dp))
                                            Text(
                                                text = "Cẩm nang biên tập",
                                                style = MaterialTheme.typography.labelSmall,
                                                color = statusColors.statusOk
                                            )
                                        }
                                    }
                                }
                            }

                            Text(
                                text = cleanDiseaseName,
                                style = MaterialTheme.typography.headlineMedium,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                            if (!disease.pathogenName.isNullOrBlank()) {
                                Text(
                                    text = "Tác nhân khoa học: ${disease.pathogenName}",
                                    style = MaterialTheme.typography.bodyMedium.copy(fontStyle = FontStyle.Italic),
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            if (hasEditorial && !editorial?.authorName.isNullOrBlank()) {
                                val updated = FormatUtils.formatDateTimeVi(editorial?.updatedAt ?: editorial?.publishedAt, includeTime = false)
                                Text(
                                    text = buildString {
                                        append("Biên tập: ${editorial?.authorName}")
                                        if (updated.isNotBlank()) append(" • Cập nhật $updated")
                                    },
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    }

                    // Ảnh triệu chứng thực địa (`KnowledgeImages`)
                    if (bundle.knowledgeImages.isNotEmpty()) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(
                                text = "Ảnh triệu chứng thực địa",
                                style = MaterialTheme.typography.titleLarge,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                items(bundle.knowledgeImages, key = { it.id }) { img ->
                                    val url = resolveMediaUrl(img.imageUrl)
                                    Card(
                                        shape = RoundedCornerShape(12.dp),
                                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                        modifier = Modifier.width(210.dp)
                                    ) {
                                        Column {
                                            if (url != null) {
                                                AsyncImage(
                                                    model = url,
                                                    contentDescription = img.caption,
                                                    contentScale = ContentScale.Crop,
                                                    modifier = Modifier
                                                        .fillMaxWidth()
                                                        .height(124.dp)
                                                )
                                            }
                                            Column(modifier = Modifier.padding(10.dp)) {
                                                if (!img.caption.isNullOrBlank()) {
                                                    Text(
                                                        text = img.caption,
                                                        style = MaterialTheme.typography.labelSmall,
                                                        maxLines = 2,
                                                        overflow = TextOverflow.Ellipsis
                                                    )
                                                }
                                                if (!img.credit.isNullOrBlank()) {
                                                    Text(
                                                        text = "Nguồn: ${img.credit}",
                                                        style = MaterialTheme.typography.labelSmall,
                                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Nội dung chính: Ưu tiên Cẩm nang biên tập (TASK-27), fallback ghép đoạn trích (TASK-20)
                    if (hasEditorial && editorial != null) {
                        Card(
                            shape = RoundedCornerShape(12.dp),
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(
                                modifier = Modifier.padding(16.dp),
                                verticalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                if (!editorial.summary.isNullOrBlank()) {
                                    Surface(
                                        color = statusColors.brandMintSoft,
                                        shape = RoundedCornerShape(8.dp),
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        Text(
                                            text = FormatUtils.cleanDatasetCodes(editorial.summary, classCode),
                                            style = MaterialTheme.typography.bodyLarge,
                                            color = MaterialTheme.colorScheme.onSurface,
                                            modifier = Modifier.padding(12.dp)
                                        )
                                    }
                                }
                                MarkdownText(
                                    markdown = FormatUtils.cleanDatasetCodes(editorial.contentMarkdown, classCode)
                                )
                            }
                        }

                        if (faqItems.isNotEmpty()) {
                            FaqAccordionSection(faqs = faqItems)
                        }
                    } else {
                        // Fallback TASK-20: nhóm đoạn trích đã duyệt theo `unit_type`
                        FallbackKnowledgeSections(
                            sources = bundle.knowledgeSources,
                            knowledgeLoadError = bundle.knowledgeLoadError,
                            classCode = classCode,
                            fallbackSymptoms = disease.symptoms,
                            fallbackPrevention = disease.prevention,
                            onRetry = { handbookViewModel.loadDiseaseDetail(classCode) }
                        )
                    }

                    // Phác đồ IPM nếu có
                    val plans = disease.treatmentPlans.orEmpty()
                    if (plans.isNotEmpty()) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(
                                text = "Quy trình xử lý khuyến nghị (IPM)",
                                style = MaterialTheme.typography.titleLarge,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            plans.forEach { step ->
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
                                            text = "Bước ${step.stepOrder}: ${FormatUtils.cleanDatasetCodes(step.actionTitle, classCode)}",
                                            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                                            color = MaterialTheme.colorScheme.primary
                                        )
                                        Text(
                                            text = FormatUtils.cleanDatasetCodes(step.instructions, classCode),
                                            style = MaterialTheme.typography.bodyLarge
                                        )
                                        if (!step.isolationDays.isNullOrBlank()) {
                                            Text(
                                                text = "Cách ly: ${step.isolationDays}",
                                                style = MaterialTheme.typography.labelSmall,
                                                color = statusColors.statusConfusion
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Vật tư liên quan trong Cửa hàng
                    val products = disease.products.orEmpty()
                    if (products.isNotEmpty()) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(
                                text = "Vật tư liên quan trong cửa hàng",
                                style = MaterialTheme.typography.titleLarge,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            products.forEach { prod ->
                                val imgUrl = resolveMediaUrl(prod.imageUrl)
                                Card(
                                    onClick = { if (prod.id > 0) onOpenProduct(prod.id) },
                                    shape = RoundedCornerShape(12.dp),
                                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Row(
                                        modifier = Modifier.padding(12.dp),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        if (imgUrl != null) {
                                            AsyncImage(
                                                model = imgUrl,
                                                contentDescription = prod.name,
                                                contentScale = ContentScale.Crop,
                                                modifier = Modifier
                                                    .size(56.dp)
                                                    .clip(RoundedCornerShape(8.dp))
                                            )
                                        } else {
                                            Icon(
                                                imageVector = Icons.Default.ShoppingBag,
                                                contentDescription = null,
                                                tint = MaterialTheme.colorScheme.primary,
                                                modifier = Modifier.size(40.dp)
                                            )
                                        }
                                        Spacer(modifier = Modifier.width(12.dp))
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(
                                                text = prod.name.orEmpty(),
                                                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold)
                                            )
                                            if (!prod.activeIngredient.isNullOrBlank()) {
                                                Text(
                                                    text = "Hoạt chất: ${prod.activeIngredient}",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis
                                                )
                                            }
                                            if (prod.price > 0) {
                                                val unit = prod.unit?.takeIf { it.isNotBlank() }?.let { " / $it" }.orEmpty()
                                                Text(
                                                    text = "${FormatUtils.formatCurrencyVnd(prod.price)}$unit",
                                                    style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold),
                                                    color = MaterialTheme.colorScheme.primary
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Danh sách nguồn tham khảo đã duyệt
                    val uniqueRefs = bundle.knowledgeSources
                        .distinctBy { it.sourceUrl ?: it.sourceTitle ?: it.id }
                    if (uniqueRefs.isNotEmpty()) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(
                                text = "Tài liệu tham khảo (${uniqueRefs.size})",
                                style = MaterialTheme.typography.titleLarge,
                                color = MaterialTheme.colorScheme.onBackground
                            )
                            uniqueRefs.forEachIndexed { idx, ref ->
                                val safeUrl = FormatUtils.safeExternalUrl(ref.sourceUrl)
                                Card(
                                    onClick = {
                                        if (safeUrl != null) {
                                            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl)))
                                        }
                                    },
                                    enabled = safeUrl != null,
                                    shape = RoundedCornerShape(10.dp),
                                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Row(
                                        modifier = Modifier.padding(12.dp),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(
                                                text = "[${idx + 1}] ${ref.sourceTitle ?: "Tài liệu khuyến nông"}",
                                                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium)
                                            )
                                            if (!ref.organization.isNullOrBlank()) {
                                                Text(
                                                    text = ref.organization,
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                                )
                                            }
                                        }
                                        if (safeUrl != null) {
                                            Icon(
                                                imageVector = Icons.AutoMirrored.Filled.OpenInNew,
                                                contentDescription = "Mở nguồn",
                                                tint = MaterialTheme.colorScheme.primary,
                                                modifier = Modifier.size(18.dp)
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Hành động cuối trang
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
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
                        OutlinedButton(
                            onClick = onNavigateToScan,
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp)
                        ) {
                            Icon(Icons.Default.CameraAlt, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(8.dp))
                            Text("Chụp ảnh lá để kiểm tra")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun FaqAccordionSection(faqs: List<HandbookFaqItem>) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            text = "Câu hỏi thường gặp",
            style = MaterialTheme.typography.titleLarge,
            color = MaterialTheme.colorScheme.onBackground
        )
        faqs.forEach { faq ->
            var expanded by remember { mutableStateOf(false) }
            Card(
                shape = RoundedCornerShape(12.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(14.dp)) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { expanded = !expanded },
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = faq.question.orEmpty(),
                            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                            modifier = Modifier.weight(1f)
                        )
                        Icon(
                            imageVector = if (expanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                            contentDescription = null
                        )
                    }
                    if (expanded) {
                        Spacer(modifier = Modifier.height(8.dp))
                        HorizontalDivider(color = MaterialTheme.colorScheme.outline)
                        Spacer(modifier = Modifier.height(8.dp))
                        Text(
                            text = faq.answer.orEmpty(),
                            style = MaterialTheme.typography.bodyLarge,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun FallbackKnowledgeSections(
    sources: List<KnowledgeSourceItemDto>,
    knowledgeLoadError: String?,
    classCode: String,
    fallbackSymptoms: String?,
    fallbackPrevention: String?,
    onRetry: () -> Unit
) {
    if (!knowledgeLoadError.isNullOrBlank()) {
        ErrorStateView(message = knowledgeLoadError, onRetry = onRetry)
        return
    }

    val grouped = sources.groupBy { it.unitType?.uppercase() ?: "SUMMARY" }
    val hasAnyGrouped = UNIT_TYPE_SECTIONS.any { (key, _) -> !grouped[key].isNullOrEmpty() }

    if (hasAnyGrouped) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            UNIT_TYPE_SECTIONS.forEach { (unitType, sectionTitle) ->
                val items = grouped[unitType].orEmpty()
                if (items.isNotEmpty()) {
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
                                text = sectionTitle,
                                style = MaterialTheme.typography.titleLarge,
                                color = MaterialTheme.colorScheme.primary
                            )
                            items.forEach { chunk ->
                                val text = FormatUtils.cleanDatasetCodes(chunk.evidenceText, classCode)
                                if (text.isNotBlank()) {
                                    Text(
                                        text = if (chunk.isVerbatim) "\"$text\"" else text,
                                        style = MaterialTheme.typography.bodyLarge.copy(
                                            fontStyle = if (chunk.isVerbatim) FontStyle.Italic else FontStyle.Normal
                                        ),
                                        color = MaterialTheme.colorScheme.onSurface
                                    )
                                    if (!chunk.organization.isNullOrBlank()) {
                                        Text(
                                            text = "— ${chunk.organization}",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    } else {
        Card(
            shape = RoundedCornerShape(12.dp),
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (!fallbackSymptoms.isNullOrBlank()) {
                    Text("Triệu chứng", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
                    Text(FormatUtils.cleanDatasetCodes(fallbackSymptoms, classCode), style = MaterialTheme.typography.bodyLarge)
                }
                if (!fallbackPrevention.isNullOrBlank()) {
                    Text("Phòng ngừa", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
                    Text(FormatUtils.cleanDatasetCodes(fallbackPrevention, classCode), style = MaterialTheme.typography.bodyLarge)
                }
                if (fallbackSymptoms.isNullOrBlank() && fallbackPrevention.isNullOrBlank()) {
                    Text(
                        text = "Chưa có tài liệu khuyến nông đã duyệt cho mục này. Bạn có thể hỏi trực tiếp Trợ lý Lavi.",
                        style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
    }
}
