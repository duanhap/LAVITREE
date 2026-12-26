package com.ptit.lavitree.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.ptit.lavitree.data.model.PlantChoice

/** Ô "Đây là cây gì?" hiện trước nút khám. */
@Composable
fun PlantPicker(
    choice: String?,
    onChoice: (String) -> Unit,
    enabled: Boolean,
    modifier: Modifier = Modifier
) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            text = "Đây là cây gì?",
            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold)
        )
        Box {
            OutlinedButton(
                onClick = { expanded = true },
                enabled = enabled,
                shape = RoundedCornerShape(8.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
            ) {
                Text(
                    text = PlantChoice.nameOf(choice) ?: "Chọn cây",
                    modifier = Modifier.weight(1f)
                )
                Icon(Icons.Default.ArrowDropDown, contentDescription = null)
            }
            DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
                PlantChoice.options.forEach { option ->
                    DropdownMenuItem(
                        text = { Text(option.name) },
                        onClick = {
                            expanded = false
                            onChoice(option.key)
                        }
                    )
                }
            }
        }
        if (choice == PlantChoice.UNKNOWN) {
            Text(
                text = "Lavi sẽ nhờ trợ lý của Google xem ảnh có phải cây trong danh sách không. Chỉ gửi ảnh, không kèm tên hay vị trí của bạn.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

/** Cây ngoài 14 cây: không đoán bệnh, chỉ mời gửi ảnh cho chuyên gia. */
@Composable
fun UnsupportedPlantDialog(
    isAuthenticated: Boolean,
    isSending: Boolean,
    errorMessage: String?,
    initialNotes: String,
    onSend: (plantName: String, notes: String) -> Unit,
    onLogin: () -> Unit,
    onDismiss: () -> Unit
) {
    var plantName by rememberSaveable { mutableStateOf("") }
    var notes by rememberSaveable { mutableStateOf(initialNotes) }
    AlertDialog(
        onDismissRequest = { if (!isSending) onDismiss() },
        title = { Text("Lavi chưa học cây này") },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    "Lavi mới biết ${PlantChoice.plants.size} cây nên không đoán bệnh cho ảnh này, tránh chỉ sai thuốc. " +
                        if (isAuthenticated) "Bạn gửi ảnh để chuyên gia xem giúp nhé."
                        else "Bạn đăng nhập rồi gửi ảnh cho chuyên gia xem giúp nhé."
                )
                if (isAuthenticated) {
                    OutlinedTextField(
                        value = plantName,
                        onValueChange = { plantName = it.take(100) },
                        label = { Text("Tên cây (nếu biết)") },
                        singleLine = true,
                        enabled = !isSending,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = notes,
                        onValueChange = { notes = it.take(1000) },
                        label = { Text("Cây bị sao? (không bắt buộc)") },
                        maxLines = 3,
                        enabled = !isSending,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Text(
                        text = "Chuyên gia sẽ thấy ảnh, lời bạn viết, tên và số điện thoại trong tài khoản. " +
                            "Câu trả lời xem ở mục Hỏi chuyên gia trên trang web Lavitree.",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                if (!errorMessage.isNullOrBlank()) {
                    Text(text = errorMessage, color = MaterialTheme.colorScheme.error)
                }
            }
        },
        confirmButton = {
            if (isAuthenticated) {
                Button(onClick = { onSend(plantName, notes) }, enabled = !isSending) {
                    Text(if (isSending) "Đang gửi" else "Gửi cho chuyên gia")
                }
            } else {
                Button(onClick = onLogin) { Text("Đăng nhập") }
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !isSending) { Text("Chọn lại cây") }
        }
    )
}
