package com.ptit.lavitree.ui.screens.chat

import android.content.Intent
import android.net.Uri
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.GppBad
import androidx.compose.material.icons.filled.HourglassTop
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.ShoppingBag
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import coil.compose.AsyncImage
import com.ptit.lavitree.R
import com.ptit.lavitree.data.model.ChatMessageItem
import com.ptit.lavitree.data.model.CitationDto
import com.ptit.lavitree.data.model.ReferenceImageDto
import com.ptit.lavitree.data.model.SuggestedProductDto
import com.ptit.lavitree.data.model.TraceStepItem
import com.ptit.lavitree.ui.components.FormatUtils
import com.ptit.lavitree.ui.components.MarkdownText
import com.ptit.lavitree.ui.theme.LocalLavitreeStatusColors

/**
 * Bong bóng tin nhắn Chat Lavi (tuân thủ `ui-ux.md` Mục 6 & Mục 13):
 * - Cảnh báo đỏ PHI (`guardrail_triggered`) đặt TRÊN câu trả lời.
 * - Bước suy luận (`ReasoningSteps`) thu gọn mặc định.
 * - Banner chữ `[DRAFT_RECOMMENDATION]` (KHÔNG có nút tạo đơn theo BUG-106).
 * - Nhãn ngoại tuyến `[Đang dùng hướng dẫn lưu sẵn]` khi `is_offline_fallback = true`.
 * - Nguồn tham khảo gọn (nguyên văn trong ngoặc kép / Tóm tắt), thẻ sản phẩm gợi ý, ảnh minh họa.
 */
@Composable
fun ChatMessageBubble(
    message: ChatMessageItem,
    resolveMediaUrl: (String?) -> String?,
    onRetry: () -> Unit,
    onProductClick: (SuggestedProductDto) -> Unit
) {
    if (message.isUser) {
        UserMessageBubble(message = message)
    } else {
        AssistantMessageBubble(
            message = message,
            resolveMediaUrl = resolveMediaUrl,
            onRetry = onRetry,
            onProductClick = onProductClick
        )
    }
}

@Composable
private fun UserMessageBubble(message: ChatMessageItem) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.End
    ) {
        Surface(
            color = MaterialTheme.colorScheme.primary,
            shape = RoundedCornerShape(16.dp, 16.dp, 4.dp, 16.dp),
            modifier = Modifier.widthIn(max = 300.dp)
        ) {
            Column(
                modifier = Modifier.padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (message.localImageUri != null) {
                    AsyncImage(
                        model = message.localImageUri,
                        contentDescription = "Ảnh lá đã đính kèm",
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(150.dp)
                            .clip(RoundedCornerShape(10.dp))
                    )
                }
                if (!message.imageDiagnosisSummary.isNullOrBlank()) {
                    Surface(
                        color = MaterialTheme.colorScheme.onPrimary.copy(alpha = 0.16f),
                        shape = RoundedCornerShape(6.dp)
                    ) {
                        Text(
                            text = message.imageDiagnosisSummary,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onPrimary,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                        )
                    }
                }
                Text(
                    text = message.text,
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onPrimary
                )
            }
        }
    }
}

@Composable
private fun AssistantMessageBubble(
    message: ChatMessageItem,
    resolveMediaUrl: (String?) -> String?,
    onRetry: () -> Unit,
    onProductClick: (SuggestedProductDto) -> Unit
) {
    val statusColors = LocalLavitreeStatusColors.current
    var zoomedImage by remember { mutableStateOf<ReferenceImageDto?>(null) }

    val hasGuardrail = !message.guardrailTriggered.isNullOrBlank()
    val hasError = !message.interruptedError.isNullOrBlank()

    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.Start,
        verticalAlignment = Alignment.Top
    ) {
        // Avatar Lavi với hiệu ứng vòng sáng nhịp khi đang stream (ui-ux.md Mục 13.4 & 13.6)
        // Không hiện avatar đang cười nếu đang ở cảnh báo guardrail đỏ hoặc lỗi hệ thống
        if (!hasGuardrail && !hasError) {
            ThinkingAvatar(isStreaming = message.isStreaming)
            Spacer(modifier = Modifier.width(8.dp))
        }

        Surface(
            color = statusColors.brandMintSoft,
            shape = RoundedCornerShape(16.dp, 16.dp, 16.dp, 4.dp),
            modifier = Modifier
                .weight(1f, fill = false)
                .widthIn(max = 330.dp)
                .border(
                    width = 1.dp,
                    color = MaterialTheme.colorScheme.outline,
                    shape = RoundedCornerShape(16.dp, 16.dp, 16.dp, 4.dp)
                )
        ) {
            Column(
                modifier = Modifier.padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                // Tiêu đề bong bóng
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = if (message.isStreaming) "Lavi • Đang suy nghĩ…" else "Trợ lý Lavi",
                        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                        color = MaterialTheme.colorScheme.primary
                    )
                    if (message.latencyMs != null && message.latencyMs > 0) {
                        Text(
                            text = "${"%.1f".format(message.latencyMs / 1000f)}s",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }

                // 1. Nhãn chế độ ngoại tuyến (ui-ux.md Mục 6.5)
                if (message.isOfflineFallback) {
                    Surface(
                        color = statusColors.statusConfusionBg,
                        shape = RoundedCornerShape(6.dp)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = Icons.Default.CloudOff,
                                contentDescription = null,
                                tint = statusColors.statusConfusion,
                                modifier = Modifier.size(14.dp)
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(
                                text = "Đang dùng hướng dẫn lưu sẵn",
                                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                                color = statusColors.statusConfusion
                            )
                        }
                    }
                }

                // 2. Cảnh báo đỏ PHI — BẮT BUỘC nằm TRÊN câu trả lời (screens.md Mục 5)
                if (hasGuardrail) {
                    Surface(
                        color = statusColors.statusUncertainBg,
                        shape = RoundedCornerShape(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            modifier = Modifier.padding(10.dp),
                            verticalAlignment = Alignment.Top
                        ) {
                            Icon(
                                imageVector = Icons.Default.GppBad,
                                contentDescription = "Cảnh báo an toàn cách ly",
                                tint = statusColors.statusUncertain,
                                modifier = Modifier
                                    .padding(top = 2.dp)
                                    .size(18.dp)
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(
                                    text = "Chốt chặn an toàn thời gian cách ly (PHI)",
                                    style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold),
                                    color = statusColors.statusUncertain
                                )
                                Text(
                                    text = "Hệ thống đã chặn gợi ý thuốc hóa học có nguy cơ gây tồn dư khi sắp thu hoạch. Ưu tiên biện pháp cơ học và sinh học an toàn.",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurface
                                )
                            }
                        }
                    }
                }

                // 3. Quá trình suy luận ReAct (thu gọn mặc định)
                if (message.traceSteps.isNotEmpty()) {
                    ReasoningStepsCard(steps = message.traceSteps)
                }

                // 4. Banner bản nháp [DRAFT_RECOMMENDATION] (KHÔNG có nút tạo đơn - BUG-106)
                if (message.isDraft) {
                    Surface(
                        color = statusColors.statusConfusionBg,
                        shape = RoundedCornerShape(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            modifier = Modifier.padding(8.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = Icons.Default.Warning,
                                contentDescription = null,
                                tint = statusColors.statusConfusion,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(
                                text = "Đề xuất nháp — Cần bạn kiểm tra kỹ theo tình hình vườn trước khi áp dụng",
                                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Medium),
                                color = statusColors.statusConfusion
                            )
                        }
                    }
                }

                // 5. Nội dung câu trả lời (Markdown an toàn, không HTML thô)
                if (message.text.isNotBlank()) {
                    MarkdownText(
                        markdown = if (message.isStreaming) "${message.text} ▍" else message.text,
                        color = MaterialTheme.colorScheme.onSurface,
                        baseStyle = MaterialTheme.typography.bodyLarge
                    )
                } else if (message.isStreaming) {
                    Text(
                        text = "Lavi đang tra cứu tri thức khuyến nông và thời tiết…",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }

                // 6. Ảnh minh họa triệu chứng (`reference_images`)
                if (message.referenceImages.isNotEmpty()) {
                    ReferenceImagesSection(
                        images = message.referenceImages,
                        resolveMediaUrl = resolveMediaUrl,
                        onZoom = { zoomedImage = it }
                    )
                }

                // 7. Thẻ sản phẩm gợi ý (`suggested_products` — bấm mở Cửa hàng, không tạo đơn tự động)
                if (message.suggestedProducts.isNotEmpty()) {
                    SuggestedProductsSection(
                        products = message.suggestedProducts,
                        resolveMediaUrl = resolveMediaUrl,
                        onProductClick = onProductClick
                    )
                }

                // 8. Trích dẫn nguồn gọn (Điều 25 Luật SHTT)
                if (message.citations.isNotEmpty()) {
                    CitationsSection(citations = message.citations)
                }

                // 9. Báo lỗi gián đoạn + nút Thử lại (giữ nguyên phần chữ đã nhận)
                if (!message.interruptedError.isNullOrBlank()) {
                    Surface(
                        color = statusColors.statusUncertainBg,
                        shape = RoundedCornerShape(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(10.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Text(
                                text = message.interruptedError,
                                style = MaterialTheme.typography.bodyMedium,
                                color = statusColors.statusUncertain
                            )
                            OutlinedButton(
                                onClick = onRetry,
                                shape = RoundedCornerShape(8.dp)
                            ) {
                                Icon(Icons.Default.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(modifier = Modifier.width(6.dp))
                                Text("Thử lại")
                            }
                        }
                    }
                }
            }
        }
    }

    zoomedImage?.let { img ->
        ReferenceImageZoomDialog(
            image = img,
            resolvedUrl = resolveMediaUrl(img.imageUrl),
            onDismiss = { zoomedImage = null }
        )
    }
}

@Composable
private fun ThinkingAvatar(isStreaming: Boolean) {
    val statusColors = LocalLavitreeStatusColors.current
    val borderAlpha = if (isStreaming) {
        val transition = rememberInfiniteTransition(label = "lavi_glow")
        val anim by transition.animateFloat(
            initialValue = 0.25f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(
                animation = tween(durationMillis = 800),
                repeatMode = RepeatMode.Reverse
            ),
            label = "lavi_glow_alpha"
        )
        anim
    } else {
        0f
    }

    Box(
        modifier = Modifier
            .size(36.dp)
            .clip(CircleShape)
            .background(statusColors.brandMintSoft)
            .border(
                width = if (isStreaming) 2.5.dp else 1.dp,
                color = if (isStreaming) statusColors.brandGlow.copy(alpha = borderAlpha) else statusColors.brandMint,
                shape = CircleShape
            )
            .padding(2.dp),
        contentAlignment = Alignment.Center
    ) {
        Image(
            painter = painterResource(id = R.drawable.lavi_avatar),
            contentDescription = null,
            modifier = Modifier.size(30.dp)
        )
    }
}

@Composable
private fun ReasoningStepsCard(steps: List<TraceStepItem>) {
    val statusColors = LocalLavitreeStatusColors.current
    var expanded by remember { mutableStateOf(false) }

    Surface(
        color = statusColors.infoBg,
        shape = RoundedCornerShape(8.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(8.dp)) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { expanded = !expanded },
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(
                    imageVector = Icons.Default.Psychology,
                    contentDescription = null,
                    tint = statusColors.info,
                    modifier = Modifier.size(16.dp)
                )
                Spacer(modifier = Modifier.width(6.dp))
                Text(
                    text = "Xem cách Trợ lý suy luận (${steps.size} bước)",
                    style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                    color = statusColors.info,
                    modifier = Modifier.weight(1f)
                )
                Icon(
                    imageVector = if (expanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                    contentDescription = null,
                    tint = statusColors.info,
                    modifier = Modifier.size(18.dp)
                )
            }
            if (expanded) {
                Spacer(modifier = Modifier.height(6.dp))
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    steps.forEach { step ->
                        Row(verticalAlignment = Alignment.Top) {
                            Icon(
                                imageVector = if (step.isCompleted) Icons.Default.CheckCircle else Icons.Default.HourglassTop,
                                contentDescription = null,
                                tint = statusColors.info,
                                modifier = Modifier
                                    .padding(top = 2.dp)
                                    .size(14.dp)
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = step.title,
                                    style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                                    color = MaterialTheme.colorScheme.onSurface
                                )
                                if (!step.detail.isNullOrBlank()) {
                                    Text(
                                        text = step.detail,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        maxLines = 4,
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
}

@Composable
private fun ReferenceImagesSection(
    images: List<ReferenceImageDto>,
    resolveMediaUrl: (String?) -> String?,
    onZoom: (ReferenceImageDto) -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            text = "Ảnh minh họa triệu chứng tham khảo",
            style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(images) { img ->
                val url = resolveMediaUrl(img.imageUrl)
                Card(
                    onClick = { onZoom(img) },
                    shape = RoundedCornerShape(10.dp),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    modifier = Modifier.width(156.dp)
                ) {
                    Column {
                        if (url != null) {
                            AsyncImage(
                                model = url,
                                contentDescription = img.caption ?: "Ảnh triệu chứng",
                                contentScale = ContentScale.Crop,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(92.dp)
                            )
                        }
                        Column(modifier = Modifier.padding(8.dp)) {
                            Text(
                                text = img.caption?.takeIf { it.isNotBlank() } ?: "Ảnh triệu chứng thực địa",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                            if (!img.credit.isNullOrBlank()) {
                                Text(
                                    text = img.credit,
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

@Composable
private fun SuggestedProductsSection(
    products: List<SuggestedProductDto>,
    resolveMediaUrl: (String?) -> String?,
    onProductClick: (SuggestedProductDto) -> Unit
) {
    val statusColors = LocalLavitreeStatusColors.current
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            text = "Vật tư liên quan được nhắc tới",
            style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(products, key = { "${it.productId}_${it.productName}" }) { prod ->
                val imgUrl = resolveMediaUrl(prod.imageUrl)
                Card(
                    onClick = { onProductClick(prod) },
                    shape = RoundedCornerShape(10.dp),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    modifier = Modifier.width(196.dp)
                ) {
                    Column(
                        modifier = Modifier.padding(10.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            if (imgUrl != null) {
                                AsyncImage(
                                    model = imgUrl,
                                    contentDescription = prod.productName,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier
                                        .size(44.dp)
                                        .clip(RoundedCornerShape(8.dp))
                                )
                            } else {
                                Box(
                                    modifier = Modifier
                                        .size(44.dp)
                                        .clip(RoundedCornerShape(8.dp))
                                        .background(MaterialTheme.colorScheme.primaryContainer),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Icon(
                                        imageVector = Icons.Default.ShoppingBag,
                                        contentDescription = null,
                                        tint = MaterialTheme.colorScheme.primary,
                                        modifier = Modifier.size(22.dp)
                                    )
                                }
                            }
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = prod.productName.orEmpty(),
                                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                        }

                        if (!prod.activeIngredient.isNullOrBlank()) {
                            Text(
                                text = prod.activeIngredient,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }

                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            if (prod.phiDays != null) {
                                Surface(
                                    color = statusColors.statusConfusionBg,
                                    shape = RoundedCornerShape(9999.dp)
                                ) {
                                    Text(
                                        text = "PHI ${prod.phiDays} ngày",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = statusColors.statusConfusion,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
                                    )
                                }
                            }
                            if (prod.rainResistant) {
                                Surface(
                                    color = statusColors.statusOkBg,
                                    shape = RoundedCornerShape(9999.dp)
                                ) {
                                    Text(
                                        text = "Kháng mưa",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = statusColors.statusOk,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
                                    )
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
private fun CitationsSection(citations: List<CitationDto>) {
    val context = LocalContext.current
    var expanded by remember { mutableStateOf(false) }

    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        HorizontalDivider(color = MaterialTheme.colorScheme.outline)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable { expanded = !expanded },
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                imageVector = Icons.Default.Info,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(14.dp)
            )
            Spacer(modifier = Modifier.width(6.dp))
            Text(
                text = "Nguồn tham khảo (${citations.size})",
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.weight(1f)
            )
            Icon(
                imageVector = if (expanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(16.dp)
            )
        }

        if (expanded) {
            citations.forEach { cit ->
                val safeUrl = FormatUtils.safeExternalUrl(cit.sourceUrl)
                Surface(
                    onClick = {
                        if (safeUrl != null) {
                            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl)))
                        }
                    },
                    enabled = safeUrl != null,
                    color = MaterialTheme.colorScheme.surface,
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(8.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                text = cit.sourceTitle?.takeIf { it.isNotBlank() } ?: "Tài liệu khuyến nông",
                                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                                color = MaterialTheme.colorScheme.onSurface,
                                modifier = Modifier.weight(1f),
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Surface(
                                color = MaterialTheme.colorScheme.primaryContainer,
                                shape = RoundedCornerShape(4.dp)
                            ) {
                                Text(
                                    text = if (cit.isVerbatim) "Nguyên văn" else "Tóm tắt",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                                )
                            }
                            if (safeUrl != null) {
                                Spacer(modifier = Modifier.width(4.dp))
                                Icon(
                                    imageVector = Icons.AutoMirrored.Filled.OpenInNew,
                                    contentDescription = "Mở bài gốc",
                                    tint = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.size(14.dp)
                                )
                            }
                        }
                        if (!cit.organization.isNullOrBlank()) {
                            Text(
                                text = cit.organization,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        if (!cit.excerpt.isNullOrBlank()) {
                            val excerptDisplay = if (cit.isVerbatim) "\"${cit.excerpt}\"" else cit.excerpt
                            Text(
                                text = excerptDisplay,
                                style = MaterialTheme.typography.labelSmall.copy(
                                    fontStyle = if (cit.isVerbatim) FontStyle.Italic else FontStyle.Normal
                                ),
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 3,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ReferenceImageZoomDialog(
    image: ReferenceImageDto,
    resolvedUrl: String?,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    val safeSource = FormatUtils.safeExternalUrl(image.sourceUrl)

    Dialog(onDismissRequest = onDismiss) {
        Card(
            shape = RoundedCornerShape(14.dp),
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(
                modifier = Modifier.padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Ảnh minh họa triệu chứng",
                        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold)
                    )
                    IconButton(onClick = onDismiss) {
                        Icon(Icons.Default.Close, contentDescription = "Đóng")
                    }
                }
                if (resolvedUrl != null) {
                    AsyncImage(
                        model = resolvedUrl,
                        contentDescription = image.caption,
                        contentScale = ContentScale.Fit,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(260.dp)
                            .clip(RoundedCornerShape(10.dp))
                    )
                }
                if (!image.caption.isNullOrBlank()) {
                    Text(text = image.caption, style = MaterialTheme.typography.bodyMedium)
                }
                if (!image.credit.isNullOrBlank()) {
                    Text(
                        text = "Nguồn ảnh: ${image.credit}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                if (safeSource != null) {
                    OutlinedButton(
                        onClick = {
                            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(safeSource)))
                        },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(Icons.AutoMirrored.Filled.OpenInNew, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Xem bài gốc")
                    }
                }
            }
        }
    }
}
