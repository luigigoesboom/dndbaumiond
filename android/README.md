# DnD Baumiond for Android

A thin native wrapper: one full-screen WebView on the web client the server serves
(`https://dnd.baumiweb.org`). The page is the same React app a phone browser gets, so every server
deploy updates the app as well. Nothing here needs rebuilding for ordinary features.

What the wrapper adds over a browser tab (`app/src/main/java/org/baumiweb/dnd/MainActivity.kt`):

- a home-screen icon and a full-screen window with no browser bars
- the screen stays on while the app is open
- picking pictures for `<input type="file">` (portraits, Read from screenshot)
- the back button goes back a page, then closes the app
- links to other sites (the Windows download, Anthropic's console) open in the browser
- a "Can't reach the table" page with a retry button when there's no connection
- updates of the app itself (`Updater.kt`, see below)

## Getting it

Players download it from the website: the login page and the account bar link to
`https://dnd.baumiweb.org/download/DnD-Baumiond.apk`. Android asks once to allow installing apps from
the browser. Every push to `main` that changes `android/` builds and publishes a new signed APK
(`.github/workflows/release-android.yml`).

## Signing

Release APKs are signed (APK Signature Scheme v2 and v3) with one key, kept out of git:

- the keystore and its password are the repository secrets `ANDROID_KEYSTORE_B64` and
  `ANDROID_KEYSTORE_PASSWORD`; the build unpacks the keystore into a temporary file and deletes it
  after signing
- the workflow checks that the APK's certificate is the release one
  (SHA-256 `ca:b9:5b:cb:c1:44:a2:d9:80:0a:6a:12:63:28:f8:72:bf:37:86:4d:45:58:40:97:a1:a2:24:91:6d:42:59:cc`),
  so a build signed with anything else fails
- the original keystore is on Domen's PC in `%USERPROFILE%\.dndbaumiond-signing\` (with its password
  in `README-SECRET.txt`). **Back it up somewhere safe.** Without it no update can ever be signed,
  and players would have to uninstall and reinstall; with it, anyone could sign an update.

## Updates

The page inside the app updates with every server deploy. The app itself checks
`/download/android.json` once per launch. When the server has a higher `versionCode` it offers the
update, downloads the APK, checks its size and SHA-256 against `android.json`, and hands it to
Android's installer. Android asks the player to confirm, and only accepts an APK signed with the
same key as the installed app. The first time, Android also asks to allow installs from the app.

## Security notes

- HTTPS only in release builds (`usesCleartextTraffic="false"`); the system's certificate
  authorities only, no user-added ones (Android's default since 7).
- The WebView only shows the server's pages: other links open in the browser, file and
  content:// access is off, there's no JavaScript bridge into the app, and geolocation is off.
- No backups or device-to-device transfers of the app's data (the login token is in it).
- R8 shrinks and obfuscates the release build. The only exported component is the launcher screen.

## Building

1. Install [Android Studio](https://developer.android.com/studio). It brings the Android SDK and a JDK.
2. **File → Open** this `android/` folder. Let it sync; it downloads Gradle and the libraries the
   first time, and may offer to upgrade the Android Gradle plugin, which is fine to accept.
3. Pick a device (an emulator from the Device Manager, or a phone with USB debugging on) and press **Run**.

There's no `gradlew` script checked in. Android Studio doesn't need it. For command-line builds,
run `gradle wrapper` once in this folder (with Gradle installed) to generate it.

### Debug vs release

- **debug** (what Run builds): installs as *DnD Baumiond (dev)* next to the real app and opens
  `http://10.0.2.2:5173`, which is `npm run dev` on this computer as the emulator sees it. To use a
  real phone on Wi-Fi, change `SERVER_URL` in `app/build.gradle.kts` to the computer's LAN address
  (for example `http://192.168.1.20:5173`) and add that address to
  `app/src/debug/res/xml/dev_network.xml`. Vite also has to listen on the network then (`npm run dev:web -- --host`).
- **release**: opens `https://dnd.baumiweb.org`. The workflow builds and signs these; a release
  build made locally comes out unsigned (no keystore on the machine), which is fine for trying it.
  Don't sign with a different key: installed apps would refuse it as an update.

## Not done yet

- **Certificate pinning** isn't used: the site sits behind Cloudflare, whose certificates rotate,
  and a stale pin would lock everyone out until they reinstalled.
- **Exporting a character** (`Export to .json`) uses a browser download, which a WebView ignores.
  Needs a `DownloadListener` plus handling for `blob:` URLs.
- **Pasting a screenshot** (Ctrl+V) doesn't exist on a phone; choosing a picture from the gallery
  or taking one with the camera works through the file picker.
- **The phone layout itself** is the web client's: the dice dock covering Initiative/AC, small
  Heal/Damage buttons and the cut-off tab strip are fixes in `src/styles.css`, and they help phone
  browsers too.
- The page can tell it's inside the app from the user agent (`DnDBaumiondAndroid/<version>`), if
  something should behave differently there.
