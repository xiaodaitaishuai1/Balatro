package com.local.balatro

import android.annotation.SuppressLint
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.view.View
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader

private const val GAME_URL = "https://appassets.androidplatform.net/game/index.html"

class MainActivity : ComponentActivity() {
    private lateinit var game: WebView
    private var thermalStatus = 0
    private var stopThermalUpdates: (() -> Unit)? = null

    private fun applyThermalStatus() {
        game.evaluateJavascript("window.gameThermal && gameThermal($thermalStatus)", null)
    }

    override fun onStart() {
        super.onStart()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val power = getSystemService(PowerManager::class.java) ?: return
            val listener = PowerManager.OnThermalStatusChangedListener { status ->
                if (stopThermalUpdates != null) {
                    thermalStatus = status
                    applyThermalStatus()
                }
            }
            // The framework delivers the initial status on registration. Some
            // vendor WebView devices lack a working thermal service.
            runCatching {
                power.addThermalStatusListener(mainExecutor, listener)
                stopThermalUpdates = { power.removeThermalStatusListener(listener) }
            }
        }
    }

    override fun onStop() {
        val unsubscribe = stopThermalUpdates
        stopThermalUpdates = null
        runCatching { unsubscribe?.invoke() }
        super.onStop()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/game/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        game = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                blockNetworkLoads = true
                allowFileAccess = false
                allowContentAccess = false
                mediaPlaybackRequiresUserGesture = false
                setSupportZoom(false)
            }
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView, url: String) {
                    if (url == GAME_URL) applyThermalStatus()
                }

                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
                    request.url.toString() != GAME_URL

                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse {
                    // Never fall through to the network, including on an asset miss.
                    return loader.shouldInterceptRequest(request.url)
                        ?: WebResourceResponse("text/plain", "UTF-8", 403, "Offline", emptyMap(), null)
                }
            }
        }
        val container = FrameLayout(this).apply { addView(game) }
        ViewCompat.setOnApplyWindowInsetsListener(container) { view, insets ->
            val safe = insets.getInsets(WindowInsetsCompat.Type.displayCutout())
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
            insets
        }
        setContentView(container)
        onBackPressedDispatcher.addCallback(this) {
            game.evaluateJavascript("window.gameBack && gameBack()", null)
        }
        game.loadUrl(GAME_URL)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            WindowCompat.getInsetsController(window, window.decorView).apply {
                systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                hide(WindowInsetsCompat.Type.systemBars())
            }
        }
    }

    override fun onPause() {
        game.evaluateJavascript("window.gamePause && gamePause(true)", null)
        game.onPause()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        game.onResume()
        game.evaluateJavascript("window.gamePause && gamePause(false)", null)
    }

    override fun onDestroy() {
        (game.parent as? ViewGroup)?.removeView(game)
        game.destroy()
        super.onDestroy()
    }
}
