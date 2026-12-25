package com.skycord.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class MainActivity : Activity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var splashOverlay: FrameLayout
    private var customVideoView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingWebPermission: PermissionRequest? = null
    private val httpExecutor = Executors.newCachedThreadPool()
    private var bridgeScript: String = ""

    companion object {
        private const val FILE_CHOOSER_REQ = 1001
        private const val MEDIA_PERM_REQ = 1002
        private const val DISCORD_URL = "https://discord.com/app"
        // Modern desktop Chrome UA ensures discord.com/app serves the full interactive web client instead of a Store redirect
        private const val DESKTOP_CHROME_UA =
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36"
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.statusBarColor = Color.parseColor("#080A0F")
        window.navigationBarColor = Color.parseColor("#080A0F")

        bridgeScript = try {
            assets.open("skycord-mobile-bridge.js").bufferedReader().use { it.readText() }
        } catch (_: Exception) {
            ""
        }

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#080A0F"))
            fitsSystemWindows = true
        }
        val root = rootContainer

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#080A0F"))
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            overScrollMode = View.OVER_SCROLL_NEVER
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
            }
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = true
            settings.allowContentAccess = true
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            settings.setSupportZoom(false)
            settings.builtInZoomControls = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.userAgentString = DESKTOP_CHROME_UA

            val cm = CookieManager.getInstance()
            cm.setAcceptCookie(true)
            cm.setAcceptThirdPartyCookies(this, true)

            addJavascriptInterface(SkycordNativeBridge(), "SkycordNative")

            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val uri = request?.url ?: return false
                    val host = (uri.host ?: "").lowercase()
                    val keepInside = host.endsWith("discord.com")
                        || host.endsWith("discordapp.com")
                        || host.endsWith("discord.gg")
                        || host.endsWith("hcaptcha.com")
                        || host.endsWith("cloudflare.com")
                        || host.endsWith("accounts.google.com")
                    if (keepInside) return false
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                    } catch (_: Exception) {
                    }
                    return true
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    if (url != null && url.contains("discord.com")) {
                        if (bridgeScript.isNotEmpty()) {
                            view?.evaluateJavascript(bridgeScript, null)
                        }
                        splashOverlay.animate().alpha(0f).setDuration(220).withEndAction {
                            splashOverlay.visibility = View.GONE
                        }.start()
                    }
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView?,
                    callback: ValueCallback<Array<Uri>>?,
                    params: FileChooserParams?
                ): Boolean {
                    filePathCallback?.onReceiveValue(null)
                    filePathCallback = callback
                    return try {
                        val intent = params?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "*/*"
                        }
                        startActivityForResult(intent, FILE_CHOOSER_REQ)
                        true
                    } catch (_: Exception) {
                        filePathCallback = null
                        false
                    }
                }

                override fun onPermissionRequest(request: PermissionRequest?) {
                    if (request == null) return
                    runOnUiThread {
                        val needed = mutableListOf<String>()
                        if (request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE) &&
                            checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
                        ) {
                            needed.add(Manifest.permission.RECORD_AUDIO)
                        }
                        if (request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE) &&
                            checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED
                        ) {
                            needed.add(Manifest.permission.CAMERA)
                        }
                        if (needed.isNotEmpty()) {
                            pendingWebPermission = request
                            requestPermissions(needed.toTypedArray(), MEDIA_PERM_REQ)
                        } else {
                            request.grant(request.resources)
                        }
                    }
                }

                override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                    if (view == null) return
                    runOnUiThread {
                        if (customVideoView != null) {
                            callback?.onCustomViewHidden()
                            return@runOnUiThread
                        }
                        customVideoView = view
                        customViewCallback = callback
                        view.setBackgroundColor(Color.BLACK)
                        rootContainer.addView(
                            view,
                            FrameLayout.LayoutParams(
                                FrameLayout.LayoutParams.MATCH_PARENT,
                                FrameLayout.LayoutParams.MATCH_PARENT
                            )
                        )
                        webView.visibility = View.GONE
                    }
                }

                override fun onHideCustomView() {
                    runOnUiThread {
                        val v = customVideoView ?: return@runOnUiThread
                        rootContainer.removeView(v)
                        customVideoView = null
                        webView.visibility = View.VISIBLE
                        try { customViewCallback?.onCustomViewHidden() } catch (_: Exception) { }
                        customViewCallback = null
                    }
                }
            }

            setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
                try {
                    val req = DownloadManager.Request(Uri.parse(url))
                    req.setMimeType(mimeType)
                    val cookies = CookieManager.getInstance().getCookie(url)
                    if (!cookies.isNullOrEmpty()) req.addRequestHeader("cookie", cookies)
                    req.addRequestHeader("User-Agent", userAgent)
                    val filename = URLUtil.guessFileName(url, contentDisposition, mimeType)
                    req.setTitle(filename)
                    req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename)
                    val dm = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
                    dm.enqueue(req)
                    Toast.makeText(this@MainActivity, "Downloading $filename...", Toast.LENGTH_SHORT).show()
                } catch (_: Exception) {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                    } catch (_: Exception) {
                    }
                }
            }
        }

        splashOverlay = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#080A0F"))
            val box = android.widget.LinearLayout(this@MainActivity).apply {
                orientation = android.widget.LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                val title = TextView(this@MainActivity).apply {
                    text = "SKYCORD"
                    textSize = 26f
                    setTextColor(Color.parseColor("#9DBFEA"))
                    letterSpacing = 0.14f
                    gravity = Gravity.CENTER
                }
                val sub = TextView(this@MainActivity).apply {
                    text = "Loading Discord + Skycord plugins..."
                    textSize = 13f
                    setTextColor(Color.parseColor("#7E8CA3"))
                    gravity = Gravity.CENTER
                    setPadding(0, 14, 0, 28)
                }
                val bar = ProgressBar(this@MainActivity)
                addView(title)
                addView(sub)
                addView(bar)
            }
            addView(
                box,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.WRAP_CONTENT,
                    FrameLayout.LayoutParams.WRAP_CONTENT,
                    Gravity.CENTER
                )
            )
        }

        root.addView(
            webView,
            FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
        )
        root.addView(
            splashOverlay,
            FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
        )
        setContentView(root)

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
            splashOverlay.visibility = View.GONE
        } else {
            webView.loadUrl(DISCORD_URL)
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == MEDIA_PERM_REQ) {
            val req = pendingWebPermission
            pendingWebPermission = null
            if (req != null) {
                val allowed = mutableListOf<String>()
                for (res in req.resources) {
                    val ok = when (res) {
                        PermissionRequest.RESOURCE_AUDIO_CAPTURE ->
                            checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
                        PermissionRequest.RESOURCE_VIDEO_CAPTURE ->
                            checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
                        else -> true
                    }
                    if (ok) allowed.add(res)
                }
                if (allowed.isNotEmpty()) req.grant(allowed.toTypedArray()) else req.deny()
            }
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == FILE_CHOOSER_REQ) {
            val result = if (resultCode == RESULT_OK && data != null) {
                WebChromeClient.FileChooserParams.parseResult(resultCode, data)
            } else {
                null
            }
            filePathCallback?.onReceiveValue(result)
            filePathCallback = null
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (customVideoView != null) {
            val v = customVideoView
            customVideoView = null
            if (v != null) rootContainer.removeView(v)
            webView.visibility = View.VISIBLE
            try { customViewCallback?.onCustomViewHidden() } catch (_: Exception) { }
            customViewCallback = null
            return
        }
        webView.evaluateJavascript(
            "(function(){return (window.__scMobHandleBack && window.__scMobHandleBack()) ? '1' : '0';})()"
        ) { handled ->
            if (handled != "\"1\"") {
                if (webView.canGoBack()) webView.goBack()
                else super.onBackPressed()
            }
        }
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onDestroy() {
        httpExecutor.shutdownNow()
        super.onDestroy()
    }

    inner class SkycordNativeBridge {
        @JavascriptInterface
        fun readAsset(relPath: String): String {
            return try {
                val clean = relPath.replace('\\', '/').trimStart('/')
                if (clean.isEmpty() || clean.contains("..") || clean.startsWith("/")) return ""
                assets.open("skycord/$clean").bufferedReader(Charsets.UTF_8).use { it.readText() }
            } catch (_: Exception) {
                ""
            }
        }

        @JavascriptInterface
        fun sendEnterKey() {
            runOnUiThread {
                try {
                    webView.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER))
                    webView.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ENTER))
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun getDeviceName(): String {
            return try {
                val mfg = (Build.MANUFACTURER ?: "").trim()
                val mod = (Build.MODEL ?: "").trim()
                val raw = when {
                    mod.isEmpty() && mfg.isEmpty() -> "Android Phone"
                    mfg.isEmpty() -> mod
                    mod.isEmpty() -> mfg
                    mod.lowercase().startsWith(mfg.lowercase()) -> mod
                    else -> "${mfg.replaceFirstChar { it.uppercase() }} $mod"
                }
                raw.replace(Regex("[\\r\\n\\t]+"), " ").take(48)
            } catch (_: Exception) {
                "Android Phone"
            }
        }

        @JavascriptInterface
        fun downloadFile(urlStr: String, filename: String) {
            runOnUiThread {
                try {
                    val uri = Uri.parse(urlStr)
                    if (uri.scheme != "https" && uri.scheme != "http") return@runOnUiThread
                    val safeName = filename.replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { "skycord_image.png" }
                    val req = DownloadManager.Request(uri)
                    val cookies = CookieManager.getInstance().getCookie(urlStr)
                    if (!cookies.isNullOrEmpty()) req.addRequestHeader("cookie", cookies)
                    req.addRequestHeader("User-Agent", DESKTOP_CHROME_UA)
                    req.setTitle(safeName)
                    req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, safeName)
                    val dm = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
                    dm.enqueue(req)
                    Toast.makeText(this@MainActivity, "Downloading $safeName...", Toast.LENGTH_SHORT).show()
                } catch (_: Exception) {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(urlStr)))
                    } catch (_: Exception) {
                    }
                }
            }
        }

        @JavascriptInterface
        fun httpRequest(reqId: String, urlStr: String, method: String, headersJson: String, body: String) {
            httpExecutor.execute {
                var conn: HttpURLConnection? = null
                try {
                    val u = URL(urlStr)
                    if (u.protocol != "https") {
                        dispatchNativeRes(reqId, 0, "", "Only HTTPS allowed")
                        return@execute
                    }
                    conn = (u.openConnection() as HttpURLConnection).apply {
                        requestMethod = if (method.uppercase() == "POST") "POST" else "GET"
                        connectTimeout = 7000
                        readTimeout = 8000
                        instanceFollowRedirects = true
                        setRequestProperty("Accept", "*/*")
                    }
                    if (headersJson.isNotBlank()) {
                        try {
                            val obj = JSONObject(headersJson)
                            val keys = obj.keys()
                            while (keys.hasNext()) {
                                val k = keys.next()
                                conn.setRequestProperty(k, obj.optString(k, ""))
                            }
                        } catch (_: Exception) {
                        }
                    }
                    if (conn.requestMethod == "POST") {
                        conn.doOutput = true
                        conn.outputStream.use { os ->
                            os.write(body.toByteArray(Charsets.UTF_8))
                        }
                    }
                    val code = conn.responseCode
                    val stream = if (code in 200..299) conn.inputStream else (conn.errorStream ?: conn.inputStream)
                    val text = if (stream != null) {
                        BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).use { it.readText() }
                    } else {
                        ""
                    }
                    dispatchNativeRes(reqId, code, text, "")
                } catch (e: Exception) {
                    dispatchNativeRes(reqId, 0, "", e.message ?: "Request failed")
                } finally {
                    conn?.disconnect()
                }
            }
        }
    }

    private fun dispatchNativeRes(reqId: String, status: Int, body: String, error: String) {
        val js = "window.__skycordNativeRes && window.__skycordNativeRes(" +
            JSONObject.quote(reqId) + "," +
            status + "," +
            JSONObject.quote(body) + "," +
            JSONObject.quote(error) + ");"
        runOnUiThread {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
                webView.evaluateJavascript(js, null)
            }
        }
    }
}
