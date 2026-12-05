package com.ptit.lavitree.ui.components

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AccountCircle
import androidx.compose.material.icons.filled.Book
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Forum
import androidx.compose.material.icons.filled.ShoppingBag
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.ptit.lavitree.ui.navigation.Routes

data class BottomTabItem(
    val route: String,
    val label: String,
    val icon: ImageVector
)

/**
 * 5 mục điều hướng cố định thứ tự khớp hoàn toàn `AppShell.tsx` & `docs/spec/screens.md` Mục 3:
 * Khám lá · Sổ tay · Trợ lý · Cửa hàng · Tài khoản.
 */
val LavitreeBottomTabs: List<BottomTabItem> = listOf(
    BottomTabItem(route = Routes.HOME, label = "Khám lá", icon = Icons.Default.CameraAlt),
    BottomTabItem(route = Routes.HANDBOOK, label = "Sổ tay", icon = Icons.Default.Book),
    BottomTabItem(route = Routes.CHAT, label = "Trợ lý", icon = Icons.Default.Forum),
    BottomTabItem(route = Routes.STORE, label = "Cửa hàng", icon = Icons.Default.ShoppingBag),
    BottomTabItem(route = Routes.ACCOUNT, label = "Tài khoản", icon = Icons.Default.AccountCircle)
)

@Composable
fun LavitreeBottomNavBar(
    currentRoute: String?,
    onSelectTab: (String) -> Unit
) {
    NavigationBar(
        containerColor = MaterialTheme.colorScheme.surface,
        tonalElevation = 4.dp
    ) {
        LavitreeBottomTabs.forEach { tab ->
            val selected = when (tab.route) {
                Routes.CHAT -> currentRoute == Routes.CHAT || currentRoute?.startsWith("chat?") == true
                Routes.HOME -> currentRoute == Routes.HOME || currentRoute == Routes.SCAN || currentRoute == Routes.RESULT
                else -> currentRoute == tab.route
            }
            NavigationBarItem(
                selected = selected,
                onClick = { onSelectTab(tab.route) },
                icon = {
                    Icon(
                        imageVector = tab.icon,
                        contentDescription = tab.label
                    )
                },
                label = {
                    Text(
                        text = tab.label,
                        style = MaterialTheme.typography.labelSmall,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                },
                colors = NavigationBarItemDefaults.colors(
                    selectedIconColor = MaterialTheme.colorScheme.primary,
                    selectedTextColor = MaterialTheme.colorScheme.primary,
                    indicatorColor = MaterialTheme.colorScheme.primaryContainer,
                    unselectedIconColor = MaterialTheme.colorScheme.onSurfaceVariant,
                    unselectedTextColor = MaterialTheme.colorScheme.onSurfaceVariant
                )
            )
        }
    }
}
