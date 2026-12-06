package com.ptit.lavitree

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.ptit.lavitree.di.AppContainer
import com.ptit.lavitree.ui.components.EmptyStateView
import com.ptit.lavitree.ui.components.LavitreeBottomNavBar
import com.ptit.lavitree.ui.navigation.Routes
import com.ptit.lavitree.ui.screens.account.AccountScreen
import com.ptit.lavitree.ui.screens.auth.LoginScreen
import com.ptit.lavitree.ui.screens.auth.RegisterScreen
import com.ptit.lavitree.ui.screens.chat.ChatScreen
import com.ptit.lavitree.ui.screens.home.HomeScreen
import com.ptit.lavitree.ui.screens.result.DiagnosisResultScreen
import com.ptit.lavitree.ui.screens.scan.ScanScreen
import com.ptit.lavitree.ui.theme.LavitreeTheme
import com.ptit.lavitree.viewmodel.AuthViewModel
import com.ptit.lavitree.viewmodel.ChatViewModel
import com.ptit.lavitree.viewmodel.DiagnoseViewModel

@Composable
fun LavitreeApp(container: AppContainer) {
    val navController = rememberNavController()

    val authViewModel: AuthViewModel = viewModel(
        factory = AuthViewModel.Factory(
            authRepository = container.authRepository,
            onCancelActiveStreams = { container.cancelActiveStreams() }
        )
    )
    val diagnoseViewModel: DiagnoseViewModel = viewModel(
        factory = DiagnoseViewModel.Factory(
            diagnosisRepository = container.diagnosisRepository
        )
    )
    val chatViewModel: ChatViewModel = viewModel(
        factory = ChatViewModel.Factory(
            chatRepository = container.chatRepository,
            diagnosisRepository = container.diagnosisRepository,
            authRepository = container.authRepository
        )
    )

    val authState by authViewModel.uiState.collectAsState()
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = backStackEntry?.destination?.route

    // Tự động chuyển về màn Đăng nhập khi gặp sự kiện 401 hết phiên thực sự
    LaunchedEffect(Unit) {
        container.authRepository.sessionExpiredEvents.collect {
            val dest = navController.currentDestination?.route
            if (dest != Routes.LOGIN_WITH_NEXT && dest != Routes.REGISTER_WITH_NEXT) {
                navController.navigate(Routes.login(dest)) {
                    launchSingleTop = true
                }
            }
        }
    }

    val navigateToTab: (String) -> Unit = { tabRoute ->
        val target = if (tabRoute == Routes.CHAT) Routes.chat() else tabRoute
        navController.navigate(target) {
            popUpTo(navController.graph.findStartDestination().id) {
                saveState = true
            }
            launchSingleTop = true
            restoreState = true
        }
    }

    val showBottomBar = currentRoute == null ||
        currentRoute in Routes.topLevelTabRoutes ||
        currentRoute.startsWith("chat?")

    LavitreeTheme {
        Scaffold(
            bottomBar = {
                if (showBottomBar) {
                    LavitreeBottomNavBar(
                        currentRoute = currentRoute,
                        onSelectTab = navigateToTab
                    )
                }
            }
        ) { innerPadding ->
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
            ) {
                NavHost(
                    navController = navController,
                    startDestination = Routes.HOME
                ) {
                    composable(Routes.HOME) {
                        HomeScreen(
                            currentUser = authState.user,
                            onNavigateToScan = {
                                diagnoseViewModel.resetForNewScan()
                                navController.navigate(Routes.SCAN)
                            },
                            onNavigateToHandbook = { navigateToTab(Routes.HANDBOOK) },
                            onNavigateToChat = { navigateToTab(Routes.CHAT) },
                            onNavigateToStore = { navigateToTab(Routes.STORE) },
                            onNavigateToAccount = { navigateToTab(Routes.ACCOUNT) }
                        )
                    }

                    composable(Routes.SCAN) {
                        ScanScreen(
                            diagnoseViewModel = diagnoseViewModel,
                            onBack = { navController.popBackStack() },
                            onNavigateToResult = {
                                navController.navigate(Routes.RESULT) {
                                    launchSingleTop = true
                                }
                            }
                        )
                    }

                    composable(Routes.RESULT) {
                        DiagnosisResultScreen(
                            diagnoseViewModel = diagnoseViewModel,
                            isAuthenticated = authState.isAuthenticated,
                            resolveMediaUrl = { url -> container.apiClient.resolveMediaUrl(url) },
                            onBack = { navController.popBackStack() },
                            onRetakePhoto = {
                                diagnoseViewModel.resetForNewScan()
                                navController.popBackStack(Routes.SCAN, inclusive = false).let { popped ->
                                    if (!popped) navController.navigate(Routes.SCAN)
                                }
                            },
                            onAskLavi = { classCode, diseaseName ->
                                navController.navigate(Routes.chat(classCode, diseaseName)) {
                                    launchSingleTop = true
                                }
                            },
                            onNavigateToLogin = {
                                navController.navigate(Routes.login(Routes.RESULT))
                            }
                        )
                    }

                    composable(Routes.HANDBOOK) {
                        EmptyStateView(
                            title = "Sổ tay Bệnh học",
                            description = "Danh mục 14 loài cây, 40 mục bệnh và cẩm nang biên tập sẽ được kết nối hoàn chỉnh ở PR 3 (Pha 4).",
                            actionLabel = "Đi tới Khám lá",
                            onAction = { navigateToTab(Routes.HOME) },
                            modifier = Modifier.fillMaxSize()
                        )
                    }

                    composable(
                        route = Routes.CHAT_WITH_ARGS,
                        arguments = listOf(
                            navArgument("diseaseCode") {
                                type = NavType.StringType
                                defaultValue = ""
                            },
                            navArgument("diseaseName") {
                                type = NavType.StringType
                                defaultValue = ""
                            }
                        )
                    ) { entry ->
                        val code = entry.arguments?.getString("diseaseCode").orEmpty()
                        val name = entry.arguments?.getString("diseaseName").orEmpty()
                        ChatScreen(
                            chatViewModel = chatViewModel,
                            isAuthenticated = authState.isAuthenticated,
                            initialDiseaseCode = code.ifBlank { null },
                            initialDiseaseName = name.ifBlank { null },
                            resolveMediaUrl = { url -> container.apiClient.resolveMediaUrl(url) },
                            onNavigateToLogin = { navController.navigate(Routes.login(Routes.CHAT)) },
                            onNavigateToStore = { _ -> navigateToTab(Routes.STORE) }
                        )
                    }

                    composable(Routes.STORE) {
                        EmptyStateView(
                            title = "Cửa hàng Vật tư Nông nghiệp",
                            description = "Danh mục thuốc BVTV (có đơn vị tính & liều theo cây), giỏ hàng và đặt COD sẽ được nối hoàn chỉnh ở PR 3 (Pha 5).",
                            actionLabel = "Đi tới Khám lá",
                            onAction = { navigateToTab(Routes.HOME) },
                            modifier = Modifier.fillMaxSize()
                        )
                    }

                    composable(Routes.ACCOUNT) {
                        AccountScreen(
                            authViewModel = authViewModel,
                            onNavigateToLogin = { navController.navigate(Routes.login(Routes.ACCOUNT)) },
                            onNavigateToRegister = { navController.navigate(Routes.register(Routes.ACCOUNT)) },
                            onNavigateToChat = { navigateToTab(Routes.CHAT) },
                            onNavigateToStore = { navigateToTab(Routes.STORE) },
                            onNavigateToHistory = { navController.navigate(Routes.HISTORY) }
                        )
                    }

                    composable(Routes.HISTORY) {
                        EmptyStateView(
                            title = "Lịch sử khám lá",
                            description = "Danh sách và chi tiết các lần khám lá đã lưu của bạn sẽ được nối hoàn chỉnh ở PR 3 (Pha 4).",
                            actionLabel = "Quay lại Tài khoản",
                            onAction = { navController.popBackStack() },
                            modifier = Modifier.fillMaxSize()
                        )
                    }

                    composable(
                        route = Routes.LOGIN_WITH_NEXT,
                        arguments = listOf(
                            navArgument("next") {
                                type = NavType.StringType
                                defaultValue = ""
                            }
                        )
                    ) { entry ->
                        val next = entry.arguments?.getString("next").orEmpty()
                        LoginScreen(
                            authViewModel = authViewModel,
                            onBack = { navController.popBackStack() },
                            onNavigateToRegister = {
                                navController.navigate(Routes.register(next)) {
                                    launchSingleTop = true
                                }
                            },
                            onLoginSuccess = {
                                if (!navController.popBackStack()) {
                                    navigateToTab(Routes.HOME)
                                }
                            }
                        )
                    }

                    composable(
                        route = Routes.REGISTER_WITH_NEXT,
                        arguments = listOf(
                            navArgument("next") {
                                type = NavType.StringType
                                defaultValue = ""
                            }
                        )
                    ) { entry ->
                        val next = entry.arguments?.getString("next").orEmpty()
                        RegisterScreen(
                            authViewModel = authViewModel,
                            onBack = { navController.popBackStack() },
                            onNavigateToLogin = {
                                navController.navigate(Routes.login(next)) {
                                    launchSingleTop = true
                                }
                            },
                            onRegisterSuccess = {
                                navController.popBackStack(Routes.LOGIN_WITH_NEXT, inclusive = true)
                                if (navController.currentDestination?.route == Routes.REGISTER_WITH_NEXT) {
                                    navController.popBackStack()
                                }
                            }
                        )
                    }
                }
            }
        }
    }
}
