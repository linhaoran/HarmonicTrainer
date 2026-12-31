# HarmonicTrainer 安卓 APK 打包指南

本项目已集成 **Capacitor 6 (`@capacitor/android`)**，并在 `capacitor.config.ts` 中启用了 `androidScheme: 'https'`（确保 Android WebView 运行在 `https://localhost` 安全上下文下，原生支持 `AudioWorklet` 与 `getUserMedia` 低延迟麦克风采集）。

提供 **两种打包方式**：

---

## 方式一：本地 Windows 一键打包（需已安装 JDK 17 + Android SDK）

在项目根目录 `C:\Users\linha\Codex\HarmonicTrainer` 打开 PowerShell，运行：

```powershell
npm install
npm run android:apk
```

脚本 `scripts/build-android.ps1` 会自动完成：
1. 编译前端生产包 (`npm run build` -> `dist/`)
2. 首次自动初始化 `android/` 原生工程 (`npx cap add android`)
3. 自动向 `android/app/src/main/AndroidManifest.xml` 注入麦克风权限：
   - `android.permission.RECORD_AUDIO`
   - `android.permission.MODIFY_AUDIO_SETTINGS`
   - `android.hardware.microphone`
4. 同步资源并执行 `gradlew.bat assembleDebug`
5. 输出可直接安装的 APK：
   `android\app\build\outputs\apk\debug\app-debug.apk`

如需在 Android Studio 中真机调试或签名发布 Release 包：
```powershell
npm run android:sync
npm run android:open
```

---

## 方式二：零本地环境 — GitHub Actions 云端自动打 APK

如果本机未安装 Android Studio / Android SDK，可直接将本仓库推送至 GitHub：
1. 推送代码到 `main` / `master` 分支（或在 GitHub 仓库的 **Actions -> Build Android APK** 页面点击 **Run workflow**）。
2. 工作流 `.github/workflows/android-apk.yml` 会自动跑完 `npm test`、构建前端、注入安卓录音权限并编译 APK（约 3 分钟）。
3. 在该次运行的 **Artifacts** 中直接下载 `HarmonicTrainer-debug-apk` 并传至手机安装。

### 固定签名（支持直接覆盖安装，无需先卸载旧版）

GitHub Actions 每次构建都是全新虚拟机，默认会随机生成新的 `~/.android/debug.keystore`，导致每次安装都提示“签名不同”。配置一次固定签名 Secret 即可永久解决：

1. 在本地 PowerShell 生成一次标准调试证书并复制其 Base64：
   ```powershell
   mkdir -Force "$env:USERPROFILE\.android" | Out-Null
   keytool -genkeypair -v -keystore "$env:USERPROFILE\.android\debug.keystore" -storepass android -alias androiddebugkey -keypass android -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US"
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("$env:USERPROFILE\.android\debug.keystore")) | Set-Clipboard
   ```
2. 打开 GitHub 仓库 **Settings -> Secrets and variables -> Actions -> New repository secret**，新增：
   - **Name**: `ANDROID_DEBUG_KEYSTORE_B64`
   - **Secret**: 直接粘贴剪贴板中的 Base64 字符串
3. 以后每次构建都会复用同一把证书（且与本机 Windows 打包签名一致），新 APK 可直接覆盖安装并保留本地设置。

---

## 真机安装与音频注意事项

- **默认横屏与屏幕方向切换**：App 启动默认以横屏（`sensorLandscape`）运行，并集成 `@capacitor/screen-orientation` 插件，可在「设置页 -> 屏幕方向」中随时切换 **横屏（推荐）/ 竖屏 / 跟随系统**。
- **首次开启麦克风**：点击「开启麦克风」时，系统会弹出录音权限请求，选择“使用应用时允许”。
- **低延迟与防串音建议**：在 Android 设备上练习跟节奏模式时，系统默认开启纯视觉节拍器；若连接蓝牙耳机存在 100~200ms 延迟，建议直接使用手机自带麦克风或有线耳机。
- **Android WebView 版本**：要求手机系统 Android System WebView ≥ Chrome 66（Android 8.0+ 基本均已满足 `AudioWorklet` 要求）。
