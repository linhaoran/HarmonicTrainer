param(
  [ValidateSet('debug', 'release')]
  [string]$BuildType = 'debug'
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

Write-Host '=== HarmonicTrainer Android APK 一键打包脚本 ===' -ForegroundColor Cyan

# 1. 基础环境检查
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw '未检测到 Node.js，请先安装 Node.js 18+。'
}
if (-not (Get-Command java -ErrorAction SilentlyContinue)) {
  throw '未检测到 Java (JDK 17+)，请先安装 JDK 17 或 Android Studio。'
}

# 自动探测默认 Android SDK 路径（若环境变量未设置）
if (-not $env:ANDROID_HOME -and -not $env:ANDROID_SDK_ROOT) {
  $defaultSdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
  if (Test-Path $defaultSdk) {
    $env:ANDROID_HOME = $defaultSdk
    $env:ANDROID_SDK_ROOT = $defaultSdk
    Write-Host "已自动定位 Android SDK: $defaultSdk" -ForegroundColor Green
  } else {
    throw '未找到 Android SDK。请安装 Android Studio（或 Android Command-Line Tools）并设置 ANDROID_HOME，或使用 GitHub Actions 云端打包（见 docs/ANDROID_BUILD.md）。'
  }
}

# 2. 安装依赖并构建前端产物
if (-not (Test-Path 'node_modules')) {
  Write-Host '[1/5] 安装 npm 依赖...' -ForegroundColor Yellow
  npm install
}

Write-Host '[2/5] 构建生产版前端资源 (dist/)...' -ForegroundColor Yellow
npm run build

# 3. 初始化 Capacitor Android 工程
if (-not (Test-Path 'android')) {
  Write-Host '[3/5] 首次初始化 Capacitor Android 工程...' -ForegroundColor Yellow
  npx cap add android
} else {
  Write-Host '[3/5] 检测到已有 android/ 工程，跳过初始化。' -ForegroundColor DarkGray
}

# 4. 自动注入麦克风录音权限与默认横屏配置到 AndroidManifest.xml
$manifestPath = 'android\app\src\main\AndroidManifest.xml'
if (Test-Path $manifestPath) {
  Write-Host '[4/5] 校验并注入麦克风权限及默认横屏配置...' -ForegroundColor Yellow
  $manifest = Get-Content -Raw -Encoding UTF8 $manifestPath
  $permissionsToEnsure = @(
    '<uses-permission android:name="android.permission.RECORD_AUDIO" />',
    '<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />',
    '<uses-feature android:name="android.hardware.microphone" android:required="true" />'
  )
  $changed = $false
  foreach ($perm in $permissionsToEnsure) {
    if ($manifest -notmatch [regex]::Escape($perm)) {
      $manifest = $manifest -replace '(<application\b)', "$perm`r`n    `$1"
      $changed = $true
    }
  }
  if ($manifest -notmatch 'android:screenOrientation=') {
    $manifest = $manifest -replace '(<activity\b)', "`$1 android:screenOrientation=`"sensorLandscape`""
    $changed = $true
  }
  if ($changed) {
    Set-Content -Path $manifestPath -Value $manifest -Encoding UTF8
    Write-Host '已自动更新 AndroidManifest.xml（麦克风权限 + 默认横屏）。' -ForegroundColor Green
  }
}

# 5. 同步 Web 产物并调用 Gradle 编译 APK
Write-Host '[5/5] 同步资源并编译 Android APK...' -ForegroundColor Yellow
npx cap sync android

Push-Location 'android'
try {
  if ($BuildType -eq 'release') {
    .\gradlew.bat assembleRelease
    $apkPath = Join-Path $ProjectRoot 'android\app\build\outputs\apk\release\app-release-unsigned.apk'
  } else {
    .\gradlew.bat assembleDebug
    $apkPath = Join-Path $ProjectRoot 'android\app\build\outputs\apk\debug\app-debug.apk'
  }
} finally {
  Pop-Location
}

if (Test-Path $apkPath) {
  Write-Host ''
  Write-Host 'APK 打包成功！输出路径：' -ForegroundColor Green
  Write-Host "  $apkPath" -ForegroundColor White
} else {
  Write-Host 'Gradle 已完成，请在 android\app\build\outputs\apk\ 目录下查看生成文件。' -ForegroundColor Yellow
}
