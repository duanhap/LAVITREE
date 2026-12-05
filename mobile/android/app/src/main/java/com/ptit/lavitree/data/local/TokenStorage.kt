package com.ptit.lavitree.data.local

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.google.gson.Gson
import com.ptit.lavitree.data.model.AuthSession
import com.ptit.lavitree.data.model.UserDto
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.nio.ByteBuffer
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Giao diện đọc/xóa token an toàn dùng cho AuthInterceptor (dễ kiểm thử unit test trên JVM).
 */
interface SessionTokenStore {
    fun getCurrentToken(): String?

    /**
     * Chỉ xóa phiên nếu token đang lưu trùng khớp đúng [expectedToken], tránh phản hồi 401 trễ
     * từ phiên cũ làm mất phiên mới vừa đăng nhập.
     * Trả về true nếu phiên thực sự bị xóa.
     */
    fun clearIfTokenMatches(expectedToken: String): Boolean
}

/**
 * Lưu trữ JWT và thông tin tài khoản mã hóa bằng Android Keystore (AES-256-GCM).
 *
 * Quy tắc bảo mật (TASK-10 Mục 2):
 * - Không dùng `androidx.security:security-crypto` (đã ngừng phát triển).
 * - Mã hóa AES/GCM/NoPadding bằng khóa nằm trong `AndroidKeyStore`.
 * - Nếu thiết bị gặp lỗi mã hóa hoặc giải mã Keystore: xóa sạch dữ liệu đĩa và CHỈ giữ phiên
 *   trong RAM. Tuyệt đối KHÔNG ghi JWT dạng plaintext xuống SharedPreferences.
 */
class TokenStorage(
    context: Context,
    private val gson: Gson = Gson()
) : SessionTokenStore {

    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private val lock = Any()
    private val _session = MutableStateFlow<AuthSession?>(null)
    val session: StateFlow<AuthSession?> = _session.asStateFlow()

    init {
        _session.value = loadPersistedSession()
    }

    override fun getCurrentToken(): String? {
        val current = _session.value ?: return null
        if (current.isExpired()) {
            clearSession()
            return null
        }
        return current.token
    }

    fun getCurrentSession(): AuthSession? {
        val current = _session.value ?: return null
        if (current.isExpired()) {
            clearSession()
            return null
        }
        return current
    }

    fun saveSession(token: String, user: UserDto, expiresInSeconds: Int) {
        val expiresAt = System.currentTimeMillis() + expiresInSeconds.toLong() * 1000L
        val newSession = AuthSession(token = token, user = user, expiresAtMillis = expiresAt)
        synchronized(lock) {
            _session.value = newSession
            persistEncryptedOrRamOnly(newSession)
        }
    }

    fun updateUser(user: UserDto) {
        synchronized(lock) {
            val current = _session.value ?: return
            val updated = current.copy(user = user)
            _session.value = updated
            persistEncryptedOrRamOnly(updated)
        }
    }

    fun clearSession() {
        synchronized(lock) {
            _session.value = null
            wipeDisk()
        }
    }

    override fun clearIfTokenMatches(expectedToken: String): Boolean {
        synchronized(lock) {
            val current = _session.value ?: return false
            if (current.token != expectedToken) {
                return false
            }
            _session.value = null
            wipeDisk()
            return true
        }
    }

    private fun persistEncryptedOrRamOnly(session: AuthSession) {
        val json = gson.toJson(session)
        val encrypted = encrypt(json)
        if (encrypted != null) {
            prefs.edit().putString(KEY_ENCRYPTED_SESSION, encrypted).apply()
        } else {
            // Lỗi Keystore -> xóa sạch đĩa, chỉ giữ phiên trong RAM (cấm ghi plaintext)
            wipeDisk()
        }
    }

    private fun loadPersistedSession(): AuthSession? {
        val encoded = prefs.getString(KEY_ENCRYPTED_SESSION, null) ?: return null
        val decrypted = decrypt(encoded)
        if (decrypted == null) {
            // Giải mã lỗi (ví dụ đổi khóa hệ thống / dữ liệu hỏng) -> xóa bản lưu
            wipeDisk()
            return null
        }
        return try {
            val parsed = gson.fromJson(decrypted, AuthSession::class.java)
            if (parsed == null || parsed.token.isBlank() || parsed.isExpired()) {
                wipeDisk()
                null
            } else {
                parsed
            }
        } catch (_: Exception) {
            wipeDisk()
            null
        }
    }

    private fun wipeDisk() {
        prefs.edit().remove(KEY_ENCRYPTED_SESSION).apply()
    }

    private fun getOrCreateSecretKey(): SecretKey? {
        return try {
            val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
            val existing = keyStore.getKey(KEY_ALIAS, null) as? SecretKey
            if (existing != null) return existing

            val keyGenerator = KeyGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_AES,
                ANDROID_KEYSTORE
            )
            val spec = KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
            keyGenerator.init(spec)
            keyGenerator.generateKey()
        } catch (_: Exception) {
            null
        }
    }

    private fun encrypt(plainText: String): String? {
        return try {
            val secretKey = getOrCreateSecretKey() ?: return null
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, secretKey)
            val iv = cipher.iv
            val cipherBytes = cipher.doFinal(plainText.toByteArray(Charsets.UTF_8))

            val buffer = ByteBuffer.allocate(4 + iv.size + cipherBytes.size)
            buffer.putInt(iv.size)
            buffer.put(iv)
            buffer.put(cipherBytes)
            Base64.encodeToString(buffer.array(), Base64.NO_WRAP)
        } catch (_: Exception) {
            null
        }
    }

    private fun decrypt(encoded: String): String? {
        return try {
            val secretKey = getOrCreateSecretKey() ?: return null
            val raw = Base64.decode(encoded, Base64.NO_WRAP)
            if (raw.size < 4 + GCM_IV_LENGTH) return null
            val buffer = ByteBuffer.wrap(raw)
            val ivLen = buffer.int
            if (ivLen <= 0 || ivLen > 32 || buffer.remaining() <= ivLen) return null
            val iv = ByteArray(ivLen)
            buffer.get(iv)
            val cipherBytes = ByteArray(buffer.remaining())
            buffer.get(cipherBytes)

            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, secretKey, GCMParameterSpec(GCM_TAG_BITS, iv))
            String(cipher.doFinal(cipherBytes), Charsets.UTF_8)
        } catch (_: Exception) {
            null
        }
    }

    companion object {
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val KEY_ALIAS = "lavitree_jwt_aes_gcm_key"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val GCM_IV_LENGTH = 12
        private const val GCM_TAG_BITS = 128
        private const val PREFS_NAME = "lavitree_secure_session"
        private const val KEY_ENCRYPTED_SESSION = "enc_auth_session_v1"
    }
}
