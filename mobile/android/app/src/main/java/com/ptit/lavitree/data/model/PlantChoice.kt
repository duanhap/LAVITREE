package com.ptit.lavitree.data.model

/** Một lựa chọn trong ô "Đây là cây gì?". */
data class PlantOption(val key: String, val name: String)

/**
 * 14 cây Lavi biết (cùng danh sách `features/diagnose/plants.ts` trên web), cộng "Cây khác" và "Không biết".
 * Cây khác thì không gọi máy nhận diện, vì máy buộc phải chọn một trong 14 cây nên sẽ đoán sai.
 */
object PlantChoice {
    const val OTHER = "other"
    const val UNKNOWN = "unknown"

    val plants: List<PlantOption> = listOf(
        PlantOption("Tomato", "Cà chua"),
        PlantOption("Potato", "Khoai tây"),
        PlantOption("Corn_(maize)", "Ngô (bắp)"),
        PlantOption("Pepper,_bell", "Ớt chuông"),
        PlantOption("Grape", "Nho"),
        PlantOption("Apple", "Táo"),
        PlantOption("Orange", "Cam, cây có múi"),
        PlantOption("Strawberry", "Dâu tây"),
        PlantOption("Soybean", "Đậu nành"),
        PlantOption("Squash", "Bí đỏ, bí ngô"),
        PlantOption("Peach", "Đào"),
        PlantOption("Cherry_(including_sour)", "Anh đào (cherry)"),
        PlantOption("Blueberry", "Việt quất"),
        PlantOption("Raspberry", "Mâm xôi")
    )

    val options: List<PlantOption> = plants +
        PlantOption(OTHER, "Cây khác") +
        PlantOption(UNKNOWN, "Không biết cây gì")

    fun nameOf(choice: String?): String? = options.firstOrNull { it.key == choice }?.name

    /** Mã cây gửi kèm ảnh; "Cây khác", "Không biết" hoặc chưa chọn thì null. */
    fun hintOf(choice: String?): String? = plants.firstOrNull { it.key == choice }?.key

    /** Tin gửi chuyên gia kèm ảnh cây Lavi chưa học (cùng câu với web). */
    fun expertMessage(plantName: String, notes: String): String {
        val name = plantName.trim().ifEmpty { "cây chưa rõ tên" }
        return listOf("Nhờ chuyên gia xem ảnh lá: $name (Lavi chưa học cây này).", notes.trim())
            .filter { it.isNotEmpty() }
            .joinToString("\n")
    }
}

/** Phản hồi `POST /api/v1/expert-threads/general`. */
data class ExpertThreadRef(val id: String? = null)
