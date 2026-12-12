package com.ptit.lavitree

import com.ptit.lavitree.data.api.LavitreeApiService
import com.ptit.lavitree.data.model.AppResult
import com.ptit.lavitree.data.repository.HandbookRepository
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory

/**
 * TASK-35 bước 4: bệnh chưa có bài biên tập phải hiện trích đoạn tri thức.
 * Core `KnowledgeController.GetSources` trả **mảng JSON thuần, khóa camelCase**, không bọc `{total, sources}`.
 */
class HandbookKnowledgeFallbackTest {

    private lateinit var server: MockWebServer
    private lateinit var repository: HandbookRepository

    @Volatile
    private var sourcesResponse = MockResponse().setBody("[]")

    @Before
    fun setUp() {
        server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty()
                return when {
                    path.startsWith("/api/v1/diseases/by-class/") ->
                        MockResponse().setBody("""{"id":1,"class_code":"Tomato___Early_blight"}""")
                    path.startsWith("/api/v1/handbook/articles/") ->
                        MockResponse().setBody("""{"is_fallback":true,"class_code":"Tomato___Early_blight"}""")
                    path.startsWith("/api/v1/knowledge/sources") -> sourcesResponse
                    path.startsWith("/api/v1/knowledge/images") -> MockResponse().setBody("[]")
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }
        server.start()
        repository = HandbookRepository(
            Retrofit.Builder()
                .baseUrl(server.url("/"))
                .addConverterFactory(GsonConverterFactory.create())
                .build()
                .create(LavitreeApiService::class.java)
        )
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun loadBundle() = runBlocking {
        val result = repository.loadDiseaseDetailBundle("Tomato___Early_blight")
        assertTrue("Kết quả: $result", result is AppResult.Success)
        (result as AppResult.Success).data
    }

    @Test
    fun `fallback doc duoc mang camelCase ma Core tra ve`() {
        sourcesResponse = MockResponse().setBody(
            """
            [{
              "id": "b2b09f7f-bc6b-475d-ac3b-71649b9fe720",
              "modelClass": "Tomato___Early_blight",
              "plantName": "Cà chua",
              "sourceUrl": "https://example.org/bai-viet",
              "sourceTitle": "Bệnh đốm vòng trên cà chua",
              "organization": "Đơn vị khuyến nông",
              "evidenceText": "Vết bệnh có các vòng đồng tâm.",
              "unitType": "SYMPTOMS",
              "isVerbatim": true,
              "sourceQuality": "Cao",
              "createdAt": "2026-12-12T01:37:11Z"
            }]
            """.trimIndent()
        )

        val bundle = loadBundle()

        assertNull(bundle.knowledgeLoadError)
        val item = bundle.knowledgeSources.single()
        assertEquals("Tomato___Early_blight", item.modelClass)
        assertEquals("https://example.org/bai-viet", item.sourceUrl)
        assertEquals("Bệnh đốm vòng trên cà chua", item.sourceTitle)
        assertEquals("Vết bệnh có các vòng đồng tâm.", item.evidenceText)
        assertEquals("SYMPTOMS", item.unitType)
        assertTrue(item.isVerbatim)
        assertEquals("Cao", item.sourceQuality)
    }

    @Test
    fun `mang rong nghia la chua co tai lieu, khong phai loi tai`() {
        sourcesResponse = MockResponse().setBody("[]")
        val bundle = loadBundle()
        assertNull(bundle.knowledgeLoadError)
        assertTrue(bundle.knowledgeSources.isEmpty())
    }

    @Test
    fun `Core loi 500 thi van bao loi de nguoi dung thu lai`() {
        sourcesResponse = MockResponse().setResponseCode(500).setBody("{}")
        assertNotNull(loadBundle().knowledgeLoadError)
    }
}
