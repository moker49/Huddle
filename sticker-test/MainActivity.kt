package org.efren.huddle.stickertest

import android.app.Activity
import android.os.Bundle
import android.os.Build
import android.view.View
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.util.Base64
import android.view.inputmethod.*
import android.webkit.WebView
import android.widget.Toast
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private val worker = Executors.newSingleThreadExecutor()
    private lateinit var web: WebView

    @Suppress("DEPRECATION")
    private fun barIcons(light: Boolean) {
        if (Build.VERSION.SDK_INT >= 30) {
            val mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.insetsController?.setSystemBarsAppearance(if (light) mask else 0, mask)
        } else {
            var flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            if (light) flags = flags or View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
            if (light && Build.VERSION.SDK_INT >= 26) flags = flags or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
            window.decorView.systemUiVisibility = flags
        }
    }

    @Suppress("DEPRECATION")
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        if (Build.VERSION.SDK_INT >= 30) window.setDecorFitsSystemWindows(false)
        if (Build.VERSION.SDK_INT >= 28) {
            val params = window.attributes
            params.layoutInDisplayCutoutMode = if (Build.VERSION.SDK_INT >= 30)
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
            else WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            window.attributes = params
        }
        window.statusBarColor = 0
        window.navigationBarColor = 0
        if (Build.VERSION.SDK_INT >= 28) window.navigationBarDividerColor = 0
        if (Build.VERSION.SDK_INT >= 29) {
            window.isNavigationBarContrastEnforced = false
            window.isStatusBarContrastEnforced = false
        }
        web = object : WebView(this) {
            override fun onCreateInputConnection(info: EditorInfo): InputConnection? {
                val connection = super.onCreateInputConnection(info) ?: return null
                info.contentMimeTypes = arrayOf("image/png", "image/webp", "image/gif", "image/jpeg")
                return object : InputConnectionWrapper(connection, false) {
                    override fun commitContent(content: InputContentInfo, flags: Int, opts: Bundle?): Boolean {
                        if (!content.description.hasMimeType("image/*")) return false
                        val grant = flags and InputConnection.INPUT_CONTENT_GRANT_READ_URI_PERMISSION != 0
                        try {
                            if (grant) content.requestPermission()
                        } catch (_: Exception) {
                            failure()
                            return false
                        }
                        worker.execute {
                            try {
                                val output = ByteArrayOutputStream()
                                contentResolver.openInputStream(content.contentUri)!!.use { input ->
                                    val buffer = ByteArray(16384)
                                    while (true) {
                                        val n = input.read(buffer)
                                        if (n < 0) break
                                        if (output.size() + n > 10 * 1024 * 1024) throw Exception()
                                        output.write(buffer, 0, n)
                                    }
                                }
                                val data = Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)
                                val mime = when (content.description.getMimeType(0)) {
                                    "image/gif" -> "image/gif"
                                    "image/webp" -> "image/webp"
                                    "image/jpeg" -> "image/jpeg"
                                    else -> "image/png"
                                }
                                runOnUiThread {
                                    if (!isDestroyed) web.evaluateJavascript("insertSticker('data:$mime;base64,$data')", null)
                                }
                            } catch (_: Exception) {
                                failure()
                            } finally {
                                if (grant) content.releasePermission()
                            }
                        }
                        return true
                    }
                }
            }
        }
        web.settings.javaScriptEnabled = true
        web.settings.allowFileAccess = false
        web.settings.allowContentAccess = false
        web.setBackgroundColor(0xff101514.toInt())
        web.addJavascriptInterface(object {
            @JavascriptInterface fun lightBackground(light: Boolean) {
                runOnUiThread { if (!isDestroyed) barIcons(light) }
            }
        }, "Bars")
        setContentView(web)
        barIcons(false)
        web.loadDataWithBaseURL(null, """
            <!doctype html><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
            <style>
              html{background:#101514}
              html.light{background:#82d5c7}
              body{margin:0;padding:64px 18px;color:#e0e9e6;font:18px/1.5 system-ui}
              button{display:block;margin:0 auto 18px;border:none;border-radius:30px;background:#82d5c7;color:#101514;font:inherit;padding:12px 22px}
              .light button{background:#101514;color:#82d5c7}
              #field{background:#202b29;border-radius:18px;padding:16px;min-height:90px;outline:none;caret-color:#82d5c7;overflow-wrap:anywhere}
              #field:empty:before{content:'Type or insert a sticker';color:#99aaa5;pointer-events:none}
              img{max-width:min(100%,180px);max-height:180px;vertical-align:middle}
            </style>
            <button onclick="Bars.lightBackground(document.documentElement.classList.toggle('light'))">Switch background</button>
            <div id="field" role="textbox" aria-label="Message" contenteditable="true"></div>
            <script>
              const field = document.querySelector('#field');
              function insertSticker(src) {
                field.focus();
                const selection = getSelection();
                if (!selection.rangeCount || !field.contains(selection.anchorNode)) selection.collapse(field,field.childNodes.length);
                const range = selection.getRangeAt(0);
                const img = new Image();
                img.alt = 'Sticker';
                img.onerror = () => img.replaceWith('Could not display this sticker');
                img.src = src;
                range.deleteContents();
                range.insertNode(img);
                selection.collapse(img.parentNode,Array.prototype.indexOf.call(img.parentNode.childNodes,img)+1);
                img.scrollIntoView({block:'nearest'});
              }
            </script>
        """.trimIndent(), "text/html", "utf-8", null)
    }

    private fun failure() {
        runOnUiThread { Toast.makeText(this, "Could not read sticker (10 MB max)", Toast.LENGTH_SHORT).show() }
    }

    override fun onDestroy() {
        worker.shutdown()
        web.destroy()
        super.onDestroy()
    }
}
