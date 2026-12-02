package org.baumiweb.dnd

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.WindowManager
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts

/**
 * The whole app: one full-screen WebView on the web client the server serves (BuildConfig.SERVER_URL).
 * The page runs exactly as in a phone browser (it uses location.origin as its server, see
 * src/server.ts), so every server deploy updates the app too. This class only adds what a bare
 * WebView lacks: picking pictures, the back button, links to other sites, the screen staying on,
 * and updates of the app itself (Updater).
 */
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private val home: Uri = Uri.parse(BuildConfig.SERVER_URL)
    private val updater = Updater(this)

    /** The page's <input type="file"> waiting for the picker (portraits, Read from screenshot). */
    private var pendingFiles: ValueCallback<Array<Uri>>? = null
    private val pickFiles = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        pendingFiles?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data))
        pendingFiles = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // A sheet propped up beside the dice shouldn't go dark mid-fight.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        web = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#131417")) // --bg, so loading isn't a white flash
            settings.javaScriptEnabled = true
            // The login token and the roll mode live in localStorage.
            settings.domStorageEnabled = true
            // Only the server's pages: no reading files on the phone, no content:// URLs.
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.setGeolocationEnabled(false)
            settings.mediaPlaybackRequiresUserGesture = false // slot machine sounds
            settings.userAgentString += " DnDBaumiondAndroid/${BuildConfig.VERSION_NAME}"
            webViewClient = Client()
            webChromeClient = Chrome()
        }
        setContentView(web)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (web.canGoBack()) web.goBack() else finish()
            }
        })

        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) {
            web.loadUrl(home.toString())
        }
        updater.check()
    }

    override fun onResume() {
        super.onResume()
        updater.onResume()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onDestroy() {
        pendingFiles?.onReceiveValue(null)
        web.destroy()
        super.onDestroy()
    }

    private inner class Client : WebViewClient() {
        /** Pages on the server stay in the app; anything else (the Windows download, Anthropic's console) opens in the browser. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url
            if (url.scheme == home.scheme && url.authority == home.authority) return false
            try {
                startActivity(Intent(Intent.ACTION_VIEW, url))
            } catch (_: ActivityNotFoundException) {
                // Nothing on the phone can open it; stay put.
            }
            return true
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) view.loadDataWithBaseURL(null, offlinePage(error.description), "text/html", "utf-8", null)
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            pendingFiles?.onReceiveValue(null)
            pendingFiles = callback
            return try {
                pickFiles.launch(params.createIntent())
                true
            } catch (_: ActivityNotFoundException) {
                pendingFiles = null
                false
            }
        }
    }

    /** Shown when the server can't be reached (no signal, or the server is down). */
    private fun offlinePage(reason: CharSequence): String {
        val escaped = reason.toString().replace("&", "&amp;").replace("<", "&lt;")
        return """
            <!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
            <body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#131417;color:#eeece8;font:16px system-ui,sans-serif;text-align:center">
              <div style="padding:24px">
                <h1 style="font-size:22px;margin:0 0 8px">Can't reach the table</h1>
                <p style="color:#a9aeb7;margin:0 0 20px">Check your connection, then try again.<br><small>$escaped</small></p>
                <a href="${home}" style="display:inline-block;padding:12px 22px;background:#c53131;color:#fff;border-radius:4px;text-decoration:none;font-weight:600">Try again</a>
              </div>
            </body>
        """.trimIndent()
    }
}
