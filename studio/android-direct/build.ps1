param([string]$Sdk=$env:ANDROID_HOME, [string]$Jdk=$env:JAVA_HOME, [string]$ReleaseKey)
$ErrorActionPreference = 'Stop'
if (-not $Sdk) { $Sdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
if (-not $Jdk) { throw 'Set JAVA_HOME to JDK 17 or newer.' }
$env:JAVA_HOME=$Jdk
$tools=Join-Path $Sdk 'build-tools\36.0.0'
$android=Join-Path $Sdk 'platforms\android-36\android.jar'
function Invoke-DirectBuildStep([string]$program, [string[]]$params) {
    & $program @params
    if ($LASTEXITCODE -ne 0) { throw "$program failed ($LASTEXITCODE)" }
}
$old=[System.Diagnostics.Process]::GetCurrentProcess().PriorityClass
Push-Location $PSScriptRoot
try {
    [System.Diagnostics.Process]::GetCurrentProcess().PriorityClass='BelowNormal'
    Invoke-DirectBuildStep node @('build-ui.mjs')
    $work=(Resolve-Path '..\release\direct').Path
    $manifest=[xml](Get-Content -LiteralPath AndroidManifest.xml -Encoding utf8 -Raw)
    $version=$manifest.manifest.GetAttribute('versionName','http://schemas.android.com/apk/res/android')
    $code=[int]$manifest.manifest.GetAttribute('versionCode','http://schemas.android.com/apk/res/android')
    if ($code -lt 1 -or $version -notmatch '^\d+\.\d+\.\d+$') {throw 'Invalid Android version.'}
    $dest=Join-Path $work "..\Studio-Remote-$version-debug.apk"
    $temp=Join-Path $work ([guid]::NewGuid().ToString())
    New-Item -ItemType Directory -Path "$temp\classes" -Force | Out-Null
    $sources=Get-ChildItem -Path src -Filter '*.java' -Recurse -File
    Invoke-DirectBuildStep "$Jdk\bin\javac.exe" (@('-encoding','UTF-8','--release','11','-cp',$android,'-d',"$temp\classes") + $sources.FullName)
    Invoke-DirectBuildStep "$Jdk\bin\jar.exe" @('cf',"$temp\app.jar",'-C',"$temp\classes",'.')
    Invoke-DirectBuildStep "$tools\d8.bat" @('--lib',$android,'--min-api','28','--output',$temp,"$temp\app.jar")
    New-Item -ItemType Directory -Path "$temp\res\drawable-nodpi" -Force | Out-Null
    Copy-Item -Path 'res\*' -Destination "$temp\res" -Recurse -Force
    Copy-Item -LiteralPath '..\packages\app\assets\icon.png' -Destination "$temp\res\drawable-nodpi\studio.png"
    Invoke-DirectBuildStep "$tools\aapt2.exe" @('compile','--dir',"$temp\res",'-o',"$temp\res.zip")
    Invoke-DirectBuildStep "$tools\aapt2.exe" @('link',"$temp\res.zip",'-I',$android,'--manifest','AndroidManifest.xml','-A',"$work\assets",'-o',"$temp\raw.apk")
    Push-Location $temp
    try { Invoke-DirectBuildStep "$tools\aapt.exe" @('add','raw.apk','classes.dex') } finally { Pop-Location }
    Invoke-DirectBuildStep "$tools\zipalign.exe" @('-f','4',"$temp\raw.apk","$temp\aligned.apk")
    $debug=Join-Path $work 'local-debug.keystore'
    if ($PSBoundParameters.ContainsKey('ReleaseKey')) {
        if (-not $ReleaseKey -or -not (Test-Path -LiteralPath $ReleaseKey -PathType Leaf)) { throw 'Missing original Android signing key.' }
        $debug=$ReleaseKey
    } elseif (-not (Test-Path -LiteralPath $debug)) {
        Invoke-DirectBuildStep "$Jdk\bin\keytool.exe" @('-genkeypair','-keystore',$debug,'-storepass','android','-keypass','android','-alias','androiddebugkey','-keyalg','RSA','-validity','3650','-dname','CN=Android Debug,O=Android,C=US')
    }
    Invoke-DirectBuildStep "$tools\apksigner.bat" @('sign','--ks',$debug,'--ks-pass','pass:android','--out',$dest,"$temp\aligned.apk")
    Invoke-DirectBuildStep "$tools\apksigner.bat" @('verify','--verbose',$dest)
    $companion=Join-Path $work 'companion'
    New-Item -ItemType Directory -Path $companion -Force | Out-Null
    Copy-Item -LiteralPath $dest -Destination "$companion\Studio.apk" -Force
    # Windows PowerShell launched from pwsh can inherit a module path without Get-FileHash.
    $sha=[System.Security.Cryptography.SHA256]::Create()
    try { $hash=[BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($dest))).Replace('-','').ToLowerInvariant() }
    finally { $sha.Dispose() }
    @{versionName=$version;versionCode=$code;sha256=$hash} | ConvertTo-Json | Set-Content -LiteralPath "$companion\android.json" -Encoding ascii
    $hash
} finally {
    [System.Diagnostics.Process]::GetCurrentProcess().PriorityClass=$old
    Pop-Location
}
