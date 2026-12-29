package org.efren.huddle

import android.app.Activity
import android.app.AlertDialog
import android.app.DownloadManager
import android.content.Intent
import android.net.Uri
import android.os.*
import android.util.Base64
import android.view.*
import android.view.inputmethod.*
import android.webkit.*
import android.widget.FrameLayout
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors
import org.json.JSONObject

private const val HOME = "https://chat.efren.org"
private fun trusted(uri: Uri) = uri.scheme == "https" &&
    uri.encodedAuthority in listOf("chat.efren.org", "chat.efren.org:443")

@Suppress("DEPRECATION")
class MainActivity : Activity() {
    private lateinit var web: WebView
    private var port: WebMessagePort? = null
    private var insets = ""
    private var picker: ValueCallback<Array<Uri>>? = null
    private val worker = Executors.newSingleThreadExecutor()
    @Volatile private var target: String? = null

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        window.setDecorFitsSystemWindows(false)
        window.attributes = window.attributes.apply {
            layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
        }
        window.statusBarColor = 0
        window.navigationBarColor = 0
        window.navigationBarDividerColor = 0
        window.isNavigationBarContrastEnforced = false
        window.isStatusBarContrastEnforced = false

        web = object : WebView(this) {
            override fun onCreateInputConnection(info: EditorInfo): InputConnection? {
                val base = super.onCreateInputConnection(info) ?: return null
                info.contentMimeTypes = arrayOf("image/png", "image/webp", "image/gif", "image/jpeg")
                return object : InputConnectionWrapper(base, false) {
                    override fun commitContent(content: InputContentInfo, flags: Int, opts: Bundle?): Boolean {
                        val editor = target ?: return false
                        if (content.contentUri.scheme != "content" || !content.description.hasMimeType("image/*")) return false
                        val grant = flags and InputConnection.INPUT_CONTENT_GRANT_READ_URI_PERMISSION != 0
                        try {
                            if (grant) content.requestPermission()
                        } catch (_: Exception) { return false }
                        worker.execute {
                            try {
                                val data = readSticker(content.contentUri)
                                runOnUiThread {
                                    if (target == editor) send("""{"type":"image","target":"$editor","data":"$data"}""")
                                }
                            } catch (_: Exception) {
                                runOnUiThread { toast("Could not open sticker. Use an image up to 10 MB.") }
                            } finally {
                                if (grant) content.releasePermission()
                            }
                        }
                        return true
                    }
                }
            }
        }
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            userAgentString += " HuddleAndroid/1"
        }
        web.setBackgroundColor(0xff101514.toInt())
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                if (trusted(uri)) return false
                if (request.isForMainFrame && request.hasGesture() && uri.scheme == "https") {
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                }
                return true
            }
            override fun shouldInterceptRequest(view: WebView, req: WebResourceRequest): WebResourceResponse? {
                if (req.isForMainFrame && !trusted(req.url)) return WebResourceResponse("text/plain","utf-8",null)
                return null
            }
            override fun onPageStarted(view: WebView, url: String, icon: android.graphics.Bitmap?) = disconnect()
            override fun onPageFinished(view: WebView, url: String) {
                if (!trusted(Uri.parse(url)) || port != null) return
                val pair = web.createWebMessageChannel()
                port = pair[0]
                pair[0].setWebMessageCallback(object : WebMessagePort.WebMessageCallback() {
                    override fun onMessage(source: WebMessagePort, message: WebMessage) {
                        if (pair[0] !== port) return
                        val value = message.data.orEmpty()
                        target = value.takeIf { it.matches(Regex("[a-f0-9-]{36}")) }
                    }
                })
                web.postWebMessage(WebMessage("huddle-native-v1", arrayOf(pair[1])), Uri.parse(HOME))
                if (insets.isNotEmpty()) send(insets)
                showLoadedBuild()
                showLoadedBuild()
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame || isFinishing || isDestroyed) return
                AlertDialog.Builder(this@MainActivity).setMessage("Could not load Huddle.")
                    .setPositiveButton("Retry") { _, _ -> loadHome() }
                    .setNegativeButton("Close") { _, _ -> finish() }.show()
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                if (picker != null || !trusted(Uri.parse(view.url.orEmpty()))) return false
                val types = params.acceptTypes.flatMap { it.split(",") }.map { it.trim() }
                    .filter { it.startsWith("image/") || it.startsWith("video/") }
                if (types.isEmpty()) return false
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
                return try {
                    startActivityForResult(intent, 1)
                    picker = callback
                    true
                } catch (_: Exception) { false }
            }
        }
        web.setDownloadListener { url, _, disposition, mime, _ ->
            val uri = Uri.parse(url)
            if (trusted(uri) && uri.path.orEmpty().startsWith("/api/files/")) {
                val name = URLUtil.guessFileName(url, disposition, mime).substringAfterLast('/')
                runCatching {
                    val request = DownloadManager.Request(uri).setTitle(name)
                        .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
                        .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    getSystemService(DownloadManager::class.java).enqueue(request)
                }.onFailure { toast("Download failed") }
            } else toast("Open Huddle in a browser to download this file.")
        }

        val root = FrameLayout(this)
        root.addView(web)
        root.setOnApplyWindowInsetsListener { _, input ->
            val bars = input.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            val keyboard = input.getInsets(WindowInsets.Type.ime()).bottom.takeIf { it > bars.bottom } ?: 0
            root.setPadding(0, 0, 0, keyboard)
            val density = resources.displayMetrics.density
            val next = JSONObject().put("type", "insets")
                .put("top", bars.top / density).put("bottom", if (keyboard > 0) 0 else bars.bottom / density)
                .put("left", bars.left / density).put("right", bars.right / density).toString()
            if (next != insets) { insets = next; send(next) }
            WindowInsets.CONSUMED
        }
        setContentView(root)
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { onBackPressed() }
        }
        loadHome()
    }

    private fun loadHome() {
        // Refresh the entry document only. Hashed bundles and media stay cacheable.
        web.loadUrl("$HOME/?launch=${System.currentTimeMillis()}", mapOf("Cache-Control" to "no-cache"))
    }

    private fun showLoadedBuild() {
        web.evaluateJavascript("""
            location.origin === '$HOME' &&
            document.querySelector('script[type="module"][src^="/assets/index-"]')?.getAttribute('src')
        """.trimIndent()) { result ->
            if (isDestroyed || isFinishing) return@evaluateJavascript
            val build = Regex("""index-([A-Za-z0-9_-]+)\.js""").find(result.orEmpty())?.groupValues?.get(1)
            if (build == null) {
                toast("Could not identify the Huddle build")
                return@evaluateJavascript
            }
            val prefs = getPreferences(MODE_PRIVATE)
            if (prefs.getString("lastBuild", null) != build) {
                Toast.makeText(this, "Huddle build $build", Toast.LENGTH_LONG).show()
                prefs.edit().putString("lastBuild", build).apply()
            }
        }
    }

    private fun readSticker(uri: Uri): String {
        val bytes = ByteArrayOutputStream()
        contentResolver.openInputStream(uri)!!.use { stream ->
            val buffer = ByteArray(16384)
            while (true) {
                val n = stream.read(buffer)
                if (n < 0) break
                require(bytes.size() + n <= 10 * 1024 * 1024)
                bytes.write(buffer, 0, n)
            }
        }
        val raw = bytes.toByteArray()
        val header = String(raw, 0, minOf(12, raw.size), Charsets.ISO_8859_1)
        val type = when {
            header.startsWith("\u0089PNG") -> "png"
            header.startsWith("GIF8") -> "gif"
            header.startsWith("\u00ff\u00d8\u00ff") -> "jpeg"
            header.startsWith("RIFF") && header.endsWith("WEBP") -> "webp"
            else -> error("Unsupported image")
        }
        return "image/$type;base64," + Base64.encodeToString(raw, Base64.NO_WRAP)
    }

    override fun onActivityResult(code: Int, result: Int, intent: Intent?) {
        super.onActivityResult(code, result, intent)
        if (code != 1) return
        val clips = intent?.clipData
        val files = if (clips == null) listOfNotNull(intent?.data)
            else (0 until clips.itemCount).mapNotNull { clips.getItemAt(it).uri }
        val selected = files.filter { it.scheme == "content" }.toTypedArray()
        picker?.onReceiveValue(selected.takeIf { result == RESULT_OK && it.isNotEmpty() })
        picker = null
    }

    override fun onBackPressed() {
        web.evaluateJavascript("location.origin === '$HOME' && window.huddleBack?.()") { handled ->
            if (handled != "true") moveTaskToBack(true)
        }
    }

    private fun toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_SHORT).show()
    private fun send(data: String) { port?.postMessage(WebMessage(data)) }
    private fun disconnect() {
        target = null
        port?.close()
        port = null
    }
    override fun onDestroy() {
        disconnect()
        picker?.onReceiveValue(null)
        worker.shutdown()
        web.destroy()
        super.onDestroy()
    }
}
