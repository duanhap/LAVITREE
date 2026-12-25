package com.ptit.lavitree.viewmodel

import android.content.Context
import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.ptit.lavitree.data.model.AgentSseEvent
import com.ptit.lavitree.data.model.AppResult
import com.ptit.lavitree.data.model.ChatAnswerFormatting
import com.ptit.lavitree.data.model.ChatMessageItem
import com.ptit.lavitree.data.model.ChatRequest
import com.ptit.lavitree.data.model.ChatSessionSummaryDto
import com.ptit.lavitree.data.model.FarmerProfileDto
import com.ptit.lavitree.data.model.ImageContextDto
import com.ptit.lavitree.data.model.ImageContextTopDto
import com.ptit.lavitree.data.model.TraceStepItem
import com.ptit.lavitree.data.model.TraceStepType
import com.ptit.lavitree.data.model.UpsertFarmerProfileRequest
import com.ptit.lavitree.data.model.PlantChoice
import com.ptit.lavitree.data.repository.AuthRepository
import com.ptit.lavitree.data.repository.ChatRepository
import com.ptit.lavitree.data.repository.DiagnosisRepository
import com.ptit.lavitree.ui.components.FormatUtils
import com.ptit.lavitree.ui.diagnose.ImagePreparation
import com.ptit.lavitree.ui.diagnose.ImageQualityReport
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID

data class ChatUiState(
    val conversationId: String? = null,
    val messages: List<ChatMessageItem> = emptyList(),
    val inputText: String = "",
    val location: String = "",
    val harvestDaysInput: String = "",
    val diseaseCode: String? = null,
    val diseaseDisplayName: String? = null,
    val isStreaming: Boolean = false,
    val isAnalyzingAttachment: Boolean = false,
    val attachedPreviewUri: Uri? = null,
    val attachedQualityReport: ImageQualityReport? = null,
    /** Cây người dùng chọn cho ảnh này; null = chưa chọn */
    val plantChoice: String? = null,
    val showUnsupportedPlant: Boolean = false,
    val isSendingToExpert: Boolean = false,
    val unsupportedPlantError: String? = null,
    val bannerMessage: String? = null,
    val showGuestLimitLoginCta: Boolean = false,
    // Persistent Chat Sessions (TASK-14)
    val sessions: List<ChatSessionSummaryDto> = emptyList(),
    val isLoadingSessions: Boolean = false,
    val sessionsError: String? = null,
    val isLoadingSessionDetail: Boolean = false,
    // Farmer Profile (TASK-14)
    val farmerProfile: FarmerProfileDto? = null,
    val isLoadingProfile: Boolean = false,
    val isSavingProfile: Boolean = false,
    val profileError: String? = null,
    val profileSavedNotice: String? = null
)

class ChatViewModel(
    private val chatRepository: ChatRepository,
    private val diagnosisRepository: DiagnosisRepository,
    private val authRepository: AuthRepository
) : ViewModel() {

    private val _uiState = MutableStateFlow(ChatUiState())
    val uiState: StateFlow<ChatUiState> = _uiState.asStateFlow()

    private var activeStreamJob: Job? = null
    private var preparedAttachFile: File? = null
    private var expertClientId: String = UUID.randomUUID().toString()
    private var lastObservedUserId: String? = null
    private var lastFailedPrompt: String? = null

    init {
        viewModelScope.launch {
            authRepository.session.collect { session ->
                val newUserId = if (session != null && !session.isExpired()) session.user.id else null
                if (newUserId != lastObservedUserId) {
                    val hadPreviousSession = lastObservedUserId != null
                    lastObservedUserId = newUserId
                    // Đổi tài khoản hoặc đăng xuất -> hủy stream đang chạy & xóa sạch ngữ cảnh phiên cũ
                    stopStreaming(markStoppedByUser = false)
                    clearAttachedImage()
                    if (newUserId == null) {
                        _uiState.update {
                            ChatUiState(
                                location = if (hadPreviousSession) "" else it.location,
                                diseaseCode = if (hadPreviousSession) null else it.diseaseCode,
                                diseaseDisplayName = if (hadPreviousSession) null else it.diseaseDisplayName
                            )
                        }
                    } else {
                        // Vừa đăng nhập: đặt mới cuộc trò chuyện (tránh dùng conversation_id của khách gây 403)
                        _uiState.update {
                            it.copy(
                                conversationId = null,
                                messages = if (hadPreviousSession) emptyList() else it.messages,
                                bannerMessage = null,
                                showGuestLimitLoginCta = false
                            )
                        }
                        loadSessions()
                        loadFarmerProfile()
                    }
                }
            }
        }
    }

    fun applyDiseaseContext(classCode: String?, diseaseName: String?) {
        val code = classCode?.trim()?.takeIf { it.isNotEmpty() } ?: return
        val friendly = diseaseName?.trim()?.takeIf { it.isNotEmpty() }
            ?.let { FormatUtils.cleanDatasetCodes(it, code) }
            ?.takeIf { it.isNotBlank() }
            ?: FormatUtils.friendlyNameFromClassCode(code)

        _uiState.update {
            it.copy(
                diseaseCode = code,
                diseaseDisplayName = friendly
            )
        }
    }

    fun clearDiseaseContext() {
        _uiState.update { it.copy(diseaseCode = null, diseaseDisplayName = null) }
    }

    fun onInputChanged(value: String) {
        if (value.length <= 2000) {
            _uiState.update { it.copy(inputText = value) }
        }
    }

    fun onLocationChanged(value: String) {
        if (value.length <= 120) {
            _uiState.update { it.copy(location = value) }
        }
    }

    fun onHarvestDaysChanged(value: String) {
        val digitsOnly = value.filter { it.isDigit() }.take(4)
        _uiState.update { it.copy(harvestDaysInput = digitsOnly) }
    }

    fun clearBanner() {
        _uiState.update { it.copy(bannerMessage = null, showGuestLimitLoginCta = false) }
    }

    fun startNewConversation() {
        stopStreaming(markStoppedByUser = false)
        clearAttachedImage()
        lastFailedPrompt = null
        _uiState.update {
            it.copy(
                conversationId = null,
                messages = emptyList(),
                bannerMessage = null,
                showGuestLimitLoginCta = false
            )
        }
    }

    fun onAttachImagePicked(context: Context, uri: Uri) {
        viewModelScope.launch {
            deleteAttachedTempFile()
            _uiState.update {
                it.copy(
                    attachedPreviewUri = uri,
                    attachedQualityReport = null,
                    plantChoice = null,
                    bannerMessage = null
                )
            }
            val prepared = withContext(Dispatchers.IO) {
                ImagePreparation.prepareImageFromUri(context, uri)
            }
            when (prepared) {
                is AppResult.Success -> {
                    preparedAttachFile = prepared.data.file
                    _uiState.update {
                        it.copy(
                            attachedPreviewUri = Uri.fromFile(prepared.data.file),
                            attachedQualityReport = prepared.data.quality
                        )
                    }
                }
                is AppResult.Error -> {
                    _uiState.update {
                        it.copy(
                            attachedPreviewUri = null,
                            attachedQualityReport = null,
                            bannerMessage = prepared.message
                        )
                    }
                }
            }
        }
    }

    fun clearAttachedImage() {
        deleteAttachedTempFile()
        _uiState.update {
            it.copy(
                attachedPreviewUri = null,
                attachedQualityReport = null,
                plantChoice = null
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
        val file = preparedAttachFile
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
                    clearAttachedImage()
                    _uiState.update {
                        it.copy(isSendingToExpert = false, showUnsupportedPlant = false, inputText = "", bannerMessage = "Đã gửi ảnh cho chuyên gia. Bạn xem câu trả lời ở mục Hỏi chuyên gia trên trang web Lavitree.")
                    }
                }
                is AppResult.Error -> _uiState.update {
                    it.copy(isSendingToExpert = false, unsupportedPlantError = res.message)
                }
            }
        }
    }

    fun sendQuickQuestion(question: String) {
        _uiState.update { it.copy(inputText = question) }
        sendMessage()
    }

    fun retryLastMessage() {
        val prompt = lastFailedPrompt ?: return
        _uiState.update { it.copy(inputText = prompt) }
        sendMessage()
    }

    fun sendMessage() {
        val state = _uiState.value
        if (state.isStreaming || state.isAnalyzingAttachment) return

        val rawText = state.inputText.trim()
        val attachFile = preparedAttachFile
        if (rawText.isEmpty() && attachFile == null) return

        val plantChoice = state.plantChoice
        if (attachFile != null && plantChoice == null) {
            _uiState.update { it.copy(bannerMessage = "Bạn chọn cây trong ảnh trước nhé. Không rõ thì chọn \"Không biết cây gì\".") }
            return
        }
        if (attachFile != null && plantChoice == PlantChoice.OTHER) {
            _uiState.update { it.copy(showUnsupportedPlant = true) }
            return
        }

        val messageToSend = rawText.ifEmpty {
            "Lavi giúp mình xem ảnh lá cây này bị bệnh gì và hướng xử lý an toàn nhé."
        }
        val parsedHarvestDays = state.harvestDaysInput.toIntOrNull()?.coerceIn(0, 3650)
        val trimmedLocation = state.location.trim().takeIf { it.isNotEmpty() }
        val localAttachUri = state.attachedPreviewUri

        lastFailedPrompt = messageToSend
        _uiState.update {
            it.copy(
                inputText = "",
                bannerMessage = null,
                showGuestLimitLoginCta = false
            )
        }

        val userMsgId = "user_${UUID.randomUUID()}"
        val assistantMsgId = "assistant_${UUID.randomUUID()}"

        // Nếu có ảnh lá đính kèm: đi qua POST /api/v1/diagnose trước (TASK-25)
        if (attachFile != null && attachFile.exists()) {
            activeStreamJob = viewModelScope.launch {
                _uiState.update {
                    it.copy(
                        isAnalyzingAttachment = true,
                        attachedPreviewUri = null,
                        attachedQualityReport = null,
                        plantChoice = null,
                        messages = it.messages + ChatMessageItem(
                            id = userMsgId,
                            isUser = true,
                            text = messageToSend,
                            localImageUri = localAttachUri,
                            imageDiagnosisSummary = "Đang phân tích ảnh lá..."
                        )
                    )
                }

                val diagResult = try {
                    diagnosisRepository.diagnoseLeaf(attachFile, notes = null, plant = PlantChoice.hintOf(plantChoice))
                } finally {
                    deleteAttachedTempFile()
                }

                _uiState.update { it.copy(isAnalyzingAttachment = false) }

                when (diagResult) {
                    is AppResult.Error -> {
                        updateMessage(userMsgId) { it.copy(imageDiagnosisSummary = "Không phân tích được ảnh") }
                        _uiState.update {
                            it.copy(
                                inputText = messageToSend,
                                bannerMessage = diagResult.message
                            )
                        }
                        return@launch
                    }
                    is AppResult.Success -> {
                        val diag = diagResult.data
                        val top = diag.result
                        if (diag.isOod || top == null || top.classCode.isNullOrBlank()) {
                            val warn = FormatUtils.cleanDatasetCodes(diag.effectiveWarning())
                                .ifBlank { "Ảnh không phải lá cây trong phạm vi hỗ trợ. Vui lòng chụp lại rõ chiếc lá rồi gửi lại." }
                            updateMessage(userMsgId) { it.copy(imageDiagnosisSummary = "Không nhận diện được lá cây") }
                            _uiState.update {
                                it.copy(
                                    messages = it.messages + ChatMessageItem(
                                        id = assistantMsgId,
                                        isUser = false,
                                        text = warn
                                    )
                                )
                            }
                            return@launch
                        }

                        val cleanDisease = FormatUtils.cleanDatasetCodes(top.diseaseName, top.classCode)
                            .ifBlank { FormatUtils.friendlyNameFromClassCode(top.classCode) }
                        val cleanPlant = FormatUtils.cleanDatasetCodes(top.plantName, top.classCode)
                        val summary = "$cleanPlant • $cleanDisease (${FormatUtils.formatConfidencePercent(top.confidence)})"
                        updateMessage(userMsgId) { it.copy(imageDiagnosisSummary = summary) }

                        val top3 = top.top3.orEmpty()
                            .filter { !it.classCode.isNullOrBlank() }
                            .take(3)
                            .map { item ->
                                ImageContextTopDto(
                                    classCode = item.classCode!!,
                                    diseaseName = FormatUtils.cleanDatasetCodes(item.diseaseName, item.classCode),
                                    confidence = item.confidence.coerceIn(0f, 1f)
                                )
                            }

                        val imageContext = ImageContextDto(
                            classCode = top.classCode,
                            diseaseName = cleanDisease,
                            plantName = cleanPlant,
                            confidence = top.confidence.coerceIn(0f, 1f),
                            isUncertain = diag.isUncertain || top.isUncertain,
                            confusionGroup = top.confusionGroup,
                            top3 = top3
                        )

                        _uiState.update {
                            it.copy(
                                diseaseCode = top.classCode,
                                diseaseDisplayName = cleanDisease
                            )
                        }

                        launchSseStream(
                            assistantMsgId = assistantMsgId,
                            originalPrompt = messageToSend,
                            request = ChatRequest(
                                message = messageToSend,
                                conversationId = _uiState.value.conversationId,
                                location = trimmedLocation,
                                harvestDaysLeft = parsedHarvestDays,
                                currentDiseaseCode = top.classCode,
                                imageContext = imageContext
                            )
                        )
                    }
                }
            }
            return
        }

        // Gửi câu hỏi văn bản thuần
        _uiState.update {
            it.copy(
                messages = it.messages + ChatMessageItem(
                    id = userMsgId,
                    isUser = true,
                    text = messageToSend
                )
            )
        }

        activeStreamJob = viewModelScope.launch {
            launchSseStream(
                assistantMsgId = assistantMsgId,
                originalPrompt = messageToSend,
                request = ChatRequest(
                    message = messageToSend,
                    conversationId = _uiState.value.conversationId,
                    location = trimmedLocation,
                    harvestDaysLeft = parsedHarvestDays,
                    currentDiseaseCode = _uiState.value.diseaseCode
                )
            )
        }
    }

    private suspend fun launchSseStream(
        assistantMsgId: String,
        originalPrompt: String,
        request: ChatRequest
    ) {
        _uiState.update {
            it.copy(
                isStreaming = true,
                messages = it.messages + ChatMessageItem(
                    id = assistantMsgId,
                    isUser = false,
                    text = "",
                    isStreaming = true
                )
            )
        }

        var receivedFinal = false
        // Giữ bản gốc để nhận ra nhãn [DRAFT_RECOMMENDATION] bị cắt qua nhiều token
        val rawAnswer = StringBuilder()

        try {
            chatRepository.streamChat(request).collect { event ->
                when (event) {
                    is AgentSseEvent.TraceStart -> {
                        if (!event.conversationId.isNullOrBlank()) {
                            _uiState.update { it.copy(conversationId = event.conversationId) }
                        }
                        updateMessage(assistantMsgId) { it.copy(traceId = event.traceId) }
                    }
                    is AgentSseEvent.Thought -> {
                        val cleaned = FormatUtils.cleanDatasetCodes(event.thought)
                        if (cleaned.isNotBlank()) {
                            updateMessage(assistantMsgId) { msg ->
                                msg.copy(
                                    traceSteps = msg.traceSteps + TraceStepItem(
                                        step = event.step,
                                        type = TraceStepType.THOUGHT,
                                        title = "Suy luận bước ${event.step}",
                                        detail = cleaned,
                                        isCompleted = true
                                    )
                                )
                            }
                        }
                    }
                    is AgentSseEvent.Action -> {
                        val label = FormatUtils.agentToolDisplayName(event.tool)
                        updateMessage(assistantMsgId) { msg ->
                            msg.copy(
                                traceSteps = msg.traceSteps + TraceStepItem(
                                    step = event.step,
                                    type = TraceStepType.ACTION,
                                    title = label,
                                    detail = event.paramsSummary,
                                    isCompleted = false
                                )
                            )
                        }
                    }
                    is AgentSseEvent.Observation -> {
                        updateMessage(assistantMsgId) { msg ->
                            val updatedSteps = msg.traceSteps.toMutableList()
                            val lastActionIdx = updatedSteps.indexOfLast {
                                it.type == TraceStepType.ACTION && !it.isCompleted
                            }
                            if (lastActionIdx >= 0) {
                                val target = updatedSteps[lastActionIdx]
                                updatedSteps[lastActionIdx] = target.copy(
                                    isCompleted = true,
                                    detail = event.resultSummary ?: target.detail
                                )
                            } else {
                                updatedSteps.add(
                                    TraceStepItem(
                                        step = event.step,
                                        type = TraceStepType.OBSERVATION,
                                        title = "Kết quả bước ${event.step}",
                                        detail = event.resultSummary,
                                        isCompleted = true
                                    )
                                )
                            }
                            msg.copy(traceSteps = updatedSteps)
                        }
                    }
                    is AgentSseEvent.Delta -> {
                        rawAnswer.append(event.token)
                        val (isDraft, visibleText) =
                            ChatAnswerFormatting.extractDraftTag(rawAnswer.toString())
                        updateMessage(assistantMsgId) { msg ->
                            msg.copy(text = visibleText, isDraft = isDraft && visibleText.isNotBlank())
                        }
                    }
                    is AgentSseEvent.FinalAnswer -> {
                        receivedFinal = true
                        val (isDraft, cleanAnswer) = ChatAnswerFormatting.extractDraftTag(event.answer)
                        val displayAnswer = FormatUtils.cleanDatasetCodes(cleanAnswer)
                        updateMessage(assistantMsgId) { msg ->
                            msg.copy(
                                traceId = event.traceId ?: msg.traceId,
                                text = displayAnswer,
                                isDraft = isDraft,
                                guardrailTriggered = event.guardrailTriggered,
                                isOfflineFallback = event.isOfflineFallback,
                                citations = event.citations,
                                referenceImages = event.referenceImages,
                                suggestedProducts = event.suggestedProducts,
                                latencyMs = event.totalLatencyMs,
                                isStreaming = false,
                                interruptedError = null,
                                traceSteps = msg.traceSteps.map { it.copy(isCompleted = true) }
                            )
                        }
                        if (authRepository.isLoggedIn()) {
                            loadSessions()
                        }
                    }
                    is AgentSseEvent.StreamError -> {
                        handleStreamError(
                            assistantMsgId = assistantMsgId,
                            originalPrompt = originalPrompt,
                            errorMessage = event.message,
                            httpCode = event.httpCode
                        )
                        receivedFinal = true
                    }
                }
            }
        } finally {
            _uiState.update { it.copy(isStreaming = false) }
            if (!receivedFinal) {
                // Stream đóng bất thường trước khi nhận final_answer
                updateMessage(assistantMsgId) { msg ->
                    if (msg.isStreaming) {
                        msg.copy(
                            isStreaming = false,
                            interruptedError = msg.interruptedError ?: "Kết nối bị gián đoạn trước khi hoàn tất câu trả lời."
                        )
                    } else {
                        msg
                    }
                }
            }
        }
    }

    private fun handleStreamError(
        assistantMsgId: String,
        originalPrompt: String,
        errorMessage: String,
        httpCode: Int?
    ) {
        when (httpCode) {
            410, 403 -> {
                // Phiên đã xóa (410) hoặc không thuộc quyền sở hữu (403, vd khách đăng nhập giữa chừng)
                // Bỏ conversation_id cũ, giữ câu hỏi trong ô nhập để người dùng tự gửi lại
                removeMessageIfEmpty(assistantMsgId)
                _uiState.update {
                    it.copy(
                        conversationId = null,
                        inputText = originalPrompt,
                        bannerMessage = "Phiên hội thoại cũ không còn khả dụng. Mình đã chuyển sang cuộc trò chuyện mới, bạn bấm gửi lại nhé."
                    )
                }
            }
            429 -> {
                removeMessageIfEmpty(assistantMsgId)
                val isGuest = !authRepository.isLoggedIn()
                _uiState.update {
                    it.copy(
                        inputText = originalPrompt,
                        bannerMessage = if (isGuest) {
                            "Bạn đã dùng hết 5 lượt hỏi miễn phí hôm nay cho chế độ Khách. Đăng nhập để tiếp tục trò chuyện cùng Lavi."
                        } else {
                            errorMessage
                        },
                        showGuestLimitLoginCta = isGuest
                    )
                }
            }
            else -> {
                // Mất mạng / lỗi giữa chừng -> giữ phần chữ đã nhận + dòng báo gián đoạn + nút Thử lại
                updateMessage(assistantMsgId) { msg ->
                    msg.copy(
                        isStreaming = false,
                        interruptedError = errorMessage
                    )
                }
            }
        }
    }

    fun stopStreaming(markStoppedByUser: Boolean = true) {
        activeStreamJob?.cancel()
        activeStreamJob = null
        _uiState.update { state ->
            state.copy(
                isStreaming = false,
                isAnalyzingAttachment = false,
                messages = state.messages.map { msg ->
                    if (msg.isStreaming) {
                        msg.copy(
                            isStreaming = false,
                            interruptedError = if (markStoppedByUser) "Bạn đã dừng phản hồi." else null
                        )
                    } else {
                        msg
                    }
                }
            )
        }
    }

    // ======================== PHIÊN CHAT BỀN VỮNG (TASK-14) ========================

    fun loadSessions() {
        if (!authRepository.isLoggedIn()) return
        viewModelScope.launch {
            _uiState.update { it.copy(isLoadingSessions = true, sessionsError = null) }
            when (val res = chatRepository.listSessions(limit = 30)) {
                is AppResult.Success -> {
                    _uiState.update {
                        it.copy(
                            sessions = res.data,
                            isLoadingSessions = false,
                            sessionsError = null
                        )
                    }
                }
                is AppResult.Error -> {
                    _uiState.update {
                        it.copy(
                            isLoadingSessions = false,
                            sessionsError = res.message
                        )
                    }
                }
            }
        }
    }

    fun openSession(conversationId: String, onLoaded: () -> Unit = {}) {
        if (!authRepository.isLoggedIn()) return
        stopStreaming(markStoppedByUser = false)
        viewModelScope.launch {
            _uiState.update { it.copy(isLoadingSessionDetail = true, bannerMessage = null) }
            when (val res = chatRepository.getSessionDetail(conversationId)) {
                is AppResult.Success -> {
                    val detail = res.data
                    val mappedMessages = detail.messages.orEmpty()
                        .sortedBy { it.sequenceNumber }
                        .map { m ->
                            val isUser = m.role.equals("user", ignoreCase = true)
                            val (isDraft, cleanText) = if (!isUser) {
                                ChatAnswerFormatting.extractDraftTag(m.content)
                            } else {
                                false to m.content
                            }
                            val meta = m.metadata
                            ChatMessageItem(
                                id = m.id ?: "hist_${m.sequenceNumber}",
                                isUser = isUser,
                                text = FormatUtils.cleanDatasetCodes(cleanText, detail.diseaseCode),
                                traceId = meta?.traceId,
                                citations = meta?.citations.orEmpty(),
                                referenceImages = meta?.referenceImages.orEmpty(),
                                suggestedProducts = meta?.suggestedProducts.orEmpty(),
                                isDraft = isDraft,
                                guardrailTriggered = meta?.guardrailTriggered,
                                isOfflineFallback = meta?.isOfflineFallback == true
                            )
                        }

                    val diseaseCode = detail.diseaseCode?.takeIf { it.isNotBlank() }
                    val friendlyDisease = diseaseCode?.let { FormatUtils.friendlyNameFromClassCode(it) }

                    _uiState.update {
                        it.copy(
                            conversationId = detail.conversationId,
                            messages = mappedMessages,
                            location = detail.location ?: it.location,
                            harvestDaysInput = detail.harvestDaysLeft?.toString() ?: "",
                            diseaseCode = diseaseCode,
                            diseaseDisplayName = friendlyDisease,
                            isLoadingSessionDetail = false
                        )
                    }
                    onLoaded()
                }
                is AppResult.Error -> {
                    _uiState.update {
                        it.copy(
                            isLoadingSessionDetail = false,
                            bannerMessage = res.message
                        )
                    }
                }
            }
        }
    }

    fun deleteSession(conversationId: String) {
        if (!authRepository.isLoggedIn()) return
        viewModelScope.launch {
            when (val res = chatRepository.deleteSession(conversationId)) {
                is AppResult.Success -> {
                    _uiState.update { state ->
                        val deletedActive = state.conversationId == conversationId
                        state.copy(
                            sessions = state.sessions.filterNot { it.conversationId == conversationId },
                            conversationId = if (deletedActive) null else state.conversationId,
                            messages = if (deletedActive) emptyList() else state.messages
                        )
                    }
                }
                is AppResult.Error -> {
                    _uiState.update { it.copy(sessionsError = res.message) }
                }
            }
        }
    }

    // ======================== HỒ SƠ NÔNG DÂN / NGỮ CẢNH VƯỜN (TASK-14) ========================

    fun loadFarmerProfile() {
        if (!authRepository.isLoggedIn()) return
        viewModelScope.launch {
            _uiState.update { it.copy(isLoadingProfile = true, profileError = null, profileSavedNotice = null) }
            when (val res = chatRepository.getFarmerProfile()) {
                is AppResult.Success -> {
                    val profile = res.data
                    _uiState.update { state ->
                        state.copy(
                            farmerProfile = profile,
                            isLoadingProfile = false,
                            profileError = null,
                            location = state.location.ifBlank { profile.defaultLocation.orEmpty() }
                        )
                    }
                }
                is AppResult.Error -> {
                    _uiState.update {
                        it.copy(isLoadingProfile = false, profileError = res.message)
                    }
                }
            }
        }
    }

    fun saveFarmerProfile(
        defaultLocation: String,
        cropsRaw: String,
        isVietGap: Boolean,
        isOrganic: Boolean,
        farmNotes: String,
        onSaved: () -> Unit = {}
    ) {
        if (!authRepository.isLoggedIn()) return
        val cropList = cropsRaw
            .split(",", ";", "\n")
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .distinct()
            .take(20)

        val request = UpsertFarmerProfileRequest(
            defaultLocation = defaultLocation.trim().takeIf { it.isNotEmpty() },
            primaryCrops = cropList,
            isVietGap = isVietGap,
            isOrganic = isOrganic,
            farmNotes = farmNotes.trim().takeIf { it.isNotEmpty() }
        )

        viewModelScope.launch {
            _uiState.update { it.copy(isSavingProfile = true, profileError = null, profileSavedNotice = null) }
            when (val res = chatRepository.updateFarmerProfile(request)) {
                is AppResult.Success -> {
                    _uiState.update { state ->
                        state.copy(
                            farmerProfile = res.data,
                            isSavingProfile = false,
                            profileSavedNotice = "Đã lưu hồ sơ vườn thành công.",
                            location = res.data.defaultLocation ?: state.location
                        )
                    }
                    onSaved()
                }
                is AppResult.Error -> {
                    _uiState.update {
                        it.copy(isSavingProfile = false, profileError = res.message)
                    }
                }
            }
        }
    }

    private fun updateMessage(id: String, transform: (ChatMessageItem) -> ChatMessageItem) {
        _uiState.update { state ->
            state.copy(
                messages = state.messages.map { msg ->
                    if (msg.id == id) transform(msg) else msg
                }
            )
        }
    }

    private fun removeMessageIfEmpty(id: String) {
        _uiState.update { state ->
            state.copy(
                messages = state.messages.filterNot { it.id == id && it.text.isBlank() }
            )
        }
    }

    private fun deleteAttachedTempFile() {
        preparedAttachFile?.let { file ->
            if (file.exists()) file.delete()
        }
        preparedAttachFile = null
    }

    override fun onCleared() {
        super.onCleared()
        activeStreamJob?.cancel()
        deleteAttachedTempFile()
    }

    class Factory(
        private val chatRepository: ChatRepository,
        private val diagnosisRepository: DiagnosisRepository,
        private val authRepository: AuthRepository
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return ChatViewModel(chatRepository, diagnosisRepository, authRepository) as T
        }
    }
}
