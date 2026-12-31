import fs from 'node:fs';
import path from 'node:path';

const projectRoot = process.cwd();
const androidRoot = path.join(projectRoot, 'android');

if (!fs.existsSync(androidRoot)) {
  console.error('[patch-android-native] android/ directory not found. Run `npx cap add android` first.');
  process.exit(1);
}

// 1. Patch AndroidManifest.xml: microphone permissions + default landscape
const manifestPath = path.join(androidRoot, 'app', 'src', 'main', 'AndroidManifest.xml');
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');
  let changed = false;

  const requiredPermissions = [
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

// 3. Patch MainActivity.java: immersive sticky fullscreen (hide status & nav bars + extend into camera cutout)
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

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.Window;
import android.view.WindowManager;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (getWindow() != null) {
            getWindow().getDecorView().setBackgroundColor(Color.parseColor("#0B0F17"));
        }
        applyImmersiveFullscreen();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applyImmersiveFullscreen();
        }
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
  console.log('[patch-android-native] Updated MainActivity.java for immersive fullscreen & cutout fill');
}

// 4. Patch android/app/build.gradle: explicitly bind signingConfigs.debug to android/app/debug.keystore when present
//    (prevents AGP from ignoring ~/.android/debug.keystore when ANDROID_USER_HOME / ANDROID_SDK_HOME differs in CI)
const appBuildGradlePath = path.join(androidRoot, 'app', 'build.gradle');
const localDebugKeystore = path.join(androidRoot, 'app', 'debug.keystore');
if (fs.existsSync(appBuildGradlePath) && fs.existsSync(localDebugKeystore)) {
  let gradle = fs.readFileSync(appBuildGradlePath, 'utf8');
  if (!gradle.includes("storeFile file('debug.keystore')")) {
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
    fs.writeFileSync(appBuildGradlePath, gradle, 'utf8');
    console.log('[patch-android-native] Bound signingConfigs.debug to android/app/debug.keystore');
  }
}
