package com.ptit.lavitree.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.ptit.lavitree.data.model.AppResult
import com.ptit.lavitree.data.model.DiagnosisHistoryItemDto
import com.ptit.lavitree.data.model.DiagnosisResponse
import com.ptit.lavitree.data.repository.AuthRepository
import com.ptit.lavitree.data.repository.DiagnosisRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class HistoryListUiState(
    val items: List<DiagnosisHistoryItemDto> = emptyList(),
    val totalRecords: Int = 0,
    val currentPage: Int = 1,
    val isLoading: Boolean = false,
    val isLoadingMore: Boolean = false,
    val errorMessage: String? = null
) {
    val hasMore: Boolean get() = items.size < totalRecords
}

data class HistoryDetailUiState(
    val record: DiagnosisResponse? = null,
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
    val isRequestingExpert: Boolean = false,
    val expertSuccessMessage: String? = null,
    val expertErrorMessage: String? = null
)

class HistoryViewModel(
    private val diagnosisRepository: DiagnosisRepository,
    private val authRepository: AuthRepository
) : ViewModel() {

    private val _listState = MutableStateFlow(HistoryListUiState())
    val listState: StateFlow<HistoryListUiState> = _listState.asStateFlow()

    private val _detailState = MutableStateFlow(HistoryDetailUiState())
    val detailState: StateFlow<HistoryDetailUiState> = _detailState.asStateFlow()

    private var lastUserId: String? = null

    init {
        viewModelScope.launch {
            authRepository.session.collect { session ->
                val userId = if (session != null && !session.isExpired()) session.user.id else null
                if (userId != lastUserId) {
                    lastUserId = userId
                    _listState.value = HistoryListUiState()
                    _detailState.value = HistoryDetailUiState()
                }
            }
        }
    }

    fun loadFirstPage() {
        if (!authRepository.isLoggedIn()) return
        viewModelScope.launch {
            _listState.update { it.copy(isLoading = true, errorMessage = null) }
            when (val res = diagnosisRepository.getHistoryPage(page = 1, pageSize = PAGE_SIZE)) {
                is AppResult.Success -> {
                    _listState.update {
                        it.copy(
                            items = res.data.items.orEmpty(),
                            totalRecords = res.data.totalRecords,
                            currentPage = 1,
                            isLoading = false,
                            errorMessage = null
                        )
                    }
                }
                is AppResult.Error -> {
                    _listState.update { it.copy(isLoading = false, errorMessage = res.message) }
                }
            }
        }
    }

    fun loadNextPage() {
        val state = _listState.value
        if (!authRepository.isLoggedIn() || state.isLoading || state.isLoadingMore || !state.hasMore) return
        val nextPage = state.currentPage + 1
        viewModelScope.launch {
            _listState.update { it.copy(isLoadingMore = true) }
            when (val res = diagnosisRepository.getHistoryPage(page = nextPage, pageSize = PAGE_SIZE)) {
                is AppResult.Success -> {
                    _listState.update { current ->
                        val merged = (current.items + res.data.items.orEmpty()).distinctBy { it.id }
                        current.copy(
                            items = merged,
                            totalRecords = res.data.totalRecords,
                            currentPage = nextPage,
                            isLoadingMore = false
                        )
                    }
                }
                is AppResult.Error -> {
                    _listState.update { it.copy(isLoadingMore = false, errorMessage = res.message) }
                }
            }
        }
    }

    fun loadDetail(diagnosisId: String) {
        if (!authRepository.isLoggedIn() || diagnosisId.isBlank()) return
        viewModelScope.launch {
            _detailState.value = HistoryDetailUiState(isLoading = true)
            when (val res = diagnosisRepository.getHistoryDetail(diagnosisId)) {
                is AppResult.Success -> {
                    _detailState.value = HistoryDetailUiState(record = res.data, isLoading = false)
                }
                is AppResult.Error -> {
                    _detailState.value = HistoryDetailUiState(isLoading = false, errorMessage = res.message)
                }
            }
        }
    }

    fun requestExpert(diagnosisId: String, farmerNotes: String?) {
        viewModelScope.launch {
            _detailState.update {
                it.copy(isRequestingExpert = true, expertSuccessMessage = null, expertErrorMessage = null)
            }
            when (val res = diagnosisRepository.requestExpertReview(diagnosisId, farmerNotes)) {
                is AppResult.Success -> {
                    _detailState.update { st ->
                        st.copy(
                            isRequestingExpert = false,
                            expertSuccessMessage = res.data.message ?: "Đã gửi ca khám tới Bác sĩ Cây trồng.",
                            record = st.record?.copy(
                                requiresExpert = true,
                                notes = res.data.farmerNotes ?: st.record.notes
                            )
                        )
                    }
                }
                is AppResult.Error -> {
                    _detailState.update {
                        it.copy(isRequestingExpert = false, expertErrorMessage = res.message)
                    }
                }
            }
        }
    }

    companion object {
        private const val PAGE_SIZE = 12
    }

    class Factory(
        private val diagnosisRepository: DiagnosisRepository,
        private val authRepository: AuthRepository
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return HistoryViewModel(diagnosisRepository, authRepository) as T
        }
    }
}
