import fs from 'node:fs';
import path from 'node:path';

const projectRoot = process.cwd();
const androidRoot = path.join(projectRoot, 'android');

if (!fs.existsSync(androidRoot)) {
  console.error('[patch-android-native] android/ directory not found. Run `npx cap add android` first.');
  process.exit(1);
}

// 1. Patch AndroidManifest.xml: microphone, internet, install-packages permissions + default landscape
const manifestPath = path.join(androidRoot, 'app', 'src', 'main', 'AndroidManifest.xml');
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');
  let changed = false;

  const requiredPermissions = [
    '<uses-permission android:name="android.permission.INTERNET" />',
    '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />',
    '<uses-permission android:name="android.permission.RECORD_AUDIO" />',
    '<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />',
    '<uses-feature android:name="android.hardware.microphone" android:required="true" />',
  ];

  for (const tag of requiredPermissions) {
    if (!manifest.includes(tag)) {
      manifest = manifest.replace(/<application\b/, `${tag}\n    <application`);
      changed = true;
    }
  }

  if (!manifest.includes('android:screenOrientation=')) {
    manifest = manifest.replace(
      /<activity\b/,
      '<activity\n            android:screenOrientation="sensorLandscape"'
    );
    changed = true;
  }

  if (changed) {
    fs.writeFileSync(manifestPath, manifest, 'utf8');
    console.log('[patch-android-native] Updated AndroidManifest.xml');
  }
}

// 1b. Ensure FileProvider exposes cache/updates/ for APK install intents
const xmlDir = path.join(androidRoot, 'app', 'src', 'main', 'res', 'xml');
fs.mkdirSync(xmlDir, { recursive: true });
const filePathsPath = path.join(xmlDir, 'file_paths.xml');
const filePathsContent = `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <external-path name="my_images" path="." />
    <cache-path name="my_cache_images" path="." />
    <cache-path name="updates" path="updates/" />
</paths>
`;
fs.writeFileSync(filePathsPath, filePathsContent, 'utf8');
console.log('[patch-android-native] Updated res/xml/file_paths.xml');

// 2. Patch res/values/styles.xml & res/values-v28/styles.xml: fullscreen + dark background + cutout edge-to-edge
const valuesDir = path.join(androidRoot, 'app', 'src', 'main', 'res', 'values');
const stylesPath = path.join(valuesDir, 'styles.xml');
if (fs.existsSync(stylesPath)) {
  let styles = fs.readFileSync(stylesPath, 'utf8');
  if (!styles.includes('android:windowFullscreen')) {
    styles = styles.replace(
      /(<style\s+name="AppTheme\.NoActionBar"[^>]*>)/,
      `$1\n        <item name="android:windowFullscreen">true</item>\n        <item name="android:windowBackground">#0B0F17</item>\n        <item name="android:statusBarColor">@android:color/transparent</item>\n        <item name="android:navigationBarColor">@android:color/transparent</item>`
    );
    fs.writeFileSync(stylesPath, styles, 'utf8');
    console.log('[patch-android-native] Updated res/values/styles.xml');
  }
}

const valuesV28Dir = path.join(androidRoot, 'app', 'src', 'main', 'res', 'values-v28');
fs.mkdirSync(valuesV28Dir, { recursive: true });
const stylesV28Path = path.join(valuesV28Dir, 'styles.xml');
const stylesV28Content = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme.NoActionBar" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="windowActionBar">false</item>
        <item name="windowNoTitle">true</item>
        <item name="android:windowFullscreen">true</item>
        <item name="android:windowLayoutInDisplayCutoutMode">shortEdges</item>
        <item name="android:windowBackground">#0B0F17</item>
        <item name="android:statusBarColor">@android:color/transparent</item>
        <item name="android:navigationBarColor">@android:color/transparent</item>
    </style>

    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">
        <item name="android:windowFullscreen">true</item>
        <item name="android:windowLayoutInDisplayCutoutMode">shortEdges</item>
        <item name="android:windowBackground">#0B0F17</item>
    </style>
</resources>
`;
fs.writeFileSync(stylesV28Path, stylesV28Content, 'utf8');
console.log('[patch-android-native] Wrote res/values-v28/styles.xml');

// 3. Patch MainActivity.java: immersive sticky fullscreen + cutout + in-app APK updater JS bridge
const mainActivityPath = path.join(
  androidRoot,
  'app',
  'src',
  'main',
  'java',
  'com',
  'harmonictrainer',
  'app',
  'MainActivity.java'
);

if (fs.existsSync(mainActivityPath)) {
  const mainActivitySource = `package com.harmonictrainer.app;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.core.content.FileProvider;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (getWindow() != null) {
            getWindow().getDecorView().setBackgroundColor(Color.parseColor("#0B0F17"));
        }
        applyImmersiveFullscreen();
        attachUpdaterBridge();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applyImmersiveFullscreen();
        }
    }

    private void attachUpdaterBridge() {
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView != null) {
            webView.addJavascriptInterface(new HarmonicUpdaterBridge(), "HarmonicUpdater");
        }
    }

    private void emitUpdateEvent(String status, int percent, String message) {
        String safeMsg = message == null ? "" : message
            .replace("\\\\", "\\\\\\\\")
            .replace("'", "\\\\'")
            .replace("\\n", " ")
            .replace("\\r", " ");
        String js = "window.dispatchEvent(new CustomEvent('app-update-progress',{detail:{status:'"
            + status + "',percent:" + percent + ",message:'" + safeMsg + "'}}));";
        runOnUiThread(() -> {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().evaluateJavascript(js, null);
            }
        });
    }

    public class HarmonicUpdaterBridge {
        @JavascriptInterface
        public void setKeepScreenOn(boolean keepOn) {
            runOnUiThread(() -> {
                Window window = getWindow();
                if (window == null) return;
                if (keepOn) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }

        @JavascriptInterface
        public String getAppVersion() {
            try {
                PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
                long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? info.getLongVersionCode()
                    : info.versionCode;
                String name = info.versionName == null ? "1.1.0" : info.versionName;
                return "{\\"versionCode\\":" + code + ",\\"versionName\\":\\"" + name + "\\"}";
            } catch (Exception e) {
                return "{\\"versionCode\\":1,\\"versionName\\":\\"1.1.0\\"}";
            }
        }

        @JavascriptInterface
        public void fetchUrl(String targetUrl, String requestId) {
            new Thread(() -> {
                HttpURLConnection conn = null;
                try {
                    String currentUrl = targetUrl == null ? "" : targetUrl.trim();
                    for (int i = 0; i < 6; i++) {
                        URL url = new URL(currentUrl);
                        conn = (HttpURLConnection) url.openConnection();
                        conn.setInstanceFollowRedirects(true);
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(20000);
                        conn.setRequestProperty("User-Agent", "HarmonicTrainer-Updater");
                        conn.setRequestProperty("Cache-Control", "no-cache");
                        int code = conn.getResponseCode();
                        if (code == HttpURLConnection.HTTP_MOVED_PERM
                            || code == HttpURLConnection.HTTP_MOVED_TEMP
                            || code == HttpURLConnection.HTTP_SEE_OTHER
                            || code == 307
                            || code == 308) {
                            String loc = conn.getHeaderField("Location");
                            conn.disconnect();
                            if (loc == null) break;
                            currentUrl = loc;
                            continue;
                        }
                        InputStream stream = (code >= 200 && code < 300)
                            ? conn.getInputStream()
                            : conn.getErrorStream();
                        java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
                        if (stream != null) {
                            byte[] buf = new byte[8192];
                            int len;
                            while ((len = stream.read(buf)) != -1) {
                                baos.write(buf, 0, len);
                            }
                            stream.close();
                        }
                        String bodyB64 = android.util.Base64.encodeToString(
                            baos.toByteArray(),
                            android.util.Base64.NO_WRAP
                        );
                        boolean ok = code >= 200 && code < 300;
                        String js = "window.dispatchEvent(new CustomEvent('app-update-fetch',{detail:{id:'"
                            + requestId + "',ok:" + ok + ",status:" + code + ",bodyB64:'" + bodyB64 + "',error:''}}));";
                        runOnUiThread(() -> {
                            if (getBridge() != null && getBridge().getWebView() != null) {
                                getBridge().getWebView().evaluateJavascript(js, null);
                            }
                        });
                        return;
                    }
                    String js = "window.dispatchEvent(new CustomEvent('app-update-fetch',{detail:{id:'"
                        + requestId + "',ok:false,status:0,bodyB64:'',error:'重定向次数过多'}}));";
                    runOnUiThread(() -> {
                        if (getBridge() != null && getBridge().getWebView() != null) {
                            getBridge().getWebView().evaluateJavascript(js, null);
                        }
                    });
                } catch (Exception e) {
                    String safeErr = e.getMessage() == null ? "网络请求失败" : e.getMessage()
                        .replace("\\\\", "\\\\\\\\")
                        .replace("'", "\\\\'")
                        .replace("\\n", " ")
                        .replace("\\r", " ");
                    String js = "window.dispatchEvent(new CustomEvent('app-update-fetch',{detail:{id:'"
                        + requestId + "',ok:false,status:0,bodyB64:'',error:'" + safeErr + "'}}));";
                    runOnUiThread(() -> {
                        if (getBridge() != null && getBridge().getWebView() != null) {
                            getBridge().getWebView().evaluateJavascript(js, null);
                        }
                    });
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }).start();
        }

        @JavascriptInterface
        public void downloadAndInstall(String apkUrl) {
            if (apkUrl == null || apkUrl.trim().isEmpty()) {
                emitUpdateEvent("error", 0, "无效的 APK 下载地址");
                return;
            }
            new Thread(() -> {
                HttpURLConnection conn = null;
                try {
                    emitUpdateEvent("downloading", 0, "正在连接更新源…");
                    String currentUrl = apkUrl.trim();
                    for (int i = 0; i < 6; i++) {
                        URL url = new URL(currentUrl);
                        conn = (HttpURLConnection) url.openConnection();
                        conn.setInstanceFollowRedirects(true);
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(30000);
                        conn.setRequestProperty("User-Agent", "HarmonicTrainer-Updater");
                        int code = conn.getResponseCode();
                        if (code == HttpURLConnection.HTTP_MOVED_PERM
                            || code == HttpURLConnection.HTTP_MOVED_TEMP
                            || code == HttpURLConnection.HTTP_SEE_OTHER
                            || code == 307
                            || code == 308) {
                            String loc = conn.getHeaderField("Location");
                            conn.disconnect();
                            if (loc == null) break;
                            currentUrl = loc;
                            continue;
                        }
                        if (code < 200 || code >= 300) {
                            emitUpdateEvent("error", 0, "下载失败（HTTP " + code + "）");
                            return;
                        }
                        break;
                    }

                    if (conn == null) {
                        emitUpdateEvent("error", 0, "无法连接下载服务器");
                        return;
                    }

                    int total = conn.getContentLength();
                    File updateDir = new File(getCacheDir(), "updates");
                    if (!updateDir.exists()) {
                        updateDir.mkdirs();
                    }
                    File apkFile = new File(updateDir, "HarmonicTrainer-update.apk");

                    try (InputStream in = conn.getInputStream();
                         FileOutputStream out = new FileOutputStream(apkFile)) {
                        byte[] buf = new byte[16384];
                        int len;
                        long downloaded = 0;
                        int lastPct = -1;
                        while ((len = in.read(buf)) != -1) {
                            out.write(buf, 0, len);
                            downloaded += len;
                            if (total > 0) {
                                int pct = (int) Math.min(100, (downloaded * 100L) / total);
                                if (pct != lastPct) {
                                    lastPct = pct;
                                    emitUpdateEvent("downloading", pct, "正在下载…");
                                }
                            }
                        }
                        out.flush();
                    }

                    runOnUiThread(() -> launchApkInstaller(apkFile));
                } catch (Exception e) {
                    emitUpdateEvent("error", 0, e.getMessage());
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }).start();
        }
    }

    private void launchApkInstaller(File apkFile) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && !getPackageManager().canRequestPackageInstalls()) {
            emitUpdateEvent("permission_required", 100, "请先开启允许安装未知应用");
            Intent permIntent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getPackageName())
            );
            permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(permIntent);
            return;
        }

        emitUpdateEvent("installing", 100, "正在打开安装器…");
        Uri apkUri = FileProvider.getUriForFile(
            this,
            getPackageName() + ".fileprovider",
            apkFile
        );
        Intent installIntent = new Intent(Intent.ACTION_VIEW);
        installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
        installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(installIntent);
    }

    private void applyImmersiveFullscreen() {
        Window window = getWindow();
        if (window == null) return;

        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode =
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                    ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                    : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }

        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(window, window.getDecorView());
        if (controller != null) {
            controller.setSystemBarsBehavior(
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            );
            controller.hide(WindowInsetsCompat.Type.systemBars());
        }
    }
}
`;
  fs.writeFileSync(mainActivityPath, mainActivitySource, 'utf8');
  console.log('[patch-android-native] Updated MainActivity.java with fullscreen & APK updater bridge');
}

// 4. Patch android/app/build.gradle: bind signingConfigs.debug + inject CI versionCode/versionName
const appBuildGradlePath = path.join(androidRoot, 'app', 'build.gradle');
const localDebugKeystore = path.join(androidRoot, 'app', 'debug.keystore');
if (fs.existsSync(appBuildGradlePath)) {
  let gradle = fs.readFileSync(appBuildGradlePath, 'utf8');
  let gradleChanged = false;

  const envVersionCode = process.env.APP_VERSION_CODE;
  const envVersionName = process.env.APP_VERSION_NAME;
  if (envVersionCode && /^\d+$/.test(envVersionCode)) {
    gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${envVersionCode}`);
    gradleChanged = true;
    console.log(`[patch-android-native] Set versionCode ${envVersionCode}`);
  }
  if (envVersionName && envVersionName.trim().length > 0) {
    gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${envVersionName.trim()}"`);
    gradleChanged = true;
    console.log(`[patch-android-native] Set versionName "${envVersionName.trim()}"`);
  }

  if (fs.existsSync(localDebugKeystore) && !gradle.includes("storeFile file('debug.keystore')")) {
    const signingBlock = `    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {`;
    gradle = gradle.replace(/^\s*buildTypes\s*\{/m, signingBlock);
    gradle = gradle.replace(
      /(buildTypes\s*\{[\s\S]*?debug\s*\{)/m,
      `$1\n            signingConfig signingConfigs.debug`
    );
    gradleChanged = true;
    console.log('[patch-android-native] Bound signingConfigs.debug to android/app/debug.keystore');
  }

  if (gradleChanged) {
    fs.writeFileSync(appBuildGradlePath, gradle, 'utf8');
  }
}
