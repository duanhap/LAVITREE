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
import com.ptit.lavitree.ui.components.LavitreeBottomNavBar
import com.ptit.lavitree.ui.navigation.Routes
import com.ptit.lavitree.ui.screens.account.AccountScreen
import com.ptit.lavitree.ui.screens.auth.LoginScreen
import com.ptit.lavitree.ui.screens.auth.RegisterScreen
import com.ptit.lavitree.ui.screens.chat.ChatScreen
import com.ptit.lavitree.ui.screens.handbook.HandbookDetailScreen
import com.ptit.lavitree.ui.screens.handbook.HandbookListScreen
import com.ptit.lavitree.ui.screens.history.HistoryDetailScreen
import com.ptit.lavitree.ui.screens.history.HistoryListScreen
import com.ptit.lavitree.ui.screens.home.HomeScreen
import com.ptit.lavitree.ui.screens.result.DiagnosisResultScreen
import com.ptit.lavitree.ui.screens.scan.ScanScreen
import com.ptit.lavitree.ui.screens.store.OrdersScreen
import com.ptit.lavitree.ui.screens.store.ProductDetailScreen
import com.ptit.lavitree.ui.screens.store.StoreListScreen
import com.ptit.lavitree.ui.theme.LavitreeTheme
import com.ptit.lavitree.viewmodel.AuthViewModel
import com.ptit.lavitree.viewmodel.ChatViewModel
import com.ptit.lavitree.viewmodel.DiagnoseViewModel
import com.ptit.lavitree.viewmodel.HandbookViewModel
import com.ptit.lavitree.viewmodel.HistoryViewModel
import com.ptit.lavitree.viewmodel.StoreViewModel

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
    val handbookViewModel: HandbookViewModel = viewModel(
        factory = HandbookViewModel.Factory(
            handbookRepository = container.handbookRepository
        )
    )
    val historyViewModel: HistoryViewModel = viewModel(
        factory = HistoryViewModel.Factory(
            diagnosisRepository = container.diagnosisRepository,
            authRepository = container.authRepository
        )
    )
    val storeViewModel: StoreViewModel = viewModel(
        factory = StoreViewModel.Factory(
            storeRepository = container.storeRepository,
            cartStorage = container.cartStorage,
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

    val resolveMediaUrl: (String?) -> String? = { url -> container.apiClient.resolveMediaUrl(url) }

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
                    // ======================== TAB 1: KHÁM LÁ ========================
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
                            isAuthenticated = authState.isAuthenticated,
                            onNavigateToLogin = { navController.navigate(Routes.login(Routes.SCAN)) },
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
                            resolveMediaUrl = resolveMediaUrl,
                            onBack = { navController.popBackStack() },
                            onRetakePhoto = {
                                diagnoseViewModel.resetForNewScan()
                                val popped = navController.popBackStack(Routes.SCAN, inclusive = false)
                                if (!popped) navController.navigate(Routes.SCAN)
                            },
                            onAskLavi = { classCode, diseaseName ->
                                navController.navigate(Routes.chat(classCode, diseaseName)) {
                                    launchSingleTop = true
                                }
                            },
                            onOpenHandbook = { classCode ->
                                navController.navigate(Routes.handbookDetail(classCode))
                            },
                            onOpenProduct = { productId ->
                                navController.navigate(Routes.productDetail(productId))
                            },
                            onNavigateToLogin = {
                                navController.navigate(Routes.login(Routes.RESULT))
                            }
                        )
                    }

                    // ======================== TAB 2: SỔ TAY BỆNH HỌC ========================
                    composable(Routes.HANDBOOK) {
                        HandbookListScreen(
                            handbookViewModel = handbookViewModel,
                            onSelectDisease = { classCode ->
                                navController.navigate(Routes.handbookDetail(classCode))
                            }
                        )
                    }

                    composable(
                        route = Routes.HANDBOOK_DETAIL,
                        arguments = listOf(navArgument("classCode") { type = NavType.StringType })
                    ) { entry ->
                        val classCode = entry.arguments?.getString("classCode").orEmpty()
                        HandbookDetailScreen(
                            classCode = classCode,
                            handbookViewModel = handbookViewModel,
                            resolveMediaUrl = resolveMediaUrl,
                            onBack = { navController.popBackStack() },
                            onAskLavi = { code, name ->
                                navController.navigate(Routes.chat(code, name)) {
                                    launchSingleTop = true
                                }
                            },
                            onNavigateToScan = {
                                diagnoseViewModel.resetForNewScan()
                                navController.navigate(Routes.SCAN)
                            },
                            onOpenProduct = { productId ->
                                navController.navigate(Routes.productDetail(productId))
                            }
                        )
                    }

                    // ======================== TAB 3: TRỢ LÝ AI LAVI ========================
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
                            resolveMediaUrl = resolveMediaUrl,
                            onNavigateToLogin = { navController.navigate(Routes.login(Routes.CHAT)) },
                            onNavigateToStore = { product ->
                                if (product.productId > 0) {
                                    navController.navigate(Routes.productDetail(product.productId))
                                } else {
                                    navigateToTab(Routes.STORE)
                                }
                            }
                        )
                    }

                    // ======================== TAB 4: CỬA HÀNG VẬT TƯ ========================
                    composable(Routes.STORE) {
                        StoreListScreen(
                            storeViewModel = storeViewModel,
                            currentUser = authState.user,
                            isAuthenticated = authState.isAuthenticated,
                            resolveMediaUrl = resolveMediaUrl,
                            onOpenProductDetail = { productId ->
                                navController.navigate(Routes.productDetail(productId))
                            },
                            onNavigateToOrders = { navController.navigate(Routes.ORDERS) },
                            onNavigateToLogin = { navController.navigate(Routes.login(Routes.STORE)) }
                        )
                    }

                    composable(
                        route = Routes.PRODUCT_DETAIL,
                        arguments = listOf(navArgument("productId") { type = NavType.IntType })
                    ) { entry ->
                        val productId = entry.arguments?.getInt("productId") ?: 0
                        ProductDetailScreen(
                            productId = productId,
                            storeViewModel = storeViewModel,
                            resolveMediaUrl = resolveMediaUrl,
                            onBack = { navController.popBackStack() },
                            onOpenHandbook = { classCode ->
                                navController.navigate(Routes.handbookDetail(classCode))
                            }
                        )
                    }

                    composable(Routes.ORDERS) {
                        OrdersScreen(
                            storeViewModel = storeViewModel,
                            isAuthenticated = authState.isAuthenticated,
                            onBack = { navController.popBackStack() },
                            onNavigateToLogin = { navController.navigate(Routes.login(Routes.ORDERS)) },
                            onNavigateToStore = { navigateToTab(Routes.STORE) }
                        )
                    }

                    // ======================== TAB 5: TÀI KHOẢN & LỊCH SỬ ========================
                    composable(Routes.ACCOUNT) {
                        AccountScreen(
                            authViewModel = authViewModel,
                            onNavigateToLogin = { navController.navigate(Routes.login(Routes.ACCOUNT)) },
                            onNavigateToRegister = { navController.navigate(Routes.register(Routes.ACCOUNT)) },
                            onNavigateToChat = { navigateToTab(Routes.CHAT) },
                            onNavigateToStore = { navigateToTab(Routes.STORE) },
                            onNavigateToHistory = { navController.navigate(Routes.HISTORY) },
                            onNavigateToOrders = { navController.navigate(Routes.ORDERS) }
                        )
                    }

                    composable(Routes.HISTORY) {
                        HistoryListScreen(
                            historyViewModel = historyViewModel,
                            isAuthenticated = authState.isAuthenticated,
                            resolveMediaUrl = resolveMediaUrl,
                            onBack = { navController.popBackStack() },
                            onNavigateToLogin = { navController.navigate(Routes.login(Routes.HISTORY)) },
                            onNavigateToScan = {
                                diagnoseViewModel.resetForNewScan()
                                navController.navigate(Routes.SCAN)
                            },
                            onSelectRecord = { diagnosisId ->
                                navController.navigate(Routes.historyDetail(diagnosisId))
                            }
                        )
                    }

                    composable(
                        route = Routes.HISTORY_DETAIL,
                        arguments = listOf(navArgument("id") { type = NavType.StringType })
                    ) { entry ->
                        val diagnosisId = entry.arguments?.getString("id").orEmpty()
                        HistoryDetailScreen(
                            diagnosisId = diagnosisId,
                            historyViewModel = historyViewModel,
                            resolveMediaUrl = resolveMediaUrl,
                            onBack = { navController.popBackStack() },
                            onAskLavi = { code, name ->
                                navController.navigate(Routes.chat(code, name)) {
                                    launchSingleTop = true
                                }
                            },
                            onOpenHandbook = { code ->
                                navController.navigate(Routes.handbookDetail(code))
                            },
                            onOpenProduct = { productId ->
                                navController.navigate(Routes.productDetail(productId))
                            }
                        )
                    }

                    // ======================== ĐĂNG NHẬP & ĐĂNG KÝ ========================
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
