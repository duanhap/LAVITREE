package com.ptit.lavitree

import android.content.Context
import android.content.ContextWrapper
import android.content.SharedPreferences

/** Context tối thiểu trên JVM: chỉ cung cấp SharedPreferences trong bộ nhớ. */
internal class FakeContext : ContextWrapper(null) {
    private val stores = mutableMapOf<String, SharedPreferences>()
    override fun getApplicationContext(): Context = this
    override fun getSharedPreferences(name: String, mode: Int): SharedPreferences =
        stores.getOrPut(name) { InMemoryPrefs() }
}

private class InMemoryPrefs : SharedPreferences, SharedPreferences.Editor {
    private val map = mutableMapOf<String, Any?>()
    override fun getAll(): MutableMap<String, *> = map
    override fun getString(key: String, defValue: String?): String? = map[key] as? String ?: defValue
    override fun getStringSet(key: String, defValues: MutableSet<String>?): MutableSet<String>? = defValues
    override fun getInt(key: String, defValue: Int): Int = map[key] as? Int ?: defValue
    override fun getLong(key: String, defValue: Long): Long = map[key] as? Long ?: defValue
    override fun getFloat(key: String, defValue: Float): Float = map[key] as? Float ?: defValue
    override fun getBoolean(key: String, defValue: Boolean): Boolean = map[key] as? Boolean ?: defValue
    override fun contains(key: String): Boolean = map.containsKey(key)
    override fun edit(): SharedPreferences.Editor = this
    override fun registerOnSharedPreferenceChangeListener(l: SharedPreferences.OnSharedPreferenceChangeListener?) = Unit
    override fun unregisterOnSharedPreferenceChangeListener(l: SharedPreferences.OnSharedPreferenceChangeListener?) = Unit
    override fun putString(key: String, value: String?) = apply { map[key] = value }
    override fun putStringSet(key: String, values: MutableSet<String>?) = apply { map[key] = values }
    override fun putInt(key: String, value: Int) = apply { map[key] = value }
    override fun putLong(key: String, value: Long) = apply { map[key] = value }
    override fun putFloat(key: String, value: Float) = apply { map[key] = value }
    override fun putBoolean(key: String, value: Boolean) = apply { map[key] = value }
    override fun remove(key: String) = apply { map.remove(key) }
    override fun clear() = apply { map.clear() }
    override fun commit(): Boolean = true
    override fun apply() = Unit
}
