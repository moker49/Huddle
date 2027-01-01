package org.efren.huddle

import android.app.Activity
import android.app.AlertDialog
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
import com.google.firebase.messaging.FirebaseMessaging


internal fun trusted(uri: Uri) = uri.scheme == "https" &&
    uri.encodedAuthority in listOf("chat.efren.org", "chat.efren.org:443")

@Suppress("DEPRECATION")
class MainActivity : Activity() {
    private lateinit var web: WebView
    private var port: WebMessagePort? = null
    private var insets = ""
    private var picker: ValueCallback<Array<Uri>>? = null
    private val downloads by lazy { Downloads(applicationContext) }
    private val worker = Executors.newSingleThreadExecutor()
    @Volatile private var target: String? = null

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        if (state == null) openNotification(intent)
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
            userAgentString += " HuddleAndroid/1 HuddlePush/1 HuddleDownloads/1"
        }
        web.isVerticalScrollBarEnabled = false
        web.isHorizontalScrollBarEnabled = false
        web.setBackgroundColor(0xff101514.toInt())
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                if (trusted(uri)) return false
                if (request.isForMainFrame && request.hasGesture() && (uri.scheme == "https" || uri.scheme == "http")) {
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
                        if (value.startsWith("{")) {
                            val request = runCatching { JSONObject(value) }.getOrNull() ?: return
                            if (request.optString("action") == "download") {
                                worker.execute {
                                    val result = runCatching { downloads.handle(request) }
                                    val reply = JSONObject().put("type", "download").put("id", request.optString("id"))
                                        .put("ok", result.isSuccess)
                                    runOnUiThread { if (port === pair[0]) send(reply.toString()) }
                                }
                            } else runCatching { pushRequest(request) }
                            return
                        }
                        target = value.takeIf { it.matches(Regex("[a-f0-9-]{36}")) }
                    }
                })
                web.postWebMessage(WebMessage("huddle-native-v1", arrayOf(pair[1])), Uri.parse(HOME))
                if (insets.isNotEmpty()) send(insets)
                pendingTopic?.let {
                    pendingTopic = null
                    openNotification(Intent(it))
                }
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame || isFinishing || isDestroyed) return
                AlertDialog.Builder(this@MainActivity, R.style.HuddleDialog)
                    .setTitle("Could not load Huddle")
                    .setMessage("Check your connection and try again.")
                    .setPositiveButton("Retry") { _, _ -> loadHome() }
                    .setNegativeButton("Close") { _, _ -> finish() }.show()
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                if (picker != null || !trusted(Uri.parse(view.url.orEmpty()))) return false
                val types = params.acceptTypes.flatMap { it.split(",") }.map { it.trim() }
                    .filter { it == "*/*" || it.startsWith("image/") || it.startsWith("video/") }
                if (types.isEmpty()) return false
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*").apply { if ("*/*" !in types) putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray()) }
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
            val name = URLUtil.guessFileName(url, disposition, if (uri.path?.endsWith(".bin") == true) null else mime)
            worker.execute {
                val result = runCatching { downloads.enqueue(uri, name) }
                runOnUiThread { toast(if (result.isSuccess) "Download started" else "Couldn’t start download") }
            }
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

    private var pendingPermission: JSONObject? = null
    private var pendingTopic: String? = null

    private fun openNotification(intent: Intent) {
        val id = intent.action?.takeIf { it.matches(Regex("[a-z0-9]+(/participation)?")) } ?: return
        if (port == null) pendingTopic = id
        else send(JSONObject().put("type", "openTopic").put("id", id).toString())
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        openNotification(intent)
    }

    override fun onPause() {
        visibleTopic = ""
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        send("""{"type":"resume"}""")
    }

    override fun onRequestPermissionsResult(code: Int, names: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(code, names, results)
        if (code == 81) pendingPermission?.let {
            pendingPermission = null
            pushRequest(it, false)
        }
    }

    private fun pushRequest(request: JSONObject, ask: Boolean = true) {
        val action = request.optString("action")
        if (action == "visible") {
            visibleTopic = if (web.isShown && !isFinishing) request.optString("topic") else ""
            if (visibleTopic.isNotEmpty()) clearTopic(visibleTopic)
            return
        }
        val reply = JSONObject().put("type", "push").put("id", request.optString("id"))
        fun finish() = send(reply.toString())
        val account = request.optString("account")
        val saved = pushPrefs.getString("account", "")
        if (action == "reset" || saved != "" && saved != account) {
            pushPrefs.edit().clear().apply()
            alerts.cancelAll()
            FirebaseMessaging.getInstance().apply {
                isAutoInitEnabled = false
                deleteToken()
            }
            if (action == "reset") return finish()
        }
        if (action == "confirm" && saved == account && pushPrefs.contains("secret")) {
            FirebaseMessaging.getInstance().isAutoInitEnabled = true
            pushPrefs.edit().putBoolean("enabled", true).apply()
            return finish()
        }
        alerts.createNotificationChannel(android.app.NotificationChannel(CHANNEL, "Messages", android.app.NotificationManager.IMPORTANCE_HIGH))
        if (action == "enable" && ask && Build.VERSION.SDK_INT >= 33 && !alerts.areNotificationsEnabled()) {
            pendingPermission = request
            requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 81)
            return
        }
        val allowed = alerts.areNotificationsEnabled() && alerts.getNotificationChannel(CHANNEL).importance != 0
        reply.put("allowed", allowed).put("enabled", pushPrefs.getBoolean("enabled", false))
        var secret = pushPrefs.getString("secret", null)
        if (action == "enable" && allowed && secret == null) {
            secret = ByteArray(32).also { java.security.SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
            pushPrefs.edit().putString("secret", secret).putString("account", account).apply()
        }
        reply.put("secret", secret)
        if (action == "state" && !pushPrefs.getBoolean("enabled", false)) return finish()
        if (!allowed || secret == null || action == "remove") return finish()
        FirebaseMessaging.getInstance().token.addOnCompleteListener(this) {
            if (it.isSuccessful) reply.put("token", it.result)
            finish()
        }
    }

    private fun loadHome() {
        // Refresh the entry document only. Hashed bundles and media stay cacheable.
        web.loadUrl("$HOME/?launch=${System.currentTimeMillis()}", mapOf("Cache-Control" to "no-cache"))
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
        visibleTopic = ""
        target = null
        if (port != null) worker.execute { downloads.cancel() }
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
