package com.clicker.clicker

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.content.FileProvider
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.EOFException
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.util.zip.GZIPInputStream

class MainActivity : FlutterActivity() {
    private val channelName = "com.clicker.clicker/native"
    private var channel: MethodChannel? = null
    private var pendingLink: String? = null

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val link = intent.dataString ?: return
        // App already running: hand the pairing link straight to Flutter.
        channel?.invokeMethod("onLink", link) ?: run { pendingLink = link }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        pendingLink = intent?.dataString

        val methodChannel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, channelName)
        channel = methodChannel
        methodChannel
            .setMethodCallHandler { call, result ->
                val prefs = getSharedPreferences("clicker_prefs", Context.MODE_PRIVATE)
                when (call.method) {
                    "loadConfig" -> {
                        result.success(
                            mapOf(
                                "baseUrl" to (prefs.getString("baseUrl", "") ?: ""),
                                "bearerToken" to (prefs.getString("bearerToken", "") ?: "")
                            )
                        )
                    }
                    "saveConfig" -> {
                        val baseUrl = call.argument<String>("baseUrl") ?: ""
                        val bearerToken = call.argument<String>("bearerToken") ?: ""
                        prefs.edit()
                            .putString("baseUrl", baseUrl)
                            .putString("bearerToken", bearerToken)
                            .apply()
                        result.success(true)
                    }
                    "getAppVersion" -> {
                        val pInfo = packageManager.getPackageInfo(packageName, 0)
                        val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                            pInfo.longVersionCode
                        } else {
                            @Suppress("DEPRECATION")
                            pInfo.versionCode.toLong()
                        }
                        result.success(
                            mapOf(
                                "versionName" to (pInfo.versionName ?: "1.0.0"),
                                "versionCode" to code
                            )
                        )
                    }
                    "getPref" -> {
                        result.success(prefs.getString(call.argument<String>("key") ?: "", null))
                    }
                    "setPref" -> {
                        prefs.edit().putString(call.argument<String>("key") ?: "", call.argument<String>("value")).apply()
                        result.success(true)
                    }
                    "notify" -> {
                        showNotification(call.argument<String>("title") ?: "Clicker", call.argument<String>("body") ?: "")
                        result.success(true)
                    }
                    "startAlerts" -> {
                        AlertService.start(this)
                        result.success(true)
                    }
                    "stopAlerts" -> {
                        AlertService.stop(this)
                        result.success(true)
                    }
                    "cancelAlert" -> {
                        val id = call.argument<String>("id") ?: ""
                        (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(Alerts.notificationId(id))
                        result.success(true)
                    }
                    "notificationsAllowed" -> {
                        result.success(androidx.core.app.NotificationManagerCompat.from(this).areNotificationsEnabled())
                    }
                    "requestNotifications" -> {
                        if (Build.VERSION.SDK_INT >= 33) {
                            requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 41)
                        }
                        result.success(true)
                    }
                    "batteryUnrestricted" -> {
                        val pm = getSystemService(Context.POWER_SERVICE) as android.os.PowerManager
                        result.success(pm.isIgnoringBatteryOptimizations(packageName))
                    }
                    "requestBatteryUnrestricted" -> {
                        try {
                            startActivity(
                                Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
                                    .setData(android.net.Uri.parse("package:$packageName"))
                            )
                        } catch (_: Exception) {
                            startActivity(Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                        }
                        result.success(true)
                    }
                    "getInitialLink" -> {
                        result.success(pendingLink)
                        pendingLink = null
                    }
                    "getFilesDir" -> {
                        result.success(filesDir.absolutePath)
                    }
                    "getCacheDir" -> {
                        result.success(cacheDir.absolutePath)
                    }
                    "getInstalledApkInfo" -> {
                        Thread {
                            try {
                                val info = readInstalledApkInfo()
                                runOnUiThread { result.success(info) }
                            } catch (e: Exception) {
                                runOnUiThread {
                                    result.error("APK_INFO_ERROR", e.message ?: "Failed to index APK", null)
                                }
                            }
                        }.start()
                    }
                    "applyApkPatch" -> {
                        val patchPath = call.argument<String>("patchPath")
                        val outPath = call.argument<String>("outPath")
                        if (patchPath.isNullOrBlank() || outPath.isNullOrBlank()) {
                            result.error("INVALID_ARGS", "Missing patchPath or outPath", null)
                            return@setMethodCallHandler
                        }
                        Thread {
                            try {
                                applyApkPatch(patchPath, outPath)
                                runOnUiThread { result.success(true) }
                            } catch (e: Exception) {
                                runOnUiThread {
                                    result.error("PATCH_ERROR", e.message ?: "Failed to apply patch", null)
                                }
                            }
                        }.start()
                    }
                    "installApk" -> {
                        val filePath = call.argument<String>("path")
                        if (filePath.isNullOrBlank()) {
                            result.error("INVALID_PATH", "Missing APK path", null)
                            return@setMethodCallHandler
                        }
                        val file = File(filePath)
                        if (!file.exists()) {
                            result.error("NOT_FOUND", "APK file not found", null)
                            return@setMethodCallHandler
                        }
                        val uri = FileProvider.getUriForFile(
                            this,
                            "$packageName.fileprovider",
                            file
                        )
                        val intent = Intent(Intent.ACTION_VIEW).apply {
                            setDataAndType(uri, "application/vnd.android.package-archive")
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        }
                        startActivity(intent)
                        result.success(true)
                    }
                    else -> result.notImplemented()
                }
            }
    }

    private fun showNotification(title: String, body: String) {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channelId = "clicker_updates"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(
                NotificationChannel(channelId, "App updates", NotificationManager.IMPORTANCE_HIGH)
            )
        }
        val open = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            android.app.Notification.Builder(this, channelId)
        } else {
            @Suppress("DEPRECATION")
            android.app.Notification.Builder(this)
        }
        val notification = builder
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle(title)
            .setContentText(body)
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        manager.notify(1001, notification)
    }

    private fun readInstalledApkInfo(): Map<String, Any> {
        val abi = Build.SUPPORTED_ABIS.firstOrNull() ?: "arm64-v8a"
        val sourcePath = applicationInfo.sourceDir
        val entries = mutableListOf<Map<String, Any>>()

        RandomAccessFile(sourcePath, "r").use { raf ->
            val fileLen = raf.length()
            val tailSize = minOf(fileLen, 65557L).toInt()
            val tailStart = fileLen - tailSize
            val tail = ByteArray(tailSize)
            raf.seek(tailStart)
            raf.readFully(tail)

            var eocdLocal = -1
            for (i in (tailSize - 22) downTo 0) {
                if (tail[i] == 0x50.toByte() &&
                    tail[i + 1] == 0x4b.toByte() &&
                    tail[i + 2] == 0x05.toByte() &&
                    tail[i + 3] == 0x06.toByte()
                ) {
                    val commentLen = (tail[i + 20].toInt() and 0xff) or ((tail[i + 21].toInt() and 0xff) shl 8)
                    if (i + 22 + commentLen == tailSize) {
                        eocdLocal = i
                        break
                    }
                }
            }
            if (eocdLocal == -1) {
                throw IllegalStateException("EOCD not found in base.apk")
            }

            val eocdBuf = ByteBuffer.wrap(tail, eocdLocal, 22).order(ByteOrder.LITTLE_ENDIAN)
            val totalEntries = eocdBuf.getShort(10).toInt() and 0xffff
            val cdOffset = eocdBuf.getInt(16).toLong() and 0xffffffffL

            val cdHeader = ByteArray(46)
            val lfhHeader = ByteArray(30)
            val ddProbe = ByteArray(4)
            val ioBuf = ByteArray(65536)
            var ptr = cdOffset

            for (idx in 0 until totalEntries) {
                raf.seek(ptr)
                raf.readFully(cdHeader)
                val cd = ByteBuffer.wrap(cdHeader).order(ByteOrder.LITTLE_ENDIAN)
                if (cd.getInt(0) != 0x02014b50) {
                    throw IllegalStateException("Corrupt CD entry at $idx")
                }
                val flags = cd.getShort(8).toInt() and 0xffff
                val compressedSize = cd.getInt(20).toLong() and 0xffffffffL
                val nameLen = cd.getShort(28).toInt() and 0xffff
                val extraLen = cd.getShort(30).toInt() and 0xffff
                val commentLen = cd.getShort(32).toInt() and 0xffff
                val localHeaderOffset = cd.getInt(42).toLong() and 0xffffffffL

                raf.seek(localHeaderOffset)
                raf.readFully(lfhHeader)
                val lfh = ByteBuffer.wrap(lfhHeader).order(ByteOrder.LITTLE_ENDIAN)
                if (lfh.getInt(0) != 0x04034b50) {
                    throw IllegalStateException("Corrupt LFH at $localHeaderOffset")
                }
                val lfhNameLen = lfh.getShort(26).toInt() and 0xffff
                val lfhExtraLen = lfh.getShort(28).toInt() and 0xffff

                var dataDescLen = 0L
                if ((flags and 0x0008) != 0) {
                    val afterData = localHeaderOffset + 30L + lfhNameLen + lfhExtraLen + compressedSize
                    if (afterData + 4L <= fileLen) {
                        raf.seek(afterData)
                        raf.readFully(ddProbe)
                        val sig = ByteBuffer.wrap(ddProbe).order(ByteOrder.LITTLE_ENDIAN).getInt(0)
                        dataDescLen = if (sig == 0x08074b50) 16L else 12L
                    } else {
                        dataDescLen = 12L
                    }
                }

                val recordLen = 30L + lfhNameLen + lfhExtraLen + compressedSize + dataDescLen
                val md = MessageDigest.getInstance("SHA-256")
                raf.seek(localHeaderOffset)
                var remaining = recordLen
                while (remaining > 0) {
                    val toRead = minOf(remaining, ioBuf.size.toLong()).toInt()
                    val n = raf.read(ioBuf, 0, toRead)
                    if (n <= 0) throw EOFException("Unexpected EOF while hashing base.apk")
                    md.update(ioBuf, 0, n)
                    remaining -= n
                }

                entries.add(
                    mapOf(
                        "offset" to localHeaderOffset,
                        "length" to recordLen,
                        "sha256" to md.digest().joinToString("") { "%02x".format(it) }
                    )
                )

                ptr += 46L + nameLen + extraLen + commentLen
            }
        }

        return mapOf(
            "abi" to abi,
            "entries" to entries
        )
    }

    private fun applyApkPatch(patchPath: String, outPath: String) {
        val sourcePath = applicationInfo.sourceDir
        val outFile = File(outPath)
        val tmpFile = File("$outPath.tmp")
        if (tmpFile.exists()) tmpFile.delete()

        val md = MessageDigest.getInstance("SHA-256")
        val ioBuf = ByteArray(65536)

        GZIPInputStream(BufferedInputStream(FileInputStream(patchPath))).use { gzipIn ->
            val dataIn = DataInputStream(gzipIn)
            val magic = ByteArray(4)
            dataIn.readFully(magic)
            if (String(magic, Charsets.US_ASCII) != "CPAT") {
                throw IllegalStateException("Invalid patch magic")
            }
            val version = dataIn.readUnsignedByte()
            if (version != 1) {
                throw IllegalStateException("Unsupported patch version: $version")
            }
            val targetSha256 = ByteArray(32)
            dataIn.readFully(targetSha256)
            val targetSize = dataIn.readLong()

            RandomAccessFile(sourcePath, "r").use { raf ->
                BufferedOutputStream(FileOutputStream(tmpFile)).use { out ->
                    while (true) {
                        val op = dataIn.read()
                        if (op == -1 || op == 0) break
                        when (op) {
                            1 -> { // COPY
                                val baseOffset = dataIn.readLong()
                                val length = dataIn.readInt().toLong() and 0xffffffffL
                                raf.seek(baseOffset)
                                var remaining = length
                                while (remaining > 0) {
                                    val toRead = minOf(remaining, ioBuf.size.toLong()).toInt()
                                    val n = raf.read(ioBuf, 0, toRead)
                                    if (n <= 0) throw EOFException("Unexpected EOF in base.apk")
                                    out.write(ioBuf, 0, n)
                                    md.update(ioBuf, 0, n)
                                    remaining -= n
                                }
                            }
                            2 -> { // DATA
                                val length = dataIn.readInt().toLong() and 0xffffffffL
                                var remaining = length
                                while (remaining > 0) {
                                    val toRead = minOf(remaining, ioBuf.size.toLong()).toInt()
                                    val n = readExactOrChunk(dataIn, ioBuf, toRead)
                                    out.write(ioBuf, 0, n)
                                    md.update(ioBuf, 0, n)
                                    remaining -= n
                                }
                            }
                            else -> throw IllegalStateException("Unknown patch opcode: $op")
                        }
                    }
                    out.flush()
                }
            }

            if (tmpFile.length() != targetSize) {
                tmpFile.delete()
                throw IllegalStateException("Patched APK size mismatch: ${tmpFile.length()} != $targetSize")
            }
            val actualSha = md.digest()
            if (!actualSha.contentEquals(targetSha256)) {
                tmpFile.delete()
                throw IllegalStateException("Patched APK SHA-256 verification failed")
            }
        }

        if (outFile.exists()) outFile.delete()
        if (!tmpFile.renameTo(outFile)) {
            throw IllegalStateException("Failed to move patched APK into place")
        }
    }

    private fun readExactOrChunk(input: InputStream, buf: ByteArray, maxLen: Int): Int {
        val n = input.read(buf, 0, maxLen)
        if (n <= 0) throw EOFException("Unexpected EOF in patch stream")
        return n
    }
}
