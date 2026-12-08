package app.heimkino

import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import app.heimkino.ui.HeimkinoNav
import app.heimkino.ui.HeimkinoTheme
import app.heimkino.ui.TvScaled

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        applyBars(light = false)
        askForLocalNetwork()
        val container = (application as HeimkinoApp).container
        setContent {
            val state by container.state.collectAsState()
            val systemDark = isSystemInDarkTheme()
            val light = when (state?.theme) {
                "light" -> true
                "dark" -> false
                else -> !systemDark
            }
            LaunchedEffect(light) { applyBars(light) }
            HeimkinoTheme(light) {
                CompositionLocalProvider(LocalApp provides container) {
                    TvScaled(container.isTv, state?.tvScale ?: 0f) { HeimkinoNav() }
                }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        (application as HeimkinoApp).container.foreground.value = true
    }

    override fun onStop() {
        (application as HeimkinoApp).container.foreground.value = false
        super.onStop()
    }

    /** Status and navigation bar icons dark on the light theme, light on the dark one. */
    private fun applyBars(light: Boolean) {
        val style = if (light) SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT) else SystemBarStyle.dark(Color.TRANSPARENT)
        enableEdgeToEdge(statusBarStyle = style, navigationBarStyle = style)
    }

    /**
     * Android 17 blocks every connection into the home network until the user allows
     * "Geräte im lokalen Netzwerk". CINX lives on the NAS at home, so ask right at the start.
     * Android 13+: the notification of the audiobook player needs its own permission.
     */
    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { }

    private fun askForLocalNetwork() {
        val wanted = buildList {
            if (Build.VERSION.SDK_INT >= 37) add(LOCAL_NETWORK)
            if (Build.VERSION.SDK_INT >= 33) add(android.Manifest.permission.POST_NOTIFICATIONS)
        }.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (wanted.isNotEmpty()) permissions.launch(wanted.toTypedArray())
    }

    /** While the player is open it gets every remote key, even when Compose has pulled the focus elsewhere. */
    override fun dispatchKeyEvent(event: android.view.KeyEvent): Boolean =
        app.heimkino.ui.PlayerKeys.handler?.invoke(event) == true || super.dispatchKeyEvent(event)
}

const val LOCAL_NETWORK = "android.permission.ACCESS_LOCAL_NETWORK"
