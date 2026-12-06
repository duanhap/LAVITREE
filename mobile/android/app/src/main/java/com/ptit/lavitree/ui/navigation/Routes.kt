package com.ptit.lavitree.ui.navigation

import android.net.Uri

/**
 * Khai báo tập trung toàn bộ tuyến điều hướng của ứng dụng Android (đồng bộ 5 tab Web AppShell).
 */
object Routes {
    // 5 Tab gốc cố định (screens.md Mục 3)
    const val HOME = "home"
    const val HANDBOOK = "handbook"
    const val CHAT = "chat"
    const val STORE = "store"
    const val ACCOUNT = "account"

    // Các màn con chi tiết
    const val SCAN = "scan"
    const val RESULT = "result"
    const val HISTORY = "history"
    const val HISTORY_DETAIL = "history/{id}"
    const val HANDBOOK_DETAIL = "handbook/{classCode}"
    const val PRODUCT_DETAIL = "store/{productId}"
    const val ORDERS = "orders"
    const val LOGIN = "login"
    const val REGISTER = "register"

    const val CHAT_WITH_ARGS = "chat?diseaseCode={diseaseCode}&diseaseName={diseaseName}"
    const val LOGIN_WITH_NEXT = "login?next={next}"
    const val REGISTER_WITH_NEXT = "register?next={next}"

    fun chat(diseaseCode: String? = null, diseaseName: String? = null): String {
        val code = Uri.encode(diseaseCode.orEmpty())
        val name = Uri.encode(diseaseName.orEmpty())
        return "chat?diseaseCode=$code&diseaseName=$name"
    }

    fun handbookDetail(classCode: String): String =
        "handbook/${Uri.encode(classCode)}"

    fun historyDetail(diagnosisId: String): String =
        "history/${Uri.encode(diagnosisId)}"

    fun productDetail(productId: Int): String =
        "store/$productId"

    fun login(nextRoute: String? = null): String =
        "login?next=${Uri.encode(nextRoute.orEmpty())}"

    fun register(nextRoute: String? = null): String =
        "register?next=${Uri.encode(nextRoute.orEmpty())}"

    val topLevelTabRoutes: Set<String> = setOf(
        HOME,
        HANDBOOK,
        CHAT,
        CHAT_WITH_ARGS,
        STORE,
        ACCOUNT
    )
}
