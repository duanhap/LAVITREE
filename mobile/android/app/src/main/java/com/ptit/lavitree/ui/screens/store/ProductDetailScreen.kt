package com.ptit.lavitree.ui.screens.store

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.AddShoppingCart
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.ShoppingBag
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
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
import com.ptit.lavitree.ui.components.CardListSkeleton
import com.ptit.lavitree.ui.components.ErrorStateView
import com.ptit.lavitree.ui.components.FormatUtils
import com.ptit.lavitree.ui.theme.LocalLavitreeStatusColors
import com.ptit.lavitree.viewmodel.StoreViewModel

/**
 * Chi tiết vật tư nông nghiệp (M-09 — `GET /api/v1/medicines/{id}` & `/evidence`):
 * - Hiển thị giá + đơn vị tính `unit`, hoạt chất, PHI, kháng mưa, tồn kho.
 * - Hiển thị liều dùng theo từng cây trồng (`usage_profile.plant_rules` — TASK-28/29) và liều bao bì.
 * - Gom nhóm bệnh áp dụng & căn cứ bài báo khuyến nông theo loài cây.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProductDetailScreen(
    productId: Int,
    storeViewModel: StoreViewModel,
    resolveMediaUrl: (String?) -> String?,
    onBack: () -> Unit,
    onOpenHandbook: (classCode: String) -> Unit
) {
    val state by storeViewModel.detailState.collectAsState()
    val context = LocalContext.current
    val statusColors = LocalLavitreeStatusColors.current

    var addedBanner by remember(productId) { mutableStateOf(false) }

    LaunchedEffect(productId) {
        storeViewModel.loadProductDetail(productId)
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        text = state.bundle?.detail?.name ?: "Chi tiết vật tư",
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
        val bundle = state.bundle
        val detail = bundle?.detail
        when {
            state.isLoading -> {
                CardListSkeleton(
                    count = 4,
                    modifier = Modifier
                        .padding(padding)
                        .padding(16.dp)
                )
            }
            !state.errorMessage.isNullOrBlank() || detail == null -> {
                ErrorStateView(
                    message = state.errorMessage ?: "Không tải được thông tin sản phẩm.",
                    onRetry = { storeViewModel.loadProductDetail(productId) },
                    modifier = Modifier
                        .padding(padding)
                        .padding(16.dp)
                )
            }
            else -> {
                val imgUrl = resolveMediaUrl(detail.imageUrl)
                val unitLabel = detail.unit?.takeIf { it.isNotBlank() } ?: "Chai"

                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(padding)
                        .verticalScroll(rememberScrollState())
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp)
                ) {
                    // Ảnh & giá
                    Card(
                        shape = RoundedCornerShape(12.dp),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(200.dp)
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(MaterialTheme.colorScheme.surfaceVariant),
                                contentAlignment = Alignment.Center
                            ) {
                                if (imgUrl != null) {
                                    AsyncImage(
                                        model = imgUrl,
                                        contentDescription = detail.name,
                                        contentScale = ContentScale.Fit,
                                        modifier = Modifier.fillMaxSize()
                                    )
                                } else {
                                    Icon(
                                        imageVector = Icons.Default.ShoppingBag,
                                        contentDescription = null,
                                        tint = MaterialTheme.colorScheme.primary,
                                        modifier = Modifier.size(56.dp)
                                    )
                                }
                            }

                            Text(text = detail.name, style = MaterialTheme.typography.headlineSmall)

                            if (!detail.activeIngredient.isNullOrBlank()) {
                                Text(
                                    text = "Hoạt chất: ${detail.activeIngredient}",
                                    style = MaterialTheme.typography.bodyLarge,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }

                            Text(
                                text = if (detail.price > 0) {
                                    "${FormatUtils.formatCurrencyVnd(detail.price)} / $unitLabel"
                                } else {
                                    "Vật tư tham khảo"
                                },
                                style = MaterialTheme.typography.headlineSmall.copy(fontWeight = FontWeight.Bold),
                                color = MaterialTheme.colorScheme.primary
                            )

                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Surface(
                                    color = MaterialTheme.colorScheme.primaryContainer,
                                    shape = RoundedCornerShape(9999.dp)
                                ) {
                                    Text(
                                        text = detail.medicineType,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.primary,
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                                    )
                                }
                                if (detail.phiDays != null) {
                                    Surface(
                                        color = statusColors.statusConfusionBg,
                                        shape = RoundedCornerShape(9999.dp)
                                    ) {
                                        Text(
                                            text = "Cách ly (PHI): ${detail.phiDays} ngày",
                                            style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                                            color = statusColors.statusConfusion,
                                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                                        )
                                    }
                                }
                            }

                            Text(
                                text = if (detail.canPurchase) "Còn ${detail.stockQuantity} $unitLabel trong kho" else "Hiện chưa mở bán trực tiếp",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )

                            if (addedBanner) {
                                Surface(
                                    color = statusColors.statusOkBg,
                                    shape = RoundedCornerShape(8.dp),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Row(
                                        modifier = Modifier.padding(10.dp),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Icon(
                                            imageVector = Icons.Default.CheckCircle,
                                            contentDescription = null,
                                            tint = statusColors.statusOk,
                                            modifier = Modifier.size(18.dp)
                                        )
                                        Spacer(modifier = Modifier.width(6.dp))
                                        Text(
                                            text = "Đã thêm vào giỏ hàng.",
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = statusColors.statusOk
                                        )
                                    }
                                }
                            }

                            if (detail.canPurchase) {
                                Button(
                                    onClick = {
                                        storeViewModel.addToCart(detail.toCartItem(quantity = 1))
                                        addedBanner = true
                                    },
                                    shape = RoundedCornerShape(8.dp),
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .heightIn(min = 50.dp)
                                ) {
                                    Icon(Icons.Default.AddShoppingCart, contentDescription = null, modifier = Modifier.size(18.dp))
                                    Spacer(modifier = Modifier.width(8.dp))
                                    Text("Thêm vào giỏ hàng", fontWeight = FontWeight.SemiBold)
                                }
                            }
                        }
                    }

                    // Liều lượng theo cây trồng (TASK-28/29) & Liều chung bao bì
                    val plantRules = detail.usageProfile?.plantRules.orEmpty()
                    if (plantRules.isNotEmpty()) {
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
                                    text = "Liều dùng theo từng cây trồng",
                                    style = MaterialTheme.typography.titleLarge,
                                    color = MaterialTheme.colorScheme.primary
                                )
                                plantRules.forEach { (plantName, rule) ->
                                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        Text(
                                            text = plantName,
                                            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold)
                                        )
                                        if (!rule.dosageInstruction.isNullOrBlank()) {
                                            Text(
                                                text = rule.dosageInstruction,
                                                style = MaterialTheme.typography.bodyLarge
                                            )
                                        }
                                    }
                                    HorizontalDivider(color = MaterialTheme.colorScheme.outline)
                                }
                            }
                        }
                    }

                    if (!detail.dosageInstruction.isNullOrBlank()) {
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
                                    text = "Hướng dẫn chung trên bao bì",
                                    style = MaterialTheme.typography.titleLarge
                                )
                                Text(
                                    text = detail.dosageInstruction,
                                    style = MaterialTheme.typography.bodyLarge
                                )
                                detail.usageProfile?.safetyNote?.takeIf { it.isNotBlank() }?.let { note ->
                                    Text(
                                        text = "Lưu ý an toàn: $note",
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = statusColors.statusConfusion
                                    )
                                }
                            }
                        }
                    }

                    // Bệnh áp dụng (gom theo cây trồng)
                    val diseases = detail.diseases.orEmpty()
                    if (diseases.isNotEmpty()) {
                        val groupedByPlant = diseases.groupBy { it.plantName ?: "Cây trồng" }
                        Card(
                            shape = RoundedCornerShape(12.dp),
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(
                                modifier = Modifier.padding(16.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Text("Bệnh hại áp dụng", style = MaterialTheme.typography.titleLarge)
                                groupedByPlant.forEach { (plant, list) ->
                                    Text(
                                        text = plant,
                                        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                                        color = MaterialTheme.colorScheme.primary
                                    )
                                    list.forEach { d ->
                                        val clean = FormatUtils.cleanDatasetCodes(d.diseaseName, d.classCode)
                                            .ifBlank { FormatUtils.friendlyNameFromClassCode(d.classCode) }
                                        Surface(
                                            onClick = { if (d.classCode.isNotBlank()) onOpenHandbook(d.classCode) },
                                            color = MaterialTheme.colorScheme.surfaceVariant,
                                            shape = RoundedCornerShape(8.dp),
                                            modifier = Modifier.fillMaxWidth()
                                        ) {
                                            Text(
                                                text = "• $clean",
                                                style = MaterialTheme.typography.bodyMedium,
                                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp)
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Căn cứ khoa học từ bài báo khuyến nông (`GET /medicines/{id}/evidence`)
                    val evidence = bundle.evidence
                    if (evidence.isNotEmpty()) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("Căn cứ bài báo khuyến nông", style = MaterialTheme.typography.titleLarge)
                            evidence.forEach { ev ->
                                val safeUrl = FormatUtils.safeExternalUrl(ev.sourceUrl)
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
                                    Column(
                                        modifier = Modifier.padding(12.dp),
                                        verticalArrangement = Arrangement.spacedBy(4.dp)
                                    ) {
                                        Row(verticalAlignment = Alignment.CenterVertically) {
                                            Text(
                                                text = ev.sourceTitle ?: "Tài liệu khuyến nông",
                                                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                                                modifier = Modifier.weight(1f)
                                            )
                                            if (safeUrl != null) {
                                                Icon(
                                                    imageVector = Icons.AutoMirrored.Filled.OpenInNew,
                                                    contentDescription = "Mở nguồn",
                                                    tint = MaterialTheme.colorScheme.primary,
                                                    modifier = Modifier.size(16.dp)
                                                )
                                            }
                                        }
                                        if (!ev.organization.isNullOrBlank()) {
                                            Text(
                                                text = ev.organization,
                                                style = MaterialTheme.typography.labelSmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant
                                            )
                                        }
                                        if (!ev.evidenceText.isNullOrBlank()) {
                                            Text(
                                                text = if (ev.isVerbatim) "\"${ev.evidenceText}\"" else ev.evidenceText,
                                                style = MaterialTheme.typography.bodyMedium.copy(
                                                    fontStyle = if (ev.isVerbatim) FontStyle.Italic else FontStyle.Normal
                                                ),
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
        }
    }
}
