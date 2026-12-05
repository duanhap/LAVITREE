package com.ptit.lavitree.ui.screens.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.ptit.lavitree.data.model.FarmerProfileDto
import com.ptit.lavitree.ui.theme.LocalLavitreeStatusColors

/**
 * Hộp thoại Hồ sơ vườn / Ngữ cảnh nông hộ (`/api/v1/chat/profile` — TASK-14).
 * Giúp Trợ lý AI Lavi tự nhớ địa phương, cây trồng chính, tiêu chuẩn VietGAP/Hữu cơ.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FarmProfileSheet(
    profile: FarmerProfileDto?,
    isLoading: Boolean,
    isSaving: Boolean,
    errorMessage: String?,
    savedNotice: String?,
    onDismiss: () -> Unit,
    onSave: (
        defaultLocation: String,
        cropsRaw: String,
        isVietGap: Boolean,
        isOrganic: Boolean,
        farmNotes: String
    ) -> Unit
) {
    val statusColors = LocalLavitreeStatusColors.current

    var location by remember(profile) { mutableStateOf(profile?.defaultLocation.orEmpty()) }
    var cropsText by remember(profile) { mutableStateOf(profile?.primaryCrops.orEmpty().joinToString(", ")) }
    var isVietGap by remember(profile) { mutableStateOf(profile?.isVietGap == true) }
    var isOrganic by remember(profile) { mutableStateOf(profile?.isOrganic == true) }
    var notes by remember(profile) { mutableStateOf(profile?.farmNotes.orEmpty()) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = MaterialTheme.colorScheme.background
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(
                text = "Hồ sơ vườn của bạn",
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.onBackground
            )
            Text(
                text = "Lavi sẽ dùng thông tin này để kiểm tra thời tiết địa phương và ưu tiên phác đồ phù hợp với tiêu chuẩn canh tác của vườn.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            if (isLoading) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 12.dp),
                    horizontalArrangement = Arrangement.Center
                ) {
                    CircularProgressIndicator()
                }
            } else {
                errorMessage?.let { err ->
                    Surface(
                        color = statusColors.statusUncertainBg,
                        shape = RoundedCornerShape(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = err,
                            style = MaterialTheme.typography.bodyMedium,
                            color = statusColors.statusUncertain,
                            modifier = Modifier.padding(10.dp)
                        )
                    }
                }

                savedNotice?.let { ok ->
                    Surface(
                        color = statusColors.statusOkBg,
                        shape = RoundedCornerShape(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = ok,
                            style = MaterialTheme.typography.bodyMedium,
                            color = statusColors.statusOk,
                            modifier = Modifier.padding(10.dp)
                        )
                    }
                }

                OutlinedTextField(
                    value = location,
                    onValueChange = { if (it.length <= 120) location = it },
                    label = { Text("Địa phương mặc định") },
                    placeholder = { Text("Ví dụ: Hà Nam, Lâm Đồng, Nam Định...") },
                    singleLine = true,
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier.fillMaxWidth()
                )

                OutlinedTextField(
                    value = cropsText,
                    onValueChange = { cropsText = it },
                    label = { Text("Cây trồng chính (ngăn cách bằng dấu phẩy)") },
                    placeholder = { Text("Ví dụ: Cà chua, Khoai tây, Nho") },
                    maxLines = 2,
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier.fillMaxWidth()
                )

                Surface(
                    color = MaterialTheme.colorScheme.surface,
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text("Canh tác theo chuẩn VietGAP", style = MaterialTheme.typography.titleMedium)
                                Text(
                                    text = "Ưu tiên thuốc trong danh mục an toàn và ghi nhận thời gian cách ly.",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            Switch(checked = isVietGap, onCheckedChange = { isVietGap = it })
                        }
                        Spacer(modifier = Modifier.height(6.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text("Vườn hữu cơ (Organic)", style = MaterialTheme.typography.titleMedium)
                                Text(
                                    text = "Ưu tiên biện pháp canh tác và chế phẩm sinh học thay cho thuốc hóa học.",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            Switch(checked = isOrganic, onCheckedChange = { isOrganic = it })
                        }
                    }
                }

                OutlinedTextField(
                    value = notes,
                    onValueChange = { if (it.length <= 500) notes = it },
                    label = { Text("Ghi chú đặc thù của vườn (tùy chọn)") },
                    placeholder = { Text("Ví dụ: Nhà màng 2 sào, đất dễ úng khi mưa lớn...") },
                    maxLines = 3,
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier.fillMaxWidth()
                )

                Button(
                    onClick = { onSave(location, cropsText, isVietGap, isOrganic, notes) },
                    enabled = !isSaving,
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 50.dp)
                ) {
                    if (isSaving) {
                        CircularProgressIndicator(
                            color = MaterialTheme.colorScheme.onPrimary,
                            strokeWidth = 2.dp,
                            modifier = Modifier.size(20.dp)
                        )
                    } else {
                        Text("Lưu hồ sơ vườn", fontWeight = FontWeight.SemiBold)
                    }
                }
            }

            Spacer(modifier = Modifier.height(16.dp))
        }
    }
}
