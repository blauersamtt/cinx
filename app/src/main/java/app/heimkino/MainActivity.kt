package app.heimkino

import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.CompositionLocalProvider
import app.heimkino.ui.HeimkinoNav
import app.heimkino.ui.HeimkinoTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        val container = (application as HeimkinoApp).container
        setContent {
            HeimkinoTheme {
                CompositionLocalProvider(LocalApp provides container) {
                    HeimkinoNav()
                }
            }
        }
    }

    /** While the player is open it gets every remote key, even when Compose has pulled the focus elsewhere. */
    override fun dispatchKeyEvent(event: android.view.KeyEvent): Boolean =
        app.heimkino.ui.PlayerKeys.handler?.invoke(event) == true || super.dispatchKeyEvent(event)
}
