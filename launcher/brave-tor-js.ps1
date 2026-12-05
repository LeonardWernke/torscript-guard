<#
.SYNOPSIS
    Manages JavaScript settings for an isolated Brave Tor profile on Windows.

.DESCRIPTION
    Creates and manages a dedicated Brave user data directory separate from your
    default Brave profile so normal and standard Private windows keep JavaScript
    enabled while Brave Tor sessions launched via this script enforce your chosen
    JavaScript state (disabled by default on first run).

.PARAMETER Mode
    Action to perform:
      - launch : Ensure JS defaults to blocked on first run, then launch Brave Tor.
      - toggle : Toggle JS between blocked (2) and allowed (1) in the Tor profile.
      - off    : Disable JS (2) in the isolated Tor profile.
      - on     : Enable JS (1) in the isolated Tor profile.
      - status : Show the current JS setting and paths.

.PARAMETER ProfileDir
    Custom user data directory for the isolated Brave Tor profile.
    Defaults to "%LOCALAPPDATA%\BraveSoftware\Brave-Tor-Profile".

.PARAMETER ForceOff
    When used with -Mode launch, forces JavaScript to blocked (2) before launch
    even if it was previously toggled on.
#>
[CmdletBinding()]
param(
    [ValidateSet("launch", "toggle", "off", "on", "status")]
    [string]$Mode = "launch",

    [string]$ProfileDir = (Join-Path $env:LOCALAPPDATA "BraveSoftware\Brave-Tor-Profile"),

    [switch]$ForceOff
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Find-BraveExecutable {
    $candidates = @(
        (Join-Path $env:ProgramFiles "BraveSoftware\Brave-Browser\Application\brave.exe"),
        (Join-Path ${env:ProgramFiles(x86)} "BraveSoftware\Brave-Browser\Application\brave.exe"),
        (Join-Path $env:LOCALAPPDATA "BraveSoftware\Brave-Browser\Application\brave.exe")
    )

    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate)) {
            return $candidate
        }
    }

    $cmd = Get-Command "brave.exe" -ErrorAction SilentlyContinue
    if ($cmd) {
        return $cmd.Source
    }

    throw "Could not find brave.exe in standard installation locations."
}

function Get-PreferencesPath {
    param([string]$UserDataDir)
    return Join-Path (Join-Path $UserDataDir "Default") "Preferences"
}

function Read-PreferencesJson {
    param([string]$PrefsPath)

    if (-not (Test-Path -LiteralPath $PrefsPath)) {
        return [PSCustomObject]@{}
    }

    $raw = Get-Content -LiteralPath $PrefsPath -Raw -Encoding UTF8
    if ([string]::IsNullOrWhiteSpace($raw)) {
        return [PSCustomObject]@{}
    }

    return ($raw | ConvertFrom-Json)
}

function Test-ObjectProperty {
    param(
        [PSCustomObject]$Target,
        [string]$Name
    )

    if ($null -eq $Target) { return $false }
    return ($null -ne $Target.PSObject.Properties[$Name])
}

function Ensure-ObjectProperty {
    param(
        [PSCustomObject]$Target,
        [string]$Name
    )

    if (-not (Test-ObjectProperty -Target $Target -Name $Name) -or $null -eq $Target.$Name) {
        $Target | Add-Member -NotePropertyName $Name -NotePropertyValue ([PSCustomObject]@{}) -Force
    }
    return $Target.$Name
}

function Get-JsSettingValue {
    param([string]$PrefsPath)

    $prefs = Read-PreferencesJson -PrefsPath $PrefsPath
    if ((Test-ObjectProperty -Target $prefs -Name "profile") -and $null -ne $prefs.profile) {
        $prof = $prefs.profile
        if ((Test-ObjectProperty -Target $prof -Name "default_content_setting_values") -and $null -ne $prof.default_content_setting_values) {
            $vals = $prof.default_content_setting_values
            if (Test-ObjectProperty -Target $vals -Name "javascript") {
                return [int]$vals.javascript
            }
        }
    }
    return $null
}

function Assert-ProfileNotRunning {
    param([string]$UserDataDir)

    $procs = Get-CimInstance Win32_Process -Filter "Name = 'brave.exe'" -ErrorAction SilentlyContinue
    if ($procs) {
        $escapedDir = [regex]::Escape($UserDataDir)
        $running = $procs | Where-Object { $_.CommandLine -and ($_.CommandLine -match $escapedDir) }
        if ($running) {
            throw "An isolated Brave instance using '$UserDataDir' is currently running. Close it before changing Preferences, or Brave will overwrite the change on exit."
        }
    }
}

function Set-JsSettingValue {
    param(
        [string]$PrefsPath,
        [int]$Value,
        [string]$UserDataDir
    )

    Assert-ProfileNotRunning -UserDataDir $UserDataDir

    $defaultDir = Split-Path -Parent $PrefsPath
    if (-not (Test-Path -LiteralPath $defaultDir)) {
        New-Item -ItemType Directory -Path $defaultDir -Force | Out-Null
    }

    $prefs = Read-PreferencesJson -PrefsPath $PrefsPath
    $prof = Ensure-ObjectProperty -Target $prefs -Name "profile"
    $vals = Ensure-ObjectProperty -Target $prof -Name "default_content_setting_values"
    $vals | Add-Member -NotePropertyName "javascript" -NotePropertyValue $Value -Force

    $json = $prefs | ConvertTo-Json -Depth 100
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($PrefsPath, $json, $utf8NoBom)
}

function Format-JsLabel {
    param([Nullable[int]]$Value)
    if ($Value -eq 2) { return "BLOCKED (2)" }
    if ($Value -eq 1) { return "ALLOWED (1)" }
    return "UNSET (defaults to ALLOWED)"
}

$prefsPath = Get-PreferencesPath -UserDataDir $ProfileDir

switch ($Mode) {
    "status" {
        $current = Get-JsSettingValue -PrefsPath $prefsPath
        Write-Output "ProfileDir : $ProfileDir"
        Write-Output "Preferences: $prefsPath"
        Write-Output "JavaScript : $(Format-JsLabel -Value $current)"
    }
    "off" {
        Set-JsSettingValue -PrefsPath $prefsPath -Value 2 -UserDataDir $ProfileDir
        Write-Output "Isolated Tor profile JavaScript set to BLOCKED (2)."
    }
    "on" {
        Set-JsSettingValue -PrefsPath $prefsPath -Value 1 -UserDataDir $ProfileDir
        Write-Output "Isolated Tor profile JavaScript set to ALLOWED (1)."
    }
    "toggle" {
        $current = Get-JsSettingValue -PrefsPath $prefsPath
        $next = if ($current -eq 2) { 1 } else { 2 }
        Set-JsSettingValue -PrefsPath $prefsPath -Value $next -UserDataDir $ProfileDir
        Write-Output "Isolated Tor profile JavaScript toggled to $(Format-JsLabel -Value $next)."
    }
    "launch" {
        $current = Get-JsSettingValue -PrefsPath $prefsPath
        if ($ForceOff -or $null -eq $current) {
            Set-JsSettingValue -PrefsPath $prefsPath -Value 2 -UserDataDir $ProfileDir
            $current = 2
        }
        $braveExe = Find-BraveExecutable
        Write-Output "Launching Brave Tor with JavaScript $(Format-JsLabel -Value $current)..."
        Start-Process -FilePath $braveExe -ArgumentList @(
            "--user-data-dir=`"$ProfileDir`"",
            "--tor"
        )
    }
}
