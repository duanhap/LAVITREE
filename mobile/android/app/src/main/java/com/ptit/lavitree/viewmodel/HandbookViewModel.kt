package com.ptit.lavitree.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.ptit.lavitree.data.model.AppResult
import com.ptit.lavitree.data.model.DiseaseSummaryDto
import com.ptit.lavitree.data.repository.HandbookDiseaseBundle
import com.ptit.lavitree.data.repository.HandbookRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class HandbookListUiState(
    val allDiseases: List<DiseaseSummaryDto> = emptyList(),
    val plantNames: List<String> = emptyList(),
    val selectedPlant: String? = null,
    val searchQuery: String = "",
    val isLoading: Boolean = false,
    val errorMessage: String? = null
) {
    val filteredDiseases: List<DiseaseSummaryDto>
        get() {
            val q = searchQuery.trim().lowercase()
            return allDiseases.filter { item ->
                val matchesPlant = selectedPlant.isNullOrBlank() ||
                    item.plantName.equals(selectedPlant, ignoreCase = true)
                val matchesQuery = q.isEmpty() ||
                    (item.commonNameVi?.lowercase()?.contains(q) == true) ||
                    (item.plantName?.lowercase()?.contains(q) == true) ||
                    (item.pathogenName?.lowercase()?.contains(q) == true)
                matchesPlant && matchesQuery
            }
        }
}

data class HandbookDetailUiState(
    val classCode: String = "",
    val bundle: HandbookDiseaseBundle? = null,
    val isLoading: Boolean = false,
    val errorMessage: String? = null
)

class HandbookViewModel(
    private val handbookRepository: HandbookRepository
) : ViewModel() {

    private val _listState = MutableStateFlow(HandbookListUiState())
    val listState: StateFlow<HandbookListUiState> = _listState.asStateFlow()

    private val _detailState = MutableStateFlow(HandbookDetailUiState())
    val detailState: StateFlow<HandbookDetailUiState> = _detailState.asStateFlow()

    init {
        loadDiseases()
    }

    fun loadDiseases() {
        viewModelScope.launch {
            _listState.update { it.copy(isLoading = true, errorMessage = null) }
            when (val res = handbookRepository.listDiseases()) {
                is AppResult.Success -> {
                    val sorted = res.data.sortedWith(
                        compareBy<DiseaseSummaryDto>({ it.plantName.orEmpty() }, { it.commonNameVi.orEmpty() })
                    )
                    val plants = sorted.mapNotNull { it.plantName?.trim()?.takeIf { n -> n.isNotEmpty() } }
                        .distinct()
                        .sorted()
                    _listState.update {
                        it.copy(
                            allDiseases = sorted,
                            plantNames = plants,
                            isLoading = false,
                            errorMessage = null
                        )
                    }
                }
                is AppResult.Error -> {
                    _listState.update {
                        it.copy(isLoading = false, errorMessage = res.message)
                    }
                }
            }
        }
    }

    fun onPlantSelected(plant: String?) {
        _listState.update { it.copy(selectedPlant = plant) }
    }

    fun onSearchQueryChanged(query: String) {
        _listState.update { it.copy(searchQuery = query) }
    }

    fun loadDiseaseDetail(classCode: String) {
        if (classCode.isBlank()) return
        viewModelScope.launch {
            _detailState.update {
                HandbookDetailUiState(classCode = classCode, isLoading = true)
            }
            when (val res = handbookRepository.loadDiseaseDetailBundle(classCode)) {
                is AppResult.Success -> {
                    _detailState.update {
                        it.copy(bundle = res.data, isLoading = false, errorMessage = null)
                    }
                }
                is AppResult.Error -> {
                    _detailState.update {
                        it.copy(isLoading = false, errorMessage = res.message)
                    }
                }
            }
        }
    }

    class Factory(
        private val handbookRepository: HandbookRepository
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return HandbookViewModel(handbookRepository) as T
        }
    }
}
