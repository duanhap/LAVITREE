package com.ptit.lavitree.ui.screens.chat

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Login
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.AddPhotoAlternate
import androidx.compose.material.icons.filled.Agriculture
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.ptit.lavitree.R
import com.ptit.lavitree.data.model.SuggestedProductDto
import com.ptit.lavitree.ui.components.PlantPicker
import com.ptit.lavitree.ui.components.UnsupportedPlantDialog
import com.ptit.lavitree.ui.theme.LocalLavitreeStatusColors
import com.ptit.lavitree.viewmodel.ChatViewModel

private val QUICK_QUESTIONS = listOf(
    "Chiều nay khu vực tôi có mưa không, có nên phun thuốc không?",
    "Cà chua bị mốc sương, còn 2 ngày nữa thu hoạch thì xử lý thế nào?",
    "Có biện pháp sinh học nào an toàn cho vườn rau không?"
)

/**
 * Màn hình Trợ lý AI Lavi (M-04 — Pha 3, đóng BUG-108):
 * - Streaming SSE trực tiếp (`POST /api/v1/agent/chat`) với nút **Dừng**.
 * - Ngữ cảnh tùy chọn: Địa điểm, Số ngày đến thu hoạch, Bệnh đang gặp (tự điền khi đi từ kết quả khám).
 * - Đính kèm ảnh lá cây (Photo Picker -> kiểm tra FEAT-01 -> `/diagnose` -> `image_context`).
 * - Đồng bộ danh sách phiên chat (`/api/v1/chat/sessions`) & Hồ sơ vườn (`/api/v1/chat/profile`) khi đã đăng nhập.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(
    chatViewModel: ChatViewModel,
    isAuthenticated: Boolean,
    initialDiseaseCode: String? = null,
    initialDiseaseName: String? = null,
    resolveMediaUrl: (String?) -> String?,
    onNavigateToLogin: () -> Unit,
    onNavigateToStore: (SuggestedProductDto) -> Unit
) {
    val context = LocalContext.current
    val state by chatViewModel.uiState.collectAsState()
    val statusColors = LocalLavitreeStatusColors.current
    val listState = rememberLazyListState()

    var showContextEditor by rememberSaveable { mutableStateOf(false) }
    var showSessionsSheet by rememberSaveable { mutableStateOf(false) }
    var showFarmProfileSheet by rememberSaveable { mutableStateOf(false) }

    val attachImageLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia()
    ) { uri ->
        if (uri != null) {
            chatViewModel.onAttachImagePicked(context, uri)
        }
    }

    LaunchedEffect(initialDiseaseCode, initialDiseaseName) {
        if (!initialDiseaseCode.isNullOrBlank()) {
            chatViewModel.applyDiseaseContext(initialDiseaseCode, initialDiseaseName)
        }
    }

    LaunchedEffect(state.messages.size, state.messages.lastOrNull()?.text?.length) {
        if (state.messages.isNotEmpty()) {
            listState.animateScrollToItem(state.messages.lastIndex)
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Image(
                            painter = painterResource(id = R.drawable.lavi_avatar),
                            contentDescription = null,
                            modifier = Modifier
                                .size(34.dp)
                                .clip(CircleShape)
                                .background(statusColors.brandMintSoft)
                                .padding(2.dp)
                        )
                        Spacer(modifier = Modifier.width(10.dp))
                        Column {
                            Text("Trợ lý Lavi", style = MaterialTheme.typography.titleLarge)
                            Text(
                                text = if (isAuthenticated) "Đồng bộ phiên & hồ sơ vườn" else "Chế độ Khách (tối đa 5 lượt/ngày)",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                },
                actions = {
                    if (isAuthenticated) {
                        IconButton(
                            onClick = {
                                chatViewModel.loadFarmerProfile()
                                showFarmProfileSheet = true
                            }
                        ) {
                            Icon(
                                imageVector = Icons.Default.Agriculture,
                                contentDescription = "Hồ sơ vườn",
                                tint = MaterialTheme.colorScheme.primary
                            )
                        }
                        IconButton(
                            onClick = {
                                chatViewModel.loadSessions()
                                showSessionsSheet = true
                            }
                        ) {
                            Icon(
                                imageVector = Icons.Default.History,
                                contentDescription = "Các cuộc trò chuyện đã lưu",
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
            // Thanh tóm tắt ngữ cảnh vườn (Địa điểm · Ngày thu hoạch · Bệnh đang gặp)
            Surface(
                color = MaterialTheme.colorScheme.surface,
                tonalElevation = 1.dp,
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { showContextEditor = !showContextEditor },
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            imageVector = Icons.Default.Tune,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        val summaryParts = buildList {
                            if (state.location.isNotBlank()) add(state.location)
                            if (state.harvestDaysInput.isNotBlank()) add("Thu hoạch: ${state.harvestDaysInput} ngày")
                            if (!state.diseaseDisplayName.isNullOrBlank()) add(state.diseaseDisplayName!!)
                        }
                        Text(
                            text = if (summaryParts.isEmpty()) {
                                "Thêm ngữ cảnh vườn (địa phương, ngày thu hoạch)"
                            } else {
                                summaryParts.joinToString(" • ")
                            },
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.weight(1f)
                        )
                        Icon(
                            imageVector = if (showContextEditor) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
                            contentDescription = "Mở ngữ cảnh vườn",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }

                    if (showContextEditor) {
                        Spacer(modifier = Modifier.height(10.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            OutlinedTextField(
                                value = state.location,
                                onValueChange = { chatViewModel.onLocationChanged(it) },
                                label = { Text("Địa điểm") },
                                placeholder = { Text("Hà Nam") },
                                singleLine = true,
                                leadingIcon = {
                                    Icon(Icons.Default.LocationOn, contentDescription = null, modifier = Modifier.size(18.dp))
                                },
                                shape = RoundedCornerShape(8.dp),
                                modifier = Modifier.weight(1.2f)
                            )
                            OutlinedTextField(
                                value = state.harvestDaysInput,
                                onValueChange = { chatViewModel.onHarvestDaysChanged(it) },
                                label = { Text("Ngày thu hoạch") },
                                placeholder = { Text("vd: 5") },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                shape = RoundedCornerShape(8.dp),
                                modifier = Modifier.weight(0.9f)
                            )
                        }

                        if (!state.diseaseDisplayName.isNullOrBlank()) {
                            Spacer(modifier = Modifier.height(8.dp))
                            Surface(
                                color = MaterialTheme.colorScheme.primaryContainer,
                                shape = RoundedCornerShape(8.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(
                                        text = "Bệnh đang gặp: ${state.diseaseDisplayName}",
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = MaterialTheme.colorScheme.primary,
                                        modifier = Modifier.weight(1f)
                                    )
                                    TextButton(onClick = { chatViewModel.clearDiseaseContext() }) {
                                        Text("Bỏ")
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // Thông báo lỗi / hết lượt Khách / phiên 410-403
            state.bannerMessage?.let { msg ->
                Surface(
                    color = statusColors.statusUncertainBg,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                text = msg,
                                style = MaterialTheme.typography.bodyMedium,
                                color = statusColors.statusUncertain,
                                modifier = Modifier.weight(1f)
                            )
                            IconButton(
                                onClick = { chatViewModel.clearBanner() },
                                modifier = Modifier.size(28.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Close,
                                    contentDescription = "Đóng thông báo",
                                    tint = statusColors.statusUncertain,
                                    modifier = Modifier.size(18.dp)
                                )
                            }
                        }
                        if (state.showGuestLimitLoginCta) {
                            Button(
                                onClick = onNavigateToLogin,
                                shape = RoundedCornerShape(8.dp)
                            ) {
                                Icon(Icons.AutoMirrored.Filled.Login, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(modifier = Modifier.width(6.dp))
                                Text("Đăng nhập để hỏi không giới hạn")
                            }
                        }
                    }
                }
            }

            // Vùng nội dung tin nhắn hoặc màn chào
            if (state.isLoadingSessionDetail) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                    contentAlignment = Alignment.Center
                ) {
                    CircularProgressIndicator()
                }
            } else if (state.messages.isEmpty()) {
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .padding(20.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center
                ) {
                    Image(
                        painter = painterResource(id = R.drawable.lavi_3d_happy),
                        contentDescription = "Lavi – trợ lý cây trồng của Lavitree",
                        modifier = Modifier.size(144.dp)
                    )
                    Spacer(modifier = Modifier.height(12.dp))
                    Text(
                        text = "Chào bạn! Mình là Lavi",
                        style = MaterialTheme.typography.headlineSmall,
                        color = MaterialTheme.colorScheme.onBackground,
                        textAlign = TextAlign.Center
                    )
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = "Bạn có thể hỏi về triệu chứng bệnh lá, dự báo mưa rửa trôi thuốc, hoặc đính kèm ảnh lá để mình kiểm tra giúp.",
                        style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center
                    )
                    Spacer(modifier = Modifier.height(18.dp))
                    LazyRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        contentPadding = PaddingValues(horizontal = 4.dp)
                    ) {
                        items(QUICK_QUESTIONS) { question ->
                            OutlinedButton(
                                onClick = { chatViewModel.sendQuickQuestion(question) },
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.width(240.dp)
                            ) {
                                Text(
                                    text = question,
                                    style = MaterialTheme.typography.bodyMedium,
                                    maxLines = 2
                                )
                            }
                        }
                    }
                }
            } else {
                LazyColumn(
                    state = listState,
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    items(state.messages, key = { it.id }) { msg ->
                        ChatMessageBubble(
                            message = msg,
                            resolveMediaUrl = resolveMediaUrl,
                            onRetry = { chatViewModel.retryLastMessage() },
                            onProductClick = onNavigateToStore
                        )
                    }
                }
            }

            // Xem trước ảnh lá đính kèm + cảnh báo FEAT-01 nếu ảnh tối / rung mờ
            if (state.attachedPreviewUri != null) {
                Surface(
                    color = MaterialTheme.colorScheme.surface,
                    tonalElevation = 2.dp,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            AsyncImage(
                                model = state.attachedPreviewUri,
                                contentDescription = "Ảnh lá chuẩn bị gửi",
                                contentScale = ContentScale.Crop,
                                modifier = Modifier
                                    .size(54.dp)
                                    .clip(RoundedCornerShape(8.dp))
                            )
                            Spacer(modifier = Modifier.width(10.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = "Đã đính kèm ảnh lá cây",
                                    style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold)
                                )
                                Text(
                                    text = "Ảnh sẽ được phân tích bệnh trước khi gửi ngữ cảnh cho Lavi.",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            IconButton(onClick = { chatViewModel.clearAttachedImage() }) {
                                Icon(Icons.Default.Close, contentDescription = "Gỡ ảnh đính kèm")
                            }
                        }

                        PlantPicker(
                            choice = state.plantChoice,
                            onChoice = { chatViewModel.onPlantChosen(it) },
                            enabled = !state.isStreaming && !state.isAnalyzingAttachment
                        )

                        val q = state.attachedQualityReport
                        if (q != null && q.hasWarning) {
                            Surface(
                                color = statusColors.statusConfusionBg,
                                shape = RoundedCornerShape(8.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Row(
                                    modifier = Modifier.padding(8.dp),
                                    verticalAlignment = Alignment.Top
                                ) {
                                    Icon(
                                        imageVector = Icons.Default.Warning,
                                        contentDescription = null,
                                        tint = statusColors.statusConfusion,
                                        modifier = Modifier.size(16.dp)
                                    )
                                    Spacer(modifier = Modifier.width(6.dp))
                                    Text(
                                        text = q.warningMessages.joinToString(" "),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = statusColors.statusConfusion
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // Thanh nhập câu hỏi + Đính kèm ảnh + Gửi / Dừng
            Surface(
                color = MaterialTheme.colorScheme.surface,
                tonalElevation = 4.dp,
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.Bottom
                ) {
                    IconButton(
                        onClick = {
                            attachImageLauncher.launch(
                                PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                            )
                        },
                        enabled = !state.isStreaming && !state.isAnalyzingAttachment,
                        modifier = Modifier.size(48.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.AddPhotoAlternate,
                            contentDescription = "Đính kèm ảnh lá cây",
                            tint = MaterialTheme.colorScheme.primary
                        )
                    }

                    OutlinedTextField(
                        value = state.inputText,
                        onValueChange = { chatViewModel.onInputChanged(it) },
                        placeholder = { Text("Hỏi Lavi về bệnh cây, thời tiết, thuốc...") },
                        maxLines = 4,
                        shape = RoundedCornerShape(20.dp),
                        modifier = Modifier
                            .weight(1f)
                            .heightIn(min = 48.dp)
                    )

                    Spacer(modifier = Modifier.width(8.dp))

                    if (state.isStreaming || state.isAnalyzingAttachment) {
                        IconButton(
                            onClick = { chatViewModel.stopStreaming(markStoppedByUser = true) },
                            modifier = Modifier
                                .size(48.dp)
                                .clip(CircleShape)
                                .background(MaterialTheme.colorScheme.error)
                        ) {
                            Icon(
                                imageVector = Icons.Default.Stop,
                                contentDescription = "Dừng tạo câu trả lời",
                                tint = MaterialTheme.colorScheme.onError
                            )
                        }
                    } else {
                        val canSend = state.inputText.isNotBlank() || state.attachedPreviewUri != null
                        IconButton(
                            onClick = { chatViewModel.sendMessage() },
                            enabled = canSend,
                            modifier = Modifier
                                .size(48.dp)
                                .clip(CircleShape)
                                .background(
                                    if (canSend) MaterialTheme.colorScheme.primary
                                    else MaterialTheme.colorScheme.outline
                                )
                        ) {
                            Icon(
                                imageVector = Icons.AutoMirrored.Filled.Send,
                                contentDescription = "Gửi câu hỏi",
                                tint = MaterialTheme.colorScheme.onPrimary
                            )
                        }
                    }
                }
            }
        }
    }

    if (state.showUnsupportedPlant) {
        UnsupportedPlantDialog(
            isAuthenticated = isAuthenticated,
            isSending = state.isSendingToExpert,
            errorMessage = state.unsupportedPlantError,
            initialNotes = state.inputText,
            onSend = { name, notes -> chatViewModel.sendOtherPlantToExpert(name, notes) },
            onLogin = {
                chatViewModel.dismissUnsupportedPlant()
                onNavigateToLogin()
            },
            onDismiss = { chatViewModel.dismissUnsupportedPlant() }
        )
    }

    if (showSessionsSheet && isAuthenticated) {
        ChatSessionsSheet(
            sessions = state.sessions,
            activeConversationId = state.conversationId,
            isLoading = state.isLoadingSessions,
            errorMessage = state.sessionsError,
            onDismiss = { showSessionsSheet = false },
            onRetry = { chatViewModel.loadSessions() },
            onNewChat = { chatViewModel.startNewConversation() },
            onSelectSession = { convId ->
                chatViewModel.openSession(convId) {
                    showSessionsSheet = false
                }
            },
            onDeleteSession = { convId -> chatViewModel.deleteSession(convId) }
        )
    }

    if (showFarmProfileSheet && isAuthenticated) {
        FarmProfileSheet(
            profile = state.farmerProfile,
            isLoading = state.isLoadingProfile,
            isSaving = state.isSavingProfile,
            errorMessage = state.profileError,
            savedNotice = state.profileSavedNotice,
            onDismiss = { showFarmProfileSheet = false },
            onSave = { loc, crops, vietGap, organic, notes ->
                chatViewModel.saveFarmerProfile(
                    defaultLocation = loc,
                    cropsRaw = crops,
                    isVietGap = vietGap,
                    isOrganic = organic,
                    farmNotes = notes
                )
            }
        )
    }
}
