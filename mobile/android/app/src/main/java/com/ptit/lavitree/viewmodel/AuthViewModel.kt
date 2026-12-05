package com.ptit.lavitree.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.ptit.lavitree.data.model.AppResult
import com.ptit.lavitree.data.model.UserDto
import com.ptit.lavitree.data.repository.AuthRepository
import com.ptit.lavitree.ui.components.FormatUtils
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class AuthUiState(
    val user: UserDto? = null,
    val isAuthenticated: Boolean = false,
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
    val infoMessage: String? = null
)

class AuthViewModel(
    private val authRepository: AuthRepository,
    private val onCancelActiveStreams: () -> Unit
) : ViewModel() {

    private val _uiState = MutableStateFlow(AuthUiState())
    val uiState: StateFlow<AuthUiState> = _uiState.asStateFlow()

    init {
        viewModelScope.launch {
            authRepository.session.collect { session ->
                val active = session != null && !session.isExpired()
                _uiState.update { state ->
                    state.copy(
                        user = if (active) session?.user else null,
                        isAuthenticated = active
                    )
                }
            }
        }

        viewModelScope.launch {
            authRepository.sessionExpiredEvents.collect {
                _uiState.update {
                    it.copy(
                        user = null,
                        isAuthenticated = false,
                        infoMessage = "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."
                    )
                }
            }
        }
    }

    fun clearMessages() {
        _uiState.update { it.copy(errorMessage = null, infoMessage = null) }
    }

    fun login(email: String, password: String, onSuccess: () -> Unit) {
        val trimmedEmail = email.trim()
        if (!FormatUtils.isValidEmail(trimmedEmail)) {
            _uiState.update { it.copy(errorMessage = "Vui lòng nhập đúng định dạng email.") }
            return
        }
        if (password.isBlank()) {
            _uiState.update { it.copy(errorMessage = "Vui lòng nhập mật khẩu.") }
            return
        }

        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null, infoMessage = null) }
            // Hủy stream của phiên trước (nếu có) trước khi đổi tài khoản
            onCancelActiveStreams()
            when (val res = authRepository.login(trimmedEmail, password)) {
                is AppResult.Success -> {
                    _uiState.update {
                        it.copy(
                            user = res.data,
                            isAuthenticated = true,
                            isLoading = false,
                            errorMessage = null
                        )
                    }
                    onSuccess()
                }
                is AppResult.Error -> {
                    _uiState.update {
                        it.copy(isLoading = false, errorMessage = res.message)
                    }
                }
            }
        }
    }

    fun register(
        fullName: String,
        email: String,
        phone: String,
        password: String,
        confirmPassword: String,
        onSuccess: () -> Unit
    ) {
        val trimmedName = fullName.trim()
        val trimmedEmail = email.trim()
        val trimmedPhone = phone.trim()

        val validationError = when {
            trimmedName.length < 2 -> "Họ và tên cần tối thiểu 2 ký tự."
            !FormatUtils.isValidEmail(trimmedEmail) -> "Định dạng email không hợp lệ."
            trimmedPhone.isNotEmpty() && !FormatUtils.isValidVietnamesePhone(trimmedPhone) ->
                "Số di động Việt Nam gồm 10 chữ số, bắt đầu bằng 03, 05, 07, 08 hoặc 09."
            FormatUtils.validatePassword(password) != null -> FormatUtils.validatePassword(password)
            password != confirmPassword -> "Mật khẩu nhập lại chưa khớp."
            else -> null
        }

        if (validationError != null) {
            _uiState.update { it.copy(errorMessage = validationError) }
            return
        }

        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null, infoMessage = null) }
            onCancelActiveStreams()
            when (val res = authRepository.register(trimmedEmail, password, trimmedName, trimmedPhone)) {
                is AppResult.Success -> {
                    _uiState.update {
                        it.copy(
                            user = res.data,
                            isAuthenticated = true,
                            isLoading = false,
                            errorMessage = null
                        )
                    }
                    onSuccess()
                }
                is AppResult.Error -> {
                    _uiState.update {
                        it.copy(isLoading = false, errorMessage = res.message)
                    }
                }
            }
        }
    }

    fun refreshProfile() {
        if (!authRepository.isLoggedIn()) return
        viewModelScope.launch {
            authRepository.refreshCurrentUser()
        }
    }

    fun logout() {
        onCancelActiveStreams()
        authRepository.logout()
        _uiState.update {
            it.copy(
                user = null,
                isAuthenticated = false,
                errorMessage = null,
                infoMessage = "Bạn đã đăng xuất."
            )
        }
    }

    class Factory(
        private val authRepository: AuthRepository,
        private val onCancelActiveStreams: () -> Unit
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return AuthViewModel(authRepository, onCancelActiveStreams) as T
        }
    }
}
