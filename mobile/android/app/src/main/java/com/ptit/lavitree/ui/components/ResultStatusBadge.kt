package com.ptit.lavitree.ui.components

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.HideImage
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.ptit.lavitree.data.model.DiagnosisStatus
import com.ptit.lavitree.ui.theme.LocalLavitreeStatusColors

data class StatusBadgeVisual(
    val label: String,
    val icon: ImageVector,
    val contentColor: Color,
    val containerColor: Color
)

@Composable
fun rememberStatusVisual(status: DiagnosisStatus): StatusBadgeVisual {
    val colors = LocalLavitreeStatusColors.current
    return when (status) {
        DiagnosisStatus.REFERENCE -> StatusBadgeVisual(
            label = "Kết quả tham khảo",
            icon = Icons.Default.CheckCircle,
            contentColor = colors.statusOk,
            containerColor = colors.statusOkBg
        )
        DiagnosisStatus.CONFUSION -> StatusBadgeVisual(
            label = "Dễ nhầm – xem thêm khả năng khác",
            icon = Icons.Default.Warning,
            contentColor = colors.statusConfusion,
            containerColor = colors.statusConfusionBg
        )
        DiagnosisStatus.UNCERTAIN -> StatusBadgeVisual(
            label = "Chưa chắc chắn – nên chụp lại",
            icon = Icons.Default.Error,
            contentColor = colors.statusUncertain,
            containerColor = colors.statusUncertainBg
        )
        DiagnosisStatus.OOD -> StatusBadgeVisual(
            label = "Không nhận diện được lá cây",
            icon = Icons.Default.HideImage,
            contentColor = colors.statusOod,
            containerColor = colors.statusOodBg
        )
    }
}

/**
 * Nhãn trạng thái chẩn đoán chuẩn SSOT (`docs/architecture/ui-ux.md` Mục 4):
 * Luôn đi kèm icon + chữ, không bao giờ chỉ dựa vào màu sắc.
 */
@Composable
fun ResultStatusBadge(
    status: DiagnosisStatus,
    modifier: Modifier = Modifier
) {
    val visual = rememberStatusVisual(status)
    Surface(
        color = visual.containerColor,
        shape = RoundedCornerShape(9999.dp),
        modifier = modifier
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                imageVector = visual.icon,
                contentDescription = null,
                tint = visual.contentColor,
                modifier = Modifier.size(18.dp)
            )
            Spacer(modifier = Modifier.width(6.dp))
            Text(
                text = visual.label,
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                color = visual.contentColor
            )
        }
    }
}
