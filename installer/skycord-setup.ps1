# Skycord Open-Source Online Installer Launcher (WPF GUI)
# Can be run locally OR directly via:
#   irm https://raw.githubusercontent.com/loy-123/Skycord/main/installer/skycord-setup.ps1 | iex
$ErrorActionPreference = 'Stop'

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$srcUrl = 'https://raw.githubusercontent.com/loy-123/Skycord/main/installer/SkycordInstaller.cs'
$localCs = if ($PSScriptRoot) { Join-Path $PSScriptRoot 'SkycordInstaller.cs' } else { $null }

if ($localCs -and (Test-Path $localCs)) {
    $code = Get-Content -LiteralPath $localCs -Raw -Encoding UTF8
} else {
    Write-Host 'Loading Skycord Online Installer from GitHub (loy-123/Skycord)...' -ForegroundColor Cyan
    $wc = New-Object System.Net.WebClient
    $wc.Encoding = [System.Text.Encoding]::UTF8
    $wc.Headers.Add('User-Agent', 'Skycord-Installer/2.0')
    $code = $wc.DownloadString($srcUrl)
}

$fwDir = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
$wpfDir = Join-Path $fwDir 'WPF'
$refs = @(
    (Join-Path $wpfDir 'PresentationFramework.dll'),
    (Join-Path $wpfDir 'PresentationCore.dll'),
    (Join-Path $wpfDir 'WindowsBase.dll'),
    (Join-Path $fwDir 'System.Xaml.dll'),
    (Join-Path $fwDir 'System.Xml.dll'),
    (Join-Path $fwDir 'System.Core.dll'),
    (Join-Path $fwDir 'System.dll'),
    (Join-Path $fwDir 'System.Net.Http.dll'),
    (Join-Path $fwDir 'System.IO.Compression.dll'),
    (Join-Path $fwDir 'System.IO.Compression.FileSystem.dll')
)

$cp = New-Object System.CodeDom.Compiler.CompilerParameters
$cp.GenerateInMemory = $true
$cp.CompilerOptions = '/optimize+ /define:PS_HOST'
foreach ($r in $refs) { [void]$cp.ReferencedAssemblies.Add($r) }

$provider = New-Object Microsoft.CSharp.CSharpCodeProvider
$res = $provider.CompileAssemblyFromSource($cp, $code)
if ($res.Errors.HasErrors) {
    $msg = ($res.Errors | Where-Object { -not $_.IsWarning } | ForEach-Object { "Line $($_.Line): $($_.ErrorText)" }) -join "`n"
    throw "Failed to launch Skycord Installer:`n$msg"
}

$asm = $res.CompiledAssembly
$progType = $asm.GetType('SkycordInstaller.Program')
$mainMethod = $progType.GetMethod('Main')

if ([System.Threading.Thread]::CurrentThread.ApartmentState -eq [System.Threading.ApartmentState]::STA) {
    $mainMethod.Invoke($null, $null)
} else {
    $ts = [System.Threading.ThreadStart]{ $mainMethod.Invoke($null, $null) }
    $th = New-Object System.Threading.Thread($ts)
    $th.SetApartmentState([System.Threading.ApartmentState]::STA)
    $th.Start()
    $th.Join()
}
