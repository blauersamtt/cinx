package app.heimkino.ui

import androidx.compose.foundation.rememberScrollState

import androidx.compose.foundation.verticalScroll

import app.heimkino.data.Kind
import app.heimkino.data.Media
import app.heimkino.data.BooksApi
import app.heimkino.PlayChoice
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.text.style.TextOverflow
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
import androidx.compose.material.icons.rounded.Tv
import androidx.compose.material.icons.rounded.Movie
import androidx.compose.material.icons.rounded.Headphones
import androidx.compose.foundation.layout.Column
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
import androidx.navigation.NamedNavArgument
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.core.tween
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import app.heimkino.data.Sab
import app.heimkino.LocalApp
import app.heimkino.rememberConfig
import androidx.compose.runtime.collectAsState
import kotlinx.coroutines.delay

private object Routes {
    const val HOME = "home"
    const val REQUESTS = "requests"
    const val DOWNLOADS = "downloads"
    const val SETTINGS = "settings"
    const val SEARCH = "search"
    const val DETAIL = "detail/{id}"
    const val PLAYER = "player/{id}"
    const val PROFILES = "profiles"
    const val BOOKS = "books"
    const val BOOK = "book/{id}"
    const val BOOK_LIST = "books/list?f={f}&t={t}"
    const val NOW_PLAYING = "nowplaying"
    const val REQUEST = "request/{id}"
    const val PERSON = "person/{id}"
    const val MOVIES = "library/movie"
    const val SERIES = "library/series"
}

private data class Tab(val route: String, val label: String, val icon: ImageVector)

private val tabs = listOf(
    Tab(Routes.HOME, "Start", Icons.Rounded.Home),
    // Movies and series as own pages: in the TV side menu (on phones they open from the start page).
    Tab(Routes.MOVIES, "Filme", Icons.Rounded.Movie),
    Tab(Routes.SERIES, "Serien", Icons.Rounded.Tv),
    Tab(Routes.BOOKS, "Hörbücher", Icons.Rounded.Headphones),
    Tab(Routes.REQUESTS, "Anfragen", Icons.Rounded.LibraryAdd),
    Tab(Routes.DOWNLOADS, "Downloads", Icons.Rounded.Download),
)

@Composable
fun CinxNav() {
    val nav = rememberNavController()
    val cfg = rememberConfig()
    val app = LocalApp.current
    val entry by nav.currentBackStackEntryAsState()
    val route = entry?.destination?.route
    // Profiles that may not request see neither Anfragen nor Downloads.
    val visibleTabs = tabs.filter { t ->
        when (t.route) {
            Routes.BOOKS -> cfg.hasBooks
            Routes.MOVIES -> app.isTv && cfg.hasRadarr
            Routes.SERIES -> app.isTv && cfg.hasSonarr
            Routes.REQUESTS, Routes.DOWNLOADS -> cfg.canRequest
            else -> true
        }
    }
    val bookState by app.books.state.collectAsState()
    // TV: a side menu on the left instead of the bottom bar (the remote cannot reach the bottom well).
    val tv = app.isTv
    val showRail = tv && (visibleTabs.any { it.route == route } || route == Routes.SEARCH)
    val showBar = !tv && visibleTabs.size > 1 && visibleTabs.any { it.route == route }
    val railFocus = remember { FocusRequester() }
    var railFocused by remember { mutableStateOf(false) }
    fun go(target: String) {
        if (target == route) return
        nav.navigate(target) {
            popUpTo(Routes.HOME) { saveState = true }
            launchSingleTop = true
            restoreState = true
        }
    }

    // "Wer schaut?" whenever the server wants a profile (start, 428, switching servers).
    val needProfile by app.needProfile.collectAsState()
    LaunchedEffect(needProfile, route) {
        if (needProfile && route != null && route != Routes.PROFILES && route != Routes.SETTINGS) {
            nav.navigate(Routes.PROFILES) { launchSingleTop = true }
        }
    }
    // TV: a title handed over from a phone or browser ("Auf TV abspielen") starts here on its own.
    val castCtx = androidx.compose.ui.platform.LocalContext.current
    LaunchedEffect(Unit) {
        app.castRequests.collect { cmd ->
            val c = app.config.value ?: return@collect
            if (cmd.from.isNotBlank()) {
                android.widget.Toast.makeText(castCtx, "Von ${cmd.from}: ${cmd.title}", android.widget.Toast.LENGTH_SHORT).show()
            }
            if (cmd.kind == "audiobook") {
                val bookId = cmd.key.removePrefix("audiobook:")
                val full = runCatching { BooksApi(c).item(bookId) }.getOrNull() ?: return@collect
                app.books.play(c, full, cmd.pos, app.state.value?.bookSpeed ?: 1f)
                nav.navigate(Routes.NOW_PLAYING) { popUpTo(Routes.HOME); launchSingleTop = true }
            } else {
                // Server key "movie:12" / "episode:345" -> app key "m12" / "e345".
                val num = cmd.key.substringAfter(':').toIntOrNull() ?: return@collect
                val key = Media.keyOf(if (cmd.kind == "movie") Kind.Movie else Kind.Episode, num)
                app.playChoices[key] = PlayChoice(
                    audio = cmd.audio, audioLang = cmd.audioLang, subId = cmd.subId, subLang = cmd.subLang,
                    startMs = (cmd.pos * 1000).toLong(),
                )
                nav.navigate("player/$key") { popUpTo(Routes.HOME) }
            }
        }
    }

    // A profile without request rights must not stay on those tabs.
    LaunchedEffect(cfg.canRequest, route) {
        if (!cfg.canRequest && (route == Routes.REQUESTS || route == Routes.DOWNLOADS)) {
            nav.navigate(Routes.HOME) { popUpTo(Routes.HOME) { inclusive = true } }
        }
    }

    // Small badge on the Downloads tab, refreshed every 10 s.
    var active by remember { mutableIntStateOf(0) }
    LaunchedEffect(cfg.serverUrl, cfg.token, cfg.sab, cfg.profileKey, cfg.canRequest, needProfile) {
        if (!cfg.hasSab || !cfg.canRequest || needProfile) { active = 0; return@LaunchedEffect }
        val sab = Sab(cfg)
        while (true) {
            active = runCatching { sab.queue().slots.size }.getOrDefault(0)
            delay(10_000)
        }
    }

    FoundFoldersDialog()

    Scaffold(
        containerColor = HK.Bg,
        bottomBar = {
          Column {
            if (bookState.book != null && route != Routes.NOW_PLAYING && route != Routes.PLAYER && route != null) {
                MiniBookPlayer { nav.navigate(Routes.NOW_PLAYING) { launchSingleTop = true } }
            }
            if (showBar) {
                NavigationBar(containerColor = HK.Bg.copy(alpha = 0.97f), tonalElevation = 0.dp) {
                    visibleTabs.forEach { tab ->
                        NavigationBarItem(
                            selected = route == tab.route,
                            onClick = { go(tab.route) },
                            icon = {
                                if (tab.route == Routes.DOWNLOADS && active > 0) {
                                    BadgedBox(badge = { Badge(containerColor = HK.Accent, contentColor = HK.OnAccent) { Text("$active") } }) {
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
          }
        },
    ) { padding ->
        // Full-screen players draw behind the navigation bar themselves.
        val fullScreen = route == Routes.NOW_PLAYING || route == Routes.PLAYER
        // Back on the TV start page opens the side menu first, a second Back leaves the app.
        BackHandler(enabled = showRail && route == Routes.HOME && !railFocused) { runCatching { railFocus.requestFocus() } }
        Box(Modifier.fillMaxSize().padding(bottom = if (fullScreen) 0.dp else padding.calculateBottomPadding())) {
          Box(Modifier.fillMaxSize()) {
            // TV: the old page goes at once and the new one fades in quickly. With the default cross-fade the side menu
            // vanished while the old page was still fading and jumped left by the menu's width, which looked odd.
            NavHost(
                nav,
                startDestination = Routes.HOME,
                enterTransition = { if (tv) fadeIn(tween(160)) else fadeIn(tween(700)) },
                exitTransition = { if (tv) fadeOut(snap()) else fadeOut(tween(700)) },
                popEnterTransition = { if (tv) fadeIn(tween(160)) else fadeIn(tween(700)) },
                popExitTransition = { if (tv) fadeOut(snap()) else fadeOut(tween(700)) },
            ) {
                // Every page keeps the room for the side menu itself. When it was one padding around everything, the old
                // page jumped left by the menu's width in the moment the next page (without the menu) opened.
                fun page(r: String, arguments: List<NamedNavArgument> = emptyList(), content: @Composable (NavBackStackEntry) -> Unit) =
                    composable(r, arguments) { e ->
                        val rail = tv && (visibleTabs.any { it.route == r } || r == Routes.SEARCH)
                        Box(Modifier.fillMaxSize().padding(start = if (rail) RAIL_WIDTH else 0.dp)) { content(e) }
                    }
                page(Routes.HOME) {
                    HomeScreen(
                        onOpen = { nav.navigate("detail/$it") },
                        onPlay = { nav.navigate("player/$it") },
                        onLibrary = { k -> if (app.isTv) go(if (k == Kind.Movie) Routes.MOVIES else Routes.SERIES) else nav.navigate(if (k == Kind.Movie) Routes.MOVIES else Routes.SERIES) },
                        onSearch = { nav.navigate(Routes.SEARCH) },
                        onSettings = { nav.navigate(Routes.SETTINGS) },
                        onProfiles = { nav.navigate(Routes.PROFILES) { launchSingleTop = true } },
                    )
                }
                page(Routes.DETAIL, arguments = listOf(navArgument("id") { type = NavType.StringType })) {
                    DetailScreen(
                        id = it.arguments?.getString("id").orEmpty(),
                        onBack = { nav.popBackStack() },
                        onPlay = { id -> nav.navigate("player/$id") },
                        onOpen = { id -> nav.navigate("detail/$id") },
                        onPerson = { id -> nav.navigate("person/$id") },
                    )
                }
                page(Routes.PERSON, arguments = listOf(navArgument("id") { type = NavType.StringType })) {
                    PersonScreen(
                        id = it.arguments?.getString("id").orEmpty(),
                        onBack = { nav.popBackStack() },
                        onOpen = { key -> nav.navigate("detail/$key") },
                        onRequest = { t -> nav.navigate("request/${RequestTargets.put(t)}") },
                    )
                }
                page(Routes.MOVIES) {
                    LibraryScreen(Kind.Movie, onOpen = { nav.navigate("detail/$it") }, onBack = { nav.popBackStack() })
                }
                page(Routes.SERIES) {
                    LibraryScreen(Kind.Series, onOpen = { nav.navigate("detail/$it") }, onBack = { nav.popBackStack() })
                }
                page(Routes.PROFILES) {
                    ProfileScreen(
                        onDone = { if (!nav.popBackStack()) nav.navigate(Routes.HOME) },
                        onSettings = { nav.navigate(Routes.SETTINGS) },
                    )
                }
                page(Routes.PLAYER, arguments = listOf(navArgument("id") { type = NavType.StringType })) {
                    // A movie starts: the audiobook pauses.
                    LaunchedEffect(Unit) { app.books.pause() }
                    PlayerScreen(
                        id = it.arguments?.getString("id").orEmpty(),
                        onExit = { nav.popBackStack() },
                        onPlayNext = { next -> nav.navigate("player/$next") { popUpTo(Routes.PLAYER) { inclusive = true } } },
                    )
                }
                page(Routes.BOOKS) {
                    BooksScreen(
                        onBook = { nav.navigate("book/$it") },
                        onList = { f, t -> nav.navigate("books/list?f=${android.net.Uri.encode(f)}&t=${android.net.Uri.encode(t)}") },
                        onNowPlaying = { nav.navigate(Routes.NOW_PLAYING) { launchSingleTop = true } },
                        onSettings = { nav.navigate(Routes.SETTINGS) },
                        onProfiles = { nav.navigate(Routes.PROFILES) { launchSingleTop = true } },
                    )
                }
                page(Routes.BOOK, arguments = listOf(navArgument("id") { type = NavType.StringType })) {
                    BookDetailScreen(
                        id = it.arguments?.getString("id").orEmpty(),
                        onBack = { nav.popBackStack() },
                        onNowPlaying = { nav.navigate(Routes.NOW_PLAYING) { launchSingleTop = true } },
                        onList = { f, t -> nav.navigate("books/list?f=${android.net.Uri.encode(f)}&t=${android.net.Uri.encode(t)}") },
                    )
                }
                page(
                    Routes.BOOK_LIST,
                    arguments = listOf(
                        navArgument("f") { type = NavType.StringType; defaultValue = "" },
                        navArgument("t") { type = NavType.StringType; defaultValue = "" },
                    ),
                ) {
                    BookListScreen(
                        filter = it.arguments?.getString("f").orEmpty(),
                        title = it.arguments?.getString("t").orEmpty(),
                        onBack = { nav.popBackStack() },
                        onBook = { id -> nav.navigate("book/$id") },
                    )
                }
                page(Routes.NOW_PLAYING) {
                    NowPlayingScreen(onBack = { nav.popBackStack() }, onBook = { id -> nav.navigate("book/$id") })
                }
                page(Routes.SEARCH) {
                    SearchScreen(onBack = { nav.popBackStack() }, onOpen = { nav.navigate("detail/$it") })
                }
                page(Routes.REQUESTS) {
                    RequestsScreen(
                        onSettings = { nav.navigate(Routes.SETTINGS) },
                        onOpen = { t -> nav.navigate("request/${RequestTargets.put(t)}") },
                        onBook = { go(Routes.BOOKS) },
                    )
                }
                page(Routes.REQUEST, arguments = listOf(navArgument("id") { type = NavType.IntType })) {
                    RequestDetailScreen(
                        target = RequestTargets.get(it.arguments?.getInt("id") ?: 0),
                        onBack = { nav.popBackStack() },
                        onOpen = { t -> nav.navigate("request/${RequestTargets.put(t)}") },
                        onLibrary = { key -> nav.navigate("detail/$key") },
                    )
                }
                page(Routes.DOWNLOADS) { DownloadsScreen(onSettings = { nav.navigate(Routes.SETTINGS) }) }
                page(Routes.SETTINGS) { SettingsScreen(onBack = { nav.popBackStack() }, onProfiles = { nav.navigate(Routes.PROFILES) { launchSingleTop = true } }) }
            }
          }
            if (showRail) {
                TvRail(
                    tabs = visibleTabs,
                    route = route,
                    downloads = active,
                    profileName = cfg.profileName,
                    profileColor = cfg.profileColor,
                    showProfile = cfg.shared,
                    entry = railFocus,
                    onFocus = { railFocused = it },
                    onTab = ::go,
                    onSearch = { go(Routes.SEARCH) },
                    onProfiles = { nav.navigate(Routes.PROFILES) { launchSingleTop = true } },
                    onSettings = { nav.navigate(Routes.SETTINGS) },
                )
            }
            // Scrim behind the status bar so scrolled content never collides with the clock.
            if (route != Routes.PLAYER && route != Routes.NOW_PLAYING) {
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

private val RAIL_WIDTH = 72.dp

/**
 * The TV side menu: icons on the left edge, it opens with labels as soon as the focus comes in (D-pad left)
 * and lands on the current page. Right goes back into the page.
 */
@Composable
private fun TvRail(
    tabs: List<Tab>,
    route: String?,
    downloads: Int,
    profileName: String,
    profileColor: String?,
    showProfile: Boolean,
    entry: FocusRequester,
    onFocus: (Boolean) -> Unit,
    onTab: (String) -> Unit,
    onSearch: () -> Unit,
    onProfiles: () -> Unit,
    onSettings: () -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    val width by animateDpAsState(if (open) 236.dp else RAIL_WIDTH, label = "rail")
    val current = remember { FocusRequester() }
    Column(
        Modifier
            .fillMaxHeight()
            .width(width)
            .background(
                if (open) Brush.horizontalGradient(listOf(HK.Bg, HK.Bg, HK.Bg.copy(alpha = 0.92f)))
                else Brush.horizontalGradient(listOf(HK.Bg, HK.Bg)),
            )
            .onFocusChanged { open = it.hasFocus; onFocus(it.hasFocus) }
            .focusRequester(entry)
            .focusProperties { onEnter = { runCatching { current.requestFocus() } } }
            .focusGroup()
            .padding(horizontal = 12.dp, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        BrandMark(Modifier.padding(start = 8.dp, bottom = 12.dp).size(28.dp))
        // The pages scroll when the size setting makes them taller than the screen; profile and settings stay at the bottom.
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            RailItem(Icons.Rounded.Search, "Suchen", route == Routes.SEARCH, open, if (route == Routes.SEARCH) current else null, onClick = onSearch)
            tabs.forEach { t ->
                RailItem(
                    t.icon, t.label, route == t.route, open, if (route == t.route) current else null,
                    badge = if (t.route == Routes.DOWNLOADS && downloads > 0) "$downloads" else null,
                ) { onTab(t.route) }
            }
        }
        if (showProfile) {
            RailItem(Icons.Rounded.Person, profileName.ifBlank { "Profil" }, false, open, null, avatar = profileName to profileColor, onClick = onProfiles)
        }
        RailItem(Icons.Rounded.Settings, "Einstellungen", false, open, null, onClick = onSettings)
    }
}

@Composable
private fun RailItem(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    label: String,
    selected: Boolean,
    open: Boolean,
    requester: FocusRequester?,
    badge: String? = null,
    avatar: Pair<String, String?>? = null,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val fg = when {
        focused -> HK.Bg
        selected -> HK.Accent
        else -> HK.Muted
    }
    Row(
        Modifier
            .fillMaxWidth()
            .height(40.dp)
            .then(if (requester != null) Modifier.focusRequester(requester) else Modifier)
            .onFocusChanged { focused = it.isFocused }
            .clip(RoundedCornerShape(20.dp))
            .background(if (focused) HK.Text else Color.Transparent)
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box {
            if (avatar != null && avatar.first.isNotBlank()) Avatar(avatar.first, avatar.second, 24.dp)
            else Icon(icon, label, tint = fg, modifier = Modifier.size(24.dp))
            if (badge != null) {
                Badge(Modifier.align(Alignment.TopEnd), containerColor = HK.Accent, contentColor = HK.OnAccent) { Text(badge) }
            }
        }
        if (open) {
            Spacer(Modifier.width(16.dp))
            Text(
                label,
                color = if (focused) HK.Bg else if (selected) HK.Text else HK.Muted,
                style = MaterialTheme.typography.titleSmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}
