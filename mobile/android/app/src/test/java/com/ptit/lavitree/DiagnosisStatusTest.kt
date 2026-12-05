package com.ptit.lavitree

import com.google.gson.Gson
import com.ptit.lavitree.data.model.DiagnosisResponse
import com.ptit.lavitree.data.model.DiagnosisResultDto
import com.ptit.lavitree.data.model.DiagnosisStatus
import com.ptit.lavitree.data.model.DiseaseSummaryDto
import com.ptit.lavitree.data.model.resolveDiagnosisStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DiagnosisStatusTest {

    private val gson = Gson()

    @Test
    fun `resolveDiagnosisStatus prioritizes OOD over UNCERTAIN and CONFUSION`() {
        assertEquals(
            DiagnosisStatus.OOD,
            resolveDiagnosisStatus(isOod = true, isUncertain = true, confusionGroup = "TOMATO_LEAF_SPOT")
        )
    }

    @Test
    fun `resolveDiagnosisStatus prioritizes UNCERTAIN over CONFUSION`() {
        assertEquals(
            DiagnosisStatus.UNCERTAIN,
            resolveDiagnosisStatus(isOod = false, isUncertain = true, confusionGroup = "TOMATO_LEAF_SPOT")
        )
    }

    @Test
    fun `resolveDiagnosisStatus returns CONFUSION when confusionGroup present and certain`() {
        assertEquals(
            DiagnosisStatus.CONFUSION,
            resolveDiagnosisStatus(isOod = false, isUncertain = false, confusionGroup = "TOMATO_LEAF_SPOT")
        )
    }

    @Test
    fun `resolveDiagnosisStatus returns REFERENCE when certain and no confusionGroup`() {
        assertEquals(
            DiagnosisStatus.REFERENCE,
            resolveDiagnosisStatus(isOod = false, isUncertain = false, confusionGroup = null)
        )
        assertEquals(
            DiagnosisStatus.REFERENCE,
            resolveDiagnosisStatus(isOod = false, isUncertain = false, confusionGroup = "   ")
        )
    }

    @Test
    fun `DiagnosisResponse resolves nested result uncertain and healthy class`() {
        val uncertainNested = DiagnosisResponse(
            success = true,
            isOod = false,
            isUncertain = false,
            result = DiagnosisResultDto(
                classCode = "Tomato___Early_blight",
                isUncertain = true,
                confusionGroup = "TOMATO_LEAF_SPOT"
            )
        )
        assertEquals(DiagnosisStatus.UNCERTAIN, uncertainNested.resolveStatus())
        assertFalse(uncertainNested.isHealthyClass())

        val healthy = DiagnosisResponse(
            success = true,
            result = DiagnosisResultDto(classCode = "Tomato___healthy")
        )
        assertTrue(healthy.isHealthyClass())
    }

    @Test
    fun `DiseaseSummaryDto deserializes both camelCase and snake_case payloads`() {
        val camelJson = """
            {"id":10,"plantName":"Cà chua","classCode":"Tomato___Late_blight","commonNameVi":"Bệnh mốc sương","approvedKnowledgeCount":6}
        """.trimIndent()
        val camel = gson.fromJson(camelJson, DiseaseSummaryDto::class.java)
        assertEquals(10, camel.id)
        assertEquals("Cà chua", camel.plantName)
        assertEquals("Tomato___Late_blight", camel.classCode)
        assertEquals("Bệnh mốc sương", camel.commonNameVi)
        assertEquals(6, camel.approvedKnowledgeCount)

        val snakeJson = """
            {"id":11,"plant_name":"Khoai tây","class_code":"Potato___Early_blight","common_name_vi":"Bệnh đốm vòng","approved_knowledge_count":3}
        """.trimIndent()
        val snake = gson.fromJson(snakeJson, DiseaseSummaryDto::class.java)
        assertEquals(11, snake.id)
        assertEquals("Khoai tây", snake.plantName)
        assertEquals("Potato___Early_blight", snake.classCode)
        assertEquals("Bệnh đốm vòng", snake.commonNameVi)
        assertEquals(3, snake.approvedKnowledgeCount)
    }
}
