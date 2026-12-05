package com.ptit.lavitree.data.local

import android.content.Context
import android.content.SharedPreferences

/**
 * Lưu trữ cục bộ giỏ hàng theo từng tài khoản (không chứa thông tin nhạy cảm).
 * Dữ liệu được tách theo userId (hoặc "guest") để không lẫn giỏ giữa các tài khoản.
 */
class CartStorage(context: Context) {
    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun readCartJson(ownerKey: String): String? =
        prefs.getString(keyFor(ownerKey), null)

    fun writeCartJson(ownerKey: String, json: String) {
        prefs.edit().putString(keyFor(ownerKey), json).apply()
    }

    fun clearCart(ownerKey: String) {
        prefs.edit().remove(keyFor(ownerKey)).apply()
    }

    private fun keyFor(ownerKey: String): String = "cart_${ownerKey.ifBlank { "guest" }}"

    companion object {
        private const val PREFS_NAME = "lavitree_cart_prefs"
    }
}
