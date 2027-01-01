package org.efren.huddle

import android.app.DownloadManager
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.io.OutputStream

// All calls run on the activity's serial worker. Only generated PNGs need to
// cross the WebView bridge. Android downloads remote originals independently.
internal class Downloads(private val context: Context) {
    private val resolver = context.contentResolver
    private val gifs = Regex("""media\d*\.giphy\.com""")
    private data class Export(val id: String, val uri: Uri, val output: OutputStream, val size: Long, var written: Long = 0)
    private var current: Export? = null

    fun enqueue(uri: Uri, filename: String) {
        val gif = uri.scheme == "https" && gifs.matches(uri.encodedAuthority.orEmpty()) &&
            uri.encodedPath.orEmpty().startsWith("/media/")
        require(gif || (trusted(uri) && uri.encodedPath.orEmpty().startsWith("/api/files/")))
        val clean = filename.substringAfterLast('/').substringAfterLast('\\')
            .replace(Regex("""[\x00-\x1f\x7f:*?"<>|\u202a-\u202e\u2066-\u2069]"""), "_")
            .trim().trim('.').ifBlank { "download" }
        val directory = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        val base = clean.substringBeforeLast('.')
        val suffix = clean.removePrefix(base)
        var name = clean
        var number = 1
        while (File(directory, name).exists()) name = "$base (${number++})$suffix"
        val request = DownloadManager.Request(uri).setTitle(name)
            .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
        if (gif) request.setMimeType("image/gif")
        context.getSystemService(DownloadManager::class.java).enqueue(request)
    }

    fun handle(message: JSONObject) {
        val transfer = message.optString("transfer")
        when (message.getString("operation")) {
            "url" -> enqueue(Uri.parse(message.getString("url")), message.getString("name"))
            "start" -> {
                val size = message.getLong("size")
                require(current == null && transfer.isNotBlank() && size in 1..250L * 1024 * 1024)
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, "canvas.png")
                    put(MediaStore.MediaColumns.MIME_TYPE, "image/png")
                    put(MediaStore.MediaColumns.IS_PENDING, 1)
                }
                val uri = checkNotNull(resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values))
                try {
                    current = Export(transfer, uri, checkNotNull(resolver.openOutputStream(uri)), size)
                } catch (error: Exception) {
                    resolver.delete(uri, null, null)
                    throw error
                }
            }
            "chunk" -> {
                val export = checkNotNull(current)
                require(transfer == export.id)
                val data = message.getString("data")
                require(data.length in 1..262144)
                val bytes = Base64.decode(data, Base64.NO_WRAP)
                require(export.written + bytes.size <= export.size)
                export.output.write(bytes)
                export.written += bytes.size
                if (export.written == export.size) {
                    export.output.close()
                    val values = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
                    check(resolver.update(export.uri, values, null, null) == 1)
                    current = null
                }
            }
            "cancel" -> if (current?.id == transfer) cancel()
            else -> error("Unsupported download")
        }
    }

    fun cancel() {
        val export = current ?: return
        current = null
        runCatching { export.output.close() }
        runCatching { resolver.delete(export.uri, null, null) }
    }
}
