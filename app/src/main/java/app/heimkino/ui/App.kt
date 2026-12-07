package app.heimkino.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsTopHeight
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.LibraryAdd
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import app.heimkino.data.Sab
import app.heimkino.rememberConfig
import kotlinx.coroutines.delay

private object Routes {
    const val HOME = "home"
    const val REQUESTS = "requests"
    const val DOWNLOADS = "downloads"
    const val SETTINGS = "settings"
    const val SEARCH = "search"
    const val DETAIL = "detail/{id}"
    const val PLAYER = "player/{id}"
}

private data class Tab(val route: String, val label: String, val icon: ImageVector)

private val tabs = listOf(
    Tab(Routes.HOME, "Start", Icons.Rounded.Home),
    Tab(Routes.REQUESTS, "Anfragen", Icons.Rounded.LibraryAdd),
    Tab(Routes.DOWNLOADS, "Downloads", Icons.Rounded.Download),
)

@Composable
fun HeimkinoNav() {
    val nav = rememberNavController()
    val cfg = rememberConfig()
    val entry by nav.currentBackStackEntryAsState()
    val route = entry?.destination?.route
    val showBar = tabs.any { it.route == route }

    // Small badge on the Downloads tab, refreshed every 10 s.
    var active by remember { mutableIntStateOf(0) }
    LaunchedEffect(cfg.serverUrl, cfg.token, cfg.sab) {
        if (!cfg.hasSab) { active = 0; return@LaunchedEffect }
        val sab = Sab(cfg)
        while (true) {
            active = runCatching { sab.queue().slots.size }.getOrDefault(0)
            delay(10_000)
        }
    }

    Scaffold(
        containerColor = HK.Bg,
        bottomBar = {
            if (showBar) {
                NavigationBar(containerColor = HK.Bg.copy(alpha = 0.97f), tonalElevation = 0.dp) {
                    tabs.forEach { tab ->
                        NavigationBarItem(
                            selected = route == tab.route,
                            onClick = {
                                nav.navigate(tab.route) {
                                    popUpTo(Routes.HOME) { saveState = true }
                                    launchSingleTop = true
                                    restoreState = true
                                }
                            },
                            icon = {
                                if (tab.route == Routes.DOWNLOADS && active > 0) {
                                    BadgedBox(badge = { Badge(containerColor = HK.Accent, contentColor = Color.Black) { Text("$active") } }) {
                                        Icon(tab.icon, null)
                                    }
                                } else {
                                    Icon(tab.icon, null)
                                }
                            },
                            label = { Text(tab.label) },
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = HK.Text,
                                selectedTextColor = HK.Text,
                                unselectedIconColor = HK.Muted,
                                unselectedTextColor = HK.Muted,
                                indicatorColor = Color.Transparent,
                            ),
                        )
                    }
                }
            }
        },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(bottom = padding.calculateBottomPadding())) {
            NavHost(nav, startDestination = Routes.HOME) {
                composable(Routes.HOME) {
                    HomeScreen(
                        onOpen = { nav.navigate("detail/$it") },
                        onPlay = { nav.navigate("player/$it") },
                        onSearch = { nav.navigate(Routes.SEARCH) },
                        onSettings = { nav.navigate(Routes.SETTINGS) },
                    )
                }
                composable(Routes.DETAIL, arguments = listOf(navArgument("id") { type = NavType.StringType })) {
                    DetailScreen(
                        id = it.arguments?.getString("id").orEmpty(),
                        onBack = { nav.popBackStack() },
                        onPlay = { id -> nav.navigate("player/$id") },
                    )
                }
                composable(Routes.PLAYER, arguments = listOf(navArgument("id") { type = NavType.StringType })) {
                    PlayerScreen(
                        id = it.arguments?.getString("id").orEmpty(),
                        onExit = { nav.popBackStack() },
                        onPlayNext = { next -> nav.navigate("player/$next") { popUpTo(Routes.PLAYER) { inclusive = true } } },
                    )
                }
                composable(Routes.SEARCH) {
                    SearchScreen(onBack = { nav.popBackStack() }, onOpen = { nav.navigate("detail/$it") })
                }
                composable(Routes.REQUESTS) { RequestsScreen(onSettings = { nav.navigate(Routes.SETTINGS) }) }
                composable(Routes.DOWNLOADS) { DownloadsScreen(onSettings = { nav.navigate(Routes.SETTINGS) }) }
                composable(Routes.SETTINGS) { SettingsScreen(onBack = { nav.popBackStack() }) }
            }
            // Scrim behind the status bar so scrolled content never collides with the clock.
            if (route != Routes.PLAYER) {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .windowInsetsTopHeight(WindowInsets.statusBars)
                        .background(HK.Bg.copy(alpha = 0.88f)),
                )
            }
        }
    }
}
