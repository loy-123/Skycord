# Build standalone native WPF Skycord Online Installer (skycord-installer.exe)
$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$Src  = Join-Path $PSScriptRoot 'SkycordInstaller.cs'
$Out  = Join-Path $Root 'skycord-installer.exe'
$Ico  = Join-Path $Root 'assets\skycord.ico'
$Png  = Join-Path $Root 'assets\skycord.png'

$FrameworkDir = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
$Csc = Join-Path $FrameworkDir 'csc.exe'
$WpfDir = Join-Path $FrameworkDir 'WPF'

if (-not (Test-Path $Csc)) { throw "csc.exe not found at $Csc" }
if (-not (Test-Path $Src)) { throw "Source file not found: $Src" }

$Refs = @(
    (Join-Path $WpfDir 'PresentationFramework.dll'),
    (Join-Path $WpfDir 'PresentationCore.dll'),
    (Join-Path $WpfDir 'WindowsBase.dll'),
    (Join-Path $FrameworkDir 'System.Xaml.dll'),
    (Join-Path $FrameworkDir 'System.Xml.dll'),
    (Join-Path $FrameworkDir 'System.Core.dll'),
    (Join-Path $FrameworkDir 'System.dll'),
    (Join-Path $FrameworkDir 'System.Net.Http.dll'),
    (Join-Path $FrameworkDir 'System.IO.Compression.dll'),
    (Join-Path $FrameworkDir 'System.IO.Compression.FileSystem.dll')
)

$ArgsList = @(
    '/nologo',
    '/optimize+',
    '/target:winexe',
    '/platform:anycpu',
    "/out:$Out"
)

if (Test-Path $Ico) {
    $ArgsList += "/win32icon:$Ico"
}
if (Test-Path $Png) {
    $ArgsList += "/resource:$Png,skycord.png"
}

foreach ($r in $Refs) {
    if (-not (Test-Path $r)) { throw "Missing .NET reference assembly: $r" }
    $ArgsList += "/r:$r"
}

$ArgsList += $Src

Write-Host "Compiling $Out ..."
& $Csc @ArgsList
if ($LASTEXITCODE -ne 0) {
    throw "csc.exe failed with exit code $LASTEXITCODE"
}

$fi = Get-Item $Out
Write-Host ("Build succeeded: {0} ({1:N0} bytes)" -f $fi.FullName, $fi.Length)
