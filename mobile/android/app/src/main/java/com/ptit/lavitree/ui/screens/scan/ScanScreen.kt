package com.ptit.lavitree.ui.screens.scan

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.PhotoLibrary
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Warning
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
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.ptit.lavitree.ui.components.ErrorStateView
import com.ptit.lavitree.ui.components.PlantPicker
import com.ptit.lavitree.ui.components.UnsupportedPlantDialog
import com.ptit.lavitree.ui.theme.LocalLavitreeStatusColors
import com.ptit.lavitree.viewmodel.DiagnoseViewModel

/**
 * Màn hình Chụp / Chọn ảnh Khám lá (M-02 — `docs/spec/screens.md`):
 * - Chụp trực tiếp bằng CameraX (BUG-102) hoặc chọn từ Android Photo Picker (không cần quyền READ_MEDIA_IMAGES).
 * - Xoay đúng chiều EXIF & nén ≤ 1600px trước khi gửi (BUG-58).
 * - Kiểm tra độ sáng & độ nét trước khi gửi (FEAT-01), cho phép "Chụp lại" hoặc "Vẫn gửi".
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ScanScreen(
    diagnoseViewModel: DiagnoseViewModel,
    isAuthenticated: Boolean,
    onNavigateToLogin: () -> Unit,
    onBack: () -> Unit,
    onNavigateToResult: () -> Unit
) {
    val context = LocalContext.current
    val state by diagnoseViewModel.uiState.collectAsState()
    val statusColors = LocalLavitreeStatusColors.current

    var localCameraError by remember { mutableStateOf<String?>(null) }

    val photoPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia()
    ) { uri ->
        if (uri != null) {
            localCameraError = null
            diagnoseViewModel.onImagePickedFromGallery(context, uri)
        }
    }

    val launchGallery: () -> Unit = {
        photoPickerLauncher.launch(
            PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
        )
    }

    if (state.showUnsupportedPlant) {
        UnsupportedPlantDialog(
            isAuthenticated = isAuthenticated,
            isSending = state.isSendingToExpert,
            errorMessage = state.unsupportedPlantError,
            initialNotes = state.notes,
            onSend = { name, notes -> diagnoseViewModel.sendOtherPlantToExpert(name, notes) },
            onLogin = {
                diagnoseViewModel.dismissUnsupportedPlant()
                onNavigateToLogin()
            },
            onDismiss = { diagnoseViewModel.dismissUnsupportedPlant() }
        )
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("Chụp / Khám lá cây", style = MaterialTheme.typography.titleLarge) },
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
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (state.selectedPreviewUri == null && !state.isPreparingImage) {
                // Chế độ ngắm chụp CameraX trực tiếp
                CameraViewfinder(
                    onImageCaptured = { capturedFile ->
                        localCameraError = null
                        diagnoseViewModel.onImageCapturedByCamera(context, capturedFile)
                    },
                    onCaptureError = { msg -> localCameraError = msg },
                    onPickFromGallery = launchGallery,
                    modifier = Modifier.weight(1f)
                )

                state.otherPlantSentMessage?.let { sent ->
                    Text(text = sent, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.primary)
                }
                val err = localCameraError ?: state.errorMessage
                if (!err.isNullOrBlank()) {
                    ErrorStateView(message = err)
                }
            } else {
                // Chế độ xem lại ảnh sau khi chụp/chọn + cảnh báo FEAT-01 + ghi chú + nút phân tích
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(280.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .background(MaterialTheme.colorScheme.surfaceVariant),
                        contentAlignment = Alignment.Center
                    ) {
                        if (state.isPreparingImage) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                CircularProgressIndicator()
                                Spacer(modifier = Modifier.height(10.dp))
                                Text(
                                    text = "Đang chuẩn hóa ảnh lá...",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        } else {
                            AsyncImage(
                                model = state.selectedPreviewUri,
                                contentDescription = "Ảnh lá cây vừa chọn",
                                contentScale = ContentScale.Fit,
                                modifier = Modifier.fillMaxSize()
                            )
                        }
                    }

                    // Cảnh báo FEAT-01 (ảnh tối / rung mờ) TRƯỚC KHI GỬI
                    val quality = state.qualityReport
                    if (quality != null && quality.hasWarning) {
                        Card(
                            shape = RoundedCornerShape(12.dp),
                            colors = CardDefaults.cardColors(containerColor = statusColors.statusConfusionBg),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(
                                modifier = Modifier.padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Icon(
                                        imageVector = Icons.Default.Warning,
                                        contentDescription = null,
                                        tint = statusColors.statusConfusion,
                                        modifier = Modifier.size(20.dp)
                                    )
                                    Spacer(modifier = Modifier.width(8.dp))
                                    Text(
                                        text = "Cảnh báo chất lượng ảnh",
                                        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                                        color = statusColors.statusConfusion
                                    )
                                }
                                quality.warningMessages.forEach { warn ->
                                    Text(
                                        text = "• $warn",
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = MaterialTheme.colorScheme.onSurface
                                    )
                                }
                            }
                        }
                    }

                    state.errorMessage?.let { err ->
                        ErrorStateView(message = err)
                    }

                    OutlinedTextField(
                        value = state.notes,
                        onValueChange = { diagnoseViewModel.onNotesChanged(it) },
                        label = { Text("Ghi chú thêm về vườn (tùy chọn)") },
                        placeholder = { Text("Ví dụ: Lá bị đốm từ 2 ngày trước, trời vừa mưa...") },
                        maxLines = 3,
                        shape = RoundedCornerShape(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    )
                }

                // Thanh thao tác 1 tay dưới đáy
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        OutlinedButton(
                            onClick = { diagnoseViewModel.clearSelectedImage() },
                            enabled = !state.isAnalyzing,
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier
                                .weight(1f)
                                .heightIn(min = 48.dp)
                        ) {
                            Icon(Icons.Default.CameraAlt, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Chụp lại")
                        }
                        OutlinedButton(
                            onClick = launchGallery,
                            enabled = !state.isAnalyzing,
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier
                                .weight(1f)
                                .heightIn(min = 48.dp)
                        ) {
                            Icon(Icons.Default.PhotoLibrary, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Đổi ảnh")
                        }
                    }

                    PlantPicker(
                        choice = state.plantChoice,
                        onChoice = { diagnoseViewModel.onPlantChosen(it) },
                        enabled = !state.isPreparingImage && !state.isAnalyzing
                    )

                    val hasQualityWarning = state.qualityReport?.hasWarning == true
                    Button(
                        onClick = { diagnoseViewModel.analyzeSelectedImage(onNavigateToResult) },
                        enabled = !state.isPreparingImage && !state.isAnalyzing &&
                            state.selectedPreviewUri != null && state.plantChoice != null,
                        shape = RoundedCornerShape(8.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 52.dp)
                    ) {
                        if (state.isAnalyzing) {
                            CircularProgressIndicator(
                                color = MaterialTheme.colorScheme.onPrimary,
                                strokeWidth = 2.dp,
                                modifier = Modifier.size(20.dp)
                            )
                            Spacer(modifier = Modifier.width(10.dp))
                            Text("Đang phân tích ảnh lá...")
                        } else {
                            if (hasQualityWarning) {
                                Icon(Icons.Default.Refresh, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(modifier = Modifier.width(8.dp))
                                Text("Vẫn gửi phân tích", fontWeight = FontWeight.SemiBold)
                            } else {
                                Text("Phân tích lá cây", fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                }
            }
        }
    }
}
