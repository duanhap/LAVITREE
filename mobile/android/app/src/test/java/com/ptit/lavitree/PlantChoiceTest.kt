package com.ptit.lavitree

import com.ptit.lavitree.data.api.LavitreeApiService
import com.ptit.lavitree.data.model.AppResult
import com.ptit.lavitree.data.model.PlantChoice
import com.ptit.lavitree.data.repository.DiagnosisRepository
import com.ptit.lavitree.viewmodel.DiagnoseViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.io.File

/** Hỏi "Đây là cây gì?" trước khi khám: cây khác thì không gọi máy nhận diện. */
@OptIn(ExperimentalCoroutinesApi::class)
class PlantChoiceTest {

    private lateinit var server: MockWebServer
    private lateinit var repository: DiagnosisRepository
    private lateinit var viewModel: DiagnoseViewModel
    private lateinit var image: File

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        server = MockWebServer().apply { start() }
        repository = DiagnosisRepository(
            Retrofit.Builder()
                .baseUrl(server.url("/"))
                .addConverterFactory(GsonConverterFactory.create())
                .build()
                .create(LavitreeApiService::class.java)
        )
        image = File.createTempFile("la-cay", ".jpg").apply { writeText("anh") }
        viewModel = DiagnoseViewModel(repository)
        DiagnoseViewModel::class.java.getDeclaredField("preparedFile").apply { isAccessible = true }.set(viewModel, image)
    }

    @After
    fun tearDown() {
        image.delete()
        server.shutdown()
        Dispatchers.resetMain()
    }

    @Test
    fun hint_onlyForKnownPlants() {
        assertEquals(14, PlantChoice.plants.size)
        assertEquals("Grape", PlantChoice.hintOf("Grape"))
        listOf(PlantChoice.OTHER, PlantChoice.UNKNOWN, null, "Banana").forEach { assertNull(PlantChoice.hintOf(it)) }
    }

    @Test
    fun noChoiceOrOtherPlant_neverCallsServer() {
        viewModel.analyzeSelectedImage {}
        assertNotNull(viewModel.uiState.value.errorMessage)

        viewModel.onPlantChosen(PlantChoice.OTHER)
        assertTrue(viewModel.uiState.value.showUnsupportedPlant)
        viewModel.analyzeSelectedImage {}

        assertEquals(0, server.requestCount)
    }

    @Test
    fun knownPlant_isSentWithImage_unknownIsNot() = runBlocking {
        repeat(2) { server.enqueue(MockResponse().setBody("{}")) }
        repository.diagnoseLeaf(image, plant = PlantChoice.hintOf("Grape"))
        repository.diagnoseLeaf(image, plant = PlantChoice.hintOf(PlantChoice.UNKNOWN))

        val withPlant = server.takeRequest().body.readUtf8()
        assertTrue(withPlant.contains("name=\"plant\"") && withPlant.contains("Grape"))
        assertFalse(server.takeRequest().body.readUtf8().contains("name=\"plant\""))
    }

    @Test
    fun otherPlant_isSentToExpertThread() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"id":"ca-1","status":"WAITING"}"""))
        server.enqueue(MockResponse().setResponseCode(201).setBody("{}"))
        viewModel.onPlantChosen(PlantChoice.OTHER)
        viewModel.sendOtherPlantToExpert("cà chua thân gỗ", "lá vàng")
        val done = withTimeout(5_000) { viewModel.uiState.first { !it.showUnsupportedPlant } }

        assertNotNull(done.otherPlantSentMessage)
        assertEquals("/api/v1/expert-threads/general", server.takeRequest().path)
        val message = server.takeRequest()
        assertEquals("/api/v1/expert-threads/ca-1/messages/image", message.path)
        val body = message.body.readUtf8()
        assertTrue(body.contains("cà chua thân gỗ (Lavi chưa học cây này).\nlá vàng"))
        assertTrue(body.contains("name=\"client_id\""))
    }

    @Test
    fun expertError_keepsDialogAndPhoto() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(500).setBody("{}"))
        viewModel.onPlantChosen(PlantChoice.OTHER)
        viewModel.sendOtherPlantToExpert("", "")
        val state = withTimeout(5_000) { viewModel.uiState.first { it.unsupportedPlantError != null } }
        assertTrue(state.showUnsupportedPlant)
        assertTrue(image.exists())
        assertTrue(repository.askExpertAboutPhoto(File("khong-co.jpg"), "x", "y") is AppResult.Error)
    }
}
