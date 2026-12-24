package com.ptit.lavitree.viewmodel

import android.content.Context
import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.ptit.lavitree.data.model.AppResult
import com.ptit.lavitree.data.model.DiagnosisResponse
import com.ptit.lavitree.data.model.PlantChoice
import com.ptit.lavitree.data.repository.DiagnosisRepository
import com.ptit.lavitree.ui.diagnose.ImagePreparation
import com.ptit.lavitree.ui.diagnose.ImageQualityReport
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID

data class DiagnoseUiState(
    val selectedPreviewUri: Uri? = null,
    val qualityReport: ImageQualityReport? = null,
    val notes: String = "",
    /** Cây người dùng chọn cho ảnh này; null = chưa chọn */
    val plantChoice: String? = null,
    val showUnsupportedPlant: Boolean = false,
    val isSendingToExpert: Boolean = false,
    val unsupportedPlantError: String? = null,
    val otherPlantSentMessage: String? = null,
    val isPreparingImage: Boolean = false,
    val isAnalyzing: Boolean = false,
    val errorMessage: String? = null,
    val latestResult: DiagnosisResponse? = null,
    val latestLocalImageUri: Uri? = null,
    val isRequestingExpert: Boolean = false,
    val expertSuccessMessage: String? = null,
    val expertErrorMessage: String? = null
)

class DiagnoseViewModel(
    private val diagnosisRepository: DiagnosisRepository
) : ViewModel() {

    private val _uiState = MutableStateFlow(DiagnoseUiState())
    val uiState: StateFlow<DiagnoseUiState> = _uiState.asStateFlow()

    private var preparedFile: File? = null
    private var expertClientId: String = UUID.randomUUID().toString()

    fun onNotesChanged(newNotes: String) {
        if (newNotes.length <= 1000) {
            _uiState.update { it.copy(notes = newNotes) }
        }
    }

    fun onImagePickedFromGallery(context: Context, uri: Uri) {
        viewModelScope.launch {
            deleteTempFile()
            _uiState.update {
                it.copy(
                    selectedPreviewUri = uri,
                    qualityReport = null,
                    plantChoice = null,
                    otherPlantSentMessage = null,
                    isPreparingImage = true,
                    errorMessage = null
                )
            }
            val result = withContext(Dispatchers.IO) {
                ImagePreparation.prepareImageFromUri(context, uri)
            }
            when (result) {
                is AppResult.Success -> {
                    preparedFile = result.data.file
                    _uiState.update {
                        it.copy(
                            selectedPreviewUri = Uri.fromFile(result.data.file),
                            qualityReport = result.data.quality,
                            isPreparingImage = false,
                            errorMessage = null
                        )
                    }
                }
                is AppResult.Error -> {
                    _uiState.update {
                        it.copy(
                            selectedPreviewUri = null,
                            qualityReport = null,
                            isPreparingImage = false,
                            errorMessage = result.message
                        )
                    }
                }
            }
        }
    }

    fun onImageCapturedByCamera(context: Context, rawCaptureFile: File) {
        viewModelScope.launch {
            deleteTempFile()
            _uiState.update {
                it.copy(
                    isPreparingImage = true,
                    qualityReport = null,
                    plantChoice = null,
                    otherPlantSentMessage = null,
                    errorMessage = null
                )
            }
            val result = withContext(Dispatchers.IO) {
                try {
                    ImagePreparation.prepareImageFromFile(context, rawCaptureFile)
                } finally {
                    rawCaptureFile.delete()
                }
            }
            when (result) {
                is AppResult.Success -> {
                    preparedFile = result.data.file
                    _uiState.update {
                        it.copy(
                            selectedPreviewUri = Uri.fromFile(result.data.file),
                            qualityReport = result.data.quality,
                            isPreparingImage = false,
                            errorMessage = null
                        )
                    }
                }
                is AppResult.Error -> {
                    _uiState.update {
                        it.copy(
                            selectedPreviewUri = null,
                            qualityReport = null,
                            isPreparingImage = false,
                            errorMessage = result.message
                        )
                    }
                }
            }
        }
    }

    fun clearSelectedImage() {
        deleteTempFile()
        _uiState.update {
            it.copy(
                selectedPreviewUri = null,
                qualityReport = null,
                errorMessage = null
            )
        }
    }

    fun onPlantChosen(choice: String) {
        _uiState.update {
            it.copy(plantChoice = choice, showUnsupportedPlant = choice == PlantChoice.OTHER, unsupportedPlantError = null)
        }
        if (choice == PlantChoice.OTHER) expertClientId = UUID.randomUUID().toString()
    }

    fun dismissUnsupportedPlant() {
        _uiState.update { it.copy(plantChoice = null, showUnsupportedPlant = false, unsupportedPlantError = null) }
    }

    fun sendOtherPlantToExpert(plantName: String, notes: String) {
        val file = preparedFile
        if (_uiState.value.isSendingToExpert) return
        if (file == null || !file.exists()) {
            _uiState.update { it.copy(unsupportedPlantError = "Ảnh chưa sẵn sàng. Bạn thử lại sau vài giây nhé.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isSendingToExpert = true, unsupportedPlantError = null) }
            val res = diagnosisRepository.askExpertAboutPhoto(file, PlantChoice.expertMessage(plantName, notes), expertClientId)
            when (res) {
                is AppResult.Success -> {
                    clearSelectedImage()
                    _uiState.update {
                        it.copy(isSendingToExpert = false, showUnsupportedPlant = false, otherPlantSentMessage = "Đã gửi ảnh cho chuyên gia. Bạn xem câu trả lời ở mục Hỏi chuyên gia trên trang web Lavitree.")
                    }
                }
                is AppResult.Error -> _uiState.update {
                    it.copy(isSendingToExpert = false, unsupportedPlantError = res.message)
                }
            }
        }
    }

    fun analyzeSelectedImage(onSuccessNavigateToResult: () -> Unit) {
        val fileToSend = preparedFile
        if (fileToSend == null || !fileToSend.exists()) {
            _uiState.update { it.copy(errorMessage = "Vui lòng chụp hoặc chọn ảnh lá trước khi phân tích.") }
            return
        }

        val choice = _uiState.value.plantChoice
        if (choice == null) {
            _uiState.update { it.copy(errorMessage = "Bạn chọn cây trước nhé. Không rõ thì chọn \"Không biết cây gì\".") }
            return
        }
        if (choice == PlantChoice.OTHER) {
            _uiState.update { it.copy(showUnsupportedPlant = true) }
            return
        }

        val currentPreview = _uiState.value.selectedPreviewUri
        val currentNotes = _uiState.value.notes

        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    isAnalyzing = true,
                    errorMessage = null,
                    expertSuccessMessage = null,
                    expertErrorMessage = null
                )
            }
            val result = try {
                diagnosisRepository.diagnoseLeaf(
                    preparedImageFile = fileToSend,
                    notes = currentNotes,
                    plant = PlantChoice.hintOf(choice)
                )
            } finally {
                // Luôn xóa file tạm sau khi gửi lên server (chỉ giữ preview copy cho Guest khi cần)
            }

            when (result) {
                is AppResult.Success -> {
                    // Nếu server đã lưu ảnh gốc trên MinIO (đã đăng nhập), xóa ngay tệp tạm cục bộ
                    val hasRemoteOrig = !result.data.visualEvidence?.originalImageUrl.isNullOrBlank()
                    if (hasRemoteOrig || result.data.isOod) {
                        deleteTempFile()
                    }
                    _uiState.update {
                        it.copy(
                            isAnalyzing = false,
                            latestResult = result.data,
                            latestLocalImageUri = if (hasRemoteOrig || result.data.isOod) null else currentPreview,
                            errorMessage = null
                        )
                    }
                    onSuccessNavigateToResult()
                }
                is AppResult.Error -> {
                    _uiState.update {
                        it.copy(
                            isAnalyzing = false,
                            errorMessage = result.message
                        )
                    }
                }
            }
        }
    }

    fun requestExpertReview(diagnosisId: String, farmerNotes: String?) {
        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    isRequestingExpert = true,
                    expertSuccessMessage = null,
                    expertErrorMessage = null
                )
            }
            when (val res = diagnosisRepository.requestExpertReview(diagnosisId, farmerNotes)) {
                is AppResult.Success -> {
                    _uiState.update { state ->
                        state.copy(
                            isRequestingExpert = false,
                            expertSuccessMessage = res.data.message
                                ?: "Đã gửi thông tin ca bệnh tới Bác sĩ Cây trồng.",
                            latestResult = state.latestResult?.copy(requiresExpert = true)
                        )
                    }
                }
                is AppResult.Error -> {
                    _uiState.update {
                        it.copy(
                            isRequestingExpert = false,
                            expertErrorMessage = res.message
                        )
                    }
                }
            }
        }
    }

    fun resetForNewScan() {
        deleteTempFile()
        _uiState.update {
            it.copy(
                selectedPreviewUri = null,
                qualityReport = null,
                notes = "",
                plantChoice = null,
                showUnsupportedPlant = false,
                unsupportedPlantError = null,
                otherPlantSentMessage = null,
                errorMessage = null,
                latestLocalImageUri = null,
                expertSuccessMessage = null,
                expertErrorMessage = null
            )
        }
    }

    private fun deleteTempFile() {
        preparedFile?.let { file ->
            if (file.exists()) {
                file.delete()
            }
        }
        preparedFile = null
    }

    override fun onCleared() {
        super.onCleared()
        deleteTempFile()
    }

    class Factory(
        private val diagnosisRepository: DiagnosisRepository
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return DiagnoseViewModel(diagnosisRepository) as T
        }
    }
}
