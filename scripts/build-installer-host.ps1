param(
    [string]$PayloadDir = 'E:\豆包下载\_payload',
    [string]$OutputPath = 'E:\豆包下载\SKYEditor-Setup-Single\SKYEditor Installer - Distant 1.0.0 Beta.exe',
    [switch]$SkipPayload
)

$ErrorActionPreference = 'Stop'
$repo = 'E:\秦始皇计划\SKYEditor'
$hostDir = Join-Path $repo 'desktop\installer-host'
$installerUi = Join-Path $repo 'desktop\installer-ui'
$payloadMeta = Join-Path $installerUi 'payload'
$sdk = Join-Path $hostDir 'sdk'
$stage = 'E:\豆包下载\_host-build'
$outExe = $OutputPath
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'

if (!(Test-Path $csc)) { throw "找不到 C# 编译器：$csc" }
if (!(Test-Path (Join-Path $payloadMeta 'manifest.json'))) { throw "缺少安装器清单 manifest.json" }
if (!(Test-Path (Join-Path $sdk 'Microsoft.Web.WebView2.Core.dll'))) { throw "缺少 WebView2 SDK" }
if (!$SkipPayload -and !(Test-Path $PayloadDir)) { throw "缺少安装负载目录：$PayloadDir" }

if (Test-Path $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null
New-Item -ItemType Directory -Path (Split-Path -Parent $outExe) -Force | Out-Null

$manifestPath = Join-Path $payloadMeta 'manifest.json'
$shimPath = Join-Path $hostDir 'installer-api.js'
$sourcePath = Join-Path $hostDir 'InstallerHost.cs'
$nativeUiSource = Join-Path $hostDir 'InstallerNativeUi.cs'
$uninstallerSource = Join-Path $hostDir 'Uninstaller.cs'
$iconPath = Join-Path $installerUi 'icon.ico'
$logoPng = Join-Path $installerUi 'assets\se-logo.png'
$termsHtml = Join-Path $installerUi 'assets\skyeditor-terms.html'
$dpiManifest = Join-Path $hostDir 'app.manifest'

# --- 1. 安装器界面压缩包 ---
$uiZip = Join-Path $stage 'ui.zip'
Compress-Archive -Path @(
    (Join-Path $installerUi 'index.html'),
    (Join-Path $installerUi 'app.js'),
    (Join-Path $installerUi 'styles.css'),
    (Join-Path $installerUi 'assets')
) -DestinationPath $uiZip -Force

# --- 2. 卸载器（小体积独立程序，安装时释放到目标目录） ---
$uninstallerExe = Join-Path $stage 'uninstaller.exe'
$uninstallerArgs = @(
    '/target:winexe',
    '/platform:x64',
    '/optimize+',
    "/out:$uninstallerExe",
    "/win32icon:$iconPath",
    "/win32manifest:$dpiManifest",
    '/reference:System.Windows.Forms.dll',
    '/reference:System.Drawing.dll',
    $uninstallerSource
)
$uninstallerOutput = & $csc $uninstallerArgs 2>&1
if ($LASTEXITCODE -ne 0) {
    throw ("卸载器编译失败，退出码 $LASTEXITCODE`n" + ($uninstallerOutput | Out-String).Trim())
}

# --- 3. 应用负载 app.zip（全部程序文件都嵌进 exe，不再调用任何外部安装器） ---
$appZip = Join-Path $stage 'app.zip'
if ($SkipPayload) {
    Compress-Archive -Path (Join-Path $installerUi 'icon.ico') -DestinationPath $appZip -Force
} else {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    Add-Type -AssemblyName System.IO.Compression
    $payloadFull = (Resolve-Path -LiteralPath $PayloadDir).Path
    $files = Get-ChildItem -LiteralPath $payloadFull -Recurse -File -Force |
        Where-Object { $_.Name -ne 'Uninstall SKYEditor.exe' }
    $uncompressed = ($files | Measure-Object Length -Sum).Sum
    Write-Output ("PAYLOAD: " + $files.Count + " files, " + [math]::Round($uncompressed / 1MB, 1) + " MB")

    $zipStream = [System.IO.File]::Open($appZip, [System.IO.FileMode]::Create)
    try {
        $archive = New-Object System.IO.Compression.ZipArchive($zipStream, [System.IO.Compression.ZipArchiveMode]::Create)
        try {
            foreach ($file in $files) {
                $relative = $file.FullName.Substring($payloadFull.Length + 1).Replace('\', '/')
                $entry = $archive.CreateEntry($relative, [System.IO.Compression.CompressionLevel]::Optimal)
                $entry.LastWriteTime = $file.LastWriteTime
                $entryStream = $entry.Open()
                $source = [System.IO.File]::Open($file.FullName, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read)
                try { $source.CopyTo($entryStream, 262144) } finally { $source.Dispose(); $entryStream.Dispose() }
            }
        } finally {
            $archive.Dispose()
        }
    } finally {
        $zipStream.Dispose()
    }
    Write-Output ("APP ZIP: " + [math]::Round((Get-Item -LiteralPath $appZip).Length / 1MB, 1) + " MB")
}

# --- 4. 安装器宿主（全部资源内嵌，单文件） ---
$cscArgs = @(
    '/target:winexe',
    '/platform:x64',
    '/optimize+',
    "/out:$outExe",
    "/win32icon:$iconPath",
    "/win32manifest:$dpiManifest",
    '/reference:System.Windows.Forms.dll',
    '/reference:System.Drawing.dll',
    '/reference:C:\Windows\Microsoft.NET\Framework64\v4.0.30319\System.Web.Extensions.dll',
    '/reference:C:\Windows\Microsoft.NET\Framework64\v4.0.30319\System.IO.Compression.dll',
    '/reference:C:\Windows\Microsoft.NET\Framework64\v4.0.30319\System.IO.Compression.FileSystem.dll',
    "/reference:$sdk\Microsoft.Web.WebView2.Core.dll",
    "/reference:$sdk\Microsoft.Web.WebView2.WinForms.dll",
    "/resource:$uiZip,ui.zip",
    "/resource:$manifestPath,manifest.json",
    "/resource:$shimPath,installer-api.js",
    "/resource:$uninstallerExe,uninstaller.exe",
    "/resource:$appZip,app.zip",
    "/resource:$sdk\Microsoft.Web.WebView2.Core.dll,Microsoft.Web.WebView2.Core.dll",
    "/resource:$sdk\Microsoft.Web.WebView2.WinForms.dll,Microsoft.Web.WebView2.WinForms.dll",
    "/resource:$sdk\WebView2Loader.dll,WebView2Loader.dll",
    "/resource:$logoPng,se-logo.png",
    "/resource:$termsHtml,skyeditor-terms.html",
    $sourcePath,
    $nativeUiSource
)

$cscOutput = & $csc $cscArgs 2>&1
if ($LASTEXITCODE -ne 0) {
    $errorLog = Join-Path $stage 'csc-error.log'
    $cscOutput | Out-String | Set-Content -LiteralPath $errorLog -Encoding UTF8
    $details = ($cscOutput | Out-String).Trim()
    throw "安装器宿主编译失败，退出码 $LASTEXITCODE`n$details`n详细日志：$errorLog"
}

$info = Get-Item -LiteralPath $outExe
"BUILT: $($info.FullName)"
"BYTES: $($info.Length)"
"MEGABYTES: $([math]::Round($info.Length / 1MB, 1))"
"TIME: $($info.LastWriteTime)"
Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
