package org.baumiweb.dnd

import android.app.AlertDialog
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.provider.Settings
import android.widget.Toast
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlin.concurrent.thread

/**
 * Keeps the app itself current. The page inside updates with every server deploy; this is only for
 * the wrapper. The build workflow (.github/workflows/release-android.yml) publishes
 * /download/android.json next to the APK: `{versionCode, versionName, sha256, size}`.
 *
 * When the server has a higher versionCode, the app offers the update, downloads the APK over
 * HTTPS, checks its size and SHA-256 against android.json, and hands it to Android's installer.
 * Android then asks the player to confirm, and refuses any APK not signed with the same key as
 * the installed app, so a swapped file can't get in even if the server were compromised.
 */
class Updater(private val activity: MainActivity) {
    private val server = BuildConfig.SERVER_URL
    /** Set when the player said yes but first had to allow installs from this app in Settings. */
    private var waitingForPermission: Release? = null
    private var checked = false

    private data class Release(val versionCode: Int, val versionName: String, val sha256: String, val size: Long)

    /** Once per launch. Debug builds point at the dev server, which publishes no APK. */
    fun check() {
        if (BuildConfig.DEBUG || checked) return
        checked = true
        thread(name = "update-check") {
            val release = runCatching { fetchRelease() }.getOrNull() ?: return@thread
            if (release.versionCode > BuildConfig.VERSION_CODE) activity.runOnUiThread { offer(release) }
        }
    }

    /** Back from Settings: carry on if installs are allowed now. */
    fun onResume() {
        val release = waitingForPermission ?: return
        waitingForPermission = null
        if (activity.packageManager.canRequestPackageInstalls()) download(release)
    }

    private fun fetchRelease(): Release {
        val json = JSONObject(get("$server/download/android.json").use { it.readBytes() }.decodeToString())
        return Release(json.getInt("versionCode"), json.optString("versionName"), json.getString("sha256").lowercase(), json.getLong("size"))
    }

    private fun get(url: String) = (URL(url).openConnection() as HttpURLConnection).run {
        connectTimeout = 15_000
        readTimeout = 60_000
        setRequestProperty("Cache-Control", "no-cache")
        if (responseCode != 200) throw IllegalStateException("HTTP $responseCode")
        inputStream
    }

    private fun offer(release: Release) {
        if (activity.isFinishing) return
        AlertDialog.Builder(activity)
            .setTitle("Update available")
            .setMessage("Version ${release.versionName} of the app is ready (you have ${BuildConfig.VERSION_NAME}). Update now?")
            .setPositiveButton("Update") { _, _ -> start(release) }
            .setNegativeButton("Later", null)
            .show()
    }

    private fun start(release: Release) {
        if (activity.packageManager.canRequestPackageInstalls()) return download(release)
        // Android asks once per app before it may offer installs.
        waitingForPermission = release
        AlertDialog.Builder(activity)
            .setTitle("Allow updates")
            .setMessage("Android needs your OK for this app to install its own updates. Turn on \"Allow from this source\" on the next screen, then come back.")
            .setPositiveButton("Open settings") { _, _ ->
                activity.startActivity(
                    Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")),
                )
            }
            .setNegativeButton("Not now") { _, _ -> waitingForPermission = null }
            .show()
    }

    private fun download(release: Release) {
        val progress = AlertDialog.Builder(activity).setTitle("Updating").setMessage("Downloading…").setCancelable(false).show()
        thread(name = "update-download") {
            val result = runCatching {
                val file = File(activity.cacheDir, "update.apk")
                val digest = MessageDigest.getInstance("SHA-256")
                var done = 0L
                var shown = -1
                get("$server/download/DnD-Baumiond.apk").use { input ->
                    file.outputStream().use { out ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                            digest.update(buf, 0, n)
                            done += n
                            if (done > release.size) throw IllegalStateException("The download is larger than expected.")
                            val pct = (done * 100 / release.size).toInt()
                            if (pct != shown) {
                                shown = pct
                                activity.runOnUiThread { progress.setMessage("Downloading… $pct%") }
                            }
                        }
                    }
                }
                val sha = digest.digest().joinToString("") { "%02x".format(it) }
                if (done != release.size || sha != release.sha256) {
                    file.delete()
                    throw IllegalStateException("The download didn't match what the server announced. Try again later.")
                }
                file
            }
            activity.runOnUiThread {
                progress.dismiss()
                result.fold(::install) { e -> Toast.makeText(activity, "Update failed: ${e.message}", Toast.LENGTH_LONG).show() }
            }
        }
    }

    /** Streams the checked APK into an installer session; UpdateReceiver hears how it went. */
    private fun install(apk: File) {
        runCatching {
            val installer = activity.packageManager.packageInstaller
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                setAppPackageName(activity.packageName)
            }
            val id = installer.createSession(params)
            installer.openSession(id).use { session ->
                session.openWrite("app.apk", 0, apk.length()).use { out ->
                    apk.inputStream().use { it.copyTo(out) }
                    session.fsync(out)
                }
                val intent = Intent(activity, UpdateReceiver::class.java)
                // Mutable: the installer adds the status (and the confirm screen) to it.
                val pending = PendingIntent.getBroadcast(activity, id, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
                session.commit(pending.intentSender)
            }
        }.onFailure { e -> Toast.makeText(activity, "Update failed: ${e.message}", Toast.LENGTH_LONG).show() }
    }
}
