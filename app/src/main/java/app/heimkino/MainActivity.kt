package app.heimkino

import android.graphics.Color
import android.os.Bundle
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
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
        askForLocalNetwork()
        val container = (application as HeimkinoApp).container
        setContent {
            HeimkinoTheme {
                CompositionLocalProvider(LocalApp provides container) {
                    HeimkinoNav()
                }
            }
        }
    }

    /**
     * Android 17 blocks every connection into the home network until the user allows
     * "Geräte im lokalen Netzwerk". CINX lives on the NAS at home, so ask right at the start.
     */
    private val localNetwork = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    private fun askForLocalNetwork() {
        if (Build.VERSION.SDK_INT < 37) return
        if (checkSelfPermission(LOCAL_NETWORK) == PackageManager.PERMISSION_GRANTED) return
        localNetwork.launch(LOCAL_NETWORK)
    }

    /** While the player is open it gets every remote key, even when Compose has pulled the focus elsewhere. */
    override fun dispatchKeyEvent(event: android.view.KeyEvent): Boolean =
        app.heimkino.ui.PlayerKeys.handler?.invoke(event) == true || super.dispatchKeyEvent(event)
}

const val LOCAL_NETWORK = "android.permission.ACCESS_LOCAL_NETWORK"
