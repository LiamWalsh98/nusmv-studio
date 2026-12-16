# Hosted Windows runner only. Never overwrite a developer's existing install.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or !$env:RUNNER_TEMP) {
    throw 'Use a clean GitHub-hosted Windows runner.'
}
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class SetupWindow {
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string kind, string text);
    [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr parent, int id);
    [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint msg, IntPtr wp, IntPtr lp);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern IntPtr SendMessageTimeout(IntPtr window, uint msg, IntPtr wp, string lp, uint flags, uint timeout, out UIntPtr result);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
    public struct Rect { public int left, top, right, bottom; }
}
'@

$installer = (Get-Item 'release/distribution/*-x64.exe').FullName
$registration = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
function Get-StudioRegistration {
    if (Test-Path $registration) {
        Get-ItemProperty -Path $registration | Where-Object DisplayName -like 'NuSMV Studio*'
    }
}
if (Get-StudioRegistration) { throw 'Studio is already installed on the runner' }
$images = New-Item -Path (Join-Path $env:RUNNER_TEMP 'setup-screens') -ItemType Directory -Force
$theme = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'
$previous = Get-ItemPropertyValue -Path $theme -Name AppsUseLightTheme -ErrorAction SilentlyContinue
$null = New-Item $theme -Force
function Save-Stage($window, $name) {
    $rect = [SetupWindow+Rect]::new()
    if (![SetupWindow]::GetWindowRect($window, [ref] $rect)) { throw 'No setup window' }
    $bitmap = [Drawing.Bitmap]::new($rect.right - $rect.left, $rect.bottom - $rect.top)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    $dc = $graphics.GetHdc()
    try {
        if (![SetupWindow]::PrintWindow($window, $dc, 2)) { throw 'Cannot capture setup' }
    } finally { $graphics.ReleaseHdc($dc); $graphics.Dispose() }
    $bitmap.Save((Join-Path $images.FullName "$name.png"), [Drawing.Imaging.ImageFormat]::Png)
    # Sample the paper color inside the left margin, below the title bar.
    $paper = $bitmap.GetPixel([int]($bitmap.Width * 0.022), [int]($bitmap.Height * 0.18))
    if (($paper.GetBrightness() -gt 0.5) -ne ($name -eq 'light')) { throw "Wrong app color mode on $name" }
    # The legacy NSIS header and page must never cover the artwork.
    foreach ($ratio in 0.12, 0.39, 0.52, 0.68) {
        $y = [int]($bitmap.Height * $ratio)
        if ($bitmap.GetPixel([int]($bitmap.Width * 0.022), $y).ToArgb() -ne $bitmap.GetPixel([int]($bitmap.Width * 0.97), $y).ToArgb()) {
            throw "Unexpected controls covering $name at $y"
        }
    }
    $bitmap.Dispose()
}
function Wait-Stage($process, $stage) {
    for ($i = 0; $i -lt 400; $i++) {
        $process.Refresh()
        if ($process.HasExited) { throw "Setup exited before $stage, exit code $($process.ExitCode)" }
        $window = $process.MainWindowHandle
        if ($window -ne 0) {
            $art = [SetupWindow]::FindWindowEx($window, 0, 'Static', $stage)
            if ($art -ne 0 -and [SetupWindow]::IsWindowVisible($art)) {
                Start-Sleep -Milliseconds 200
                return $window
            }
        }
        Start-Sleep -Milliseconds 100
    }
    if ($window -ne 0) { Save-Stage $window 'unexpected' }
    throw "Setup did not reach $stage"
}
function Click-Button($window, $id) {
    $button = [SetupWindow]::GetDlgItem($window, $id)
    if (![SetupWindow]::IsWindowVisible($button) -or ![SetupWindow]::IsWindowEnabled($button)) {
        throw "Button $id unavailable"
    }
    if (![SetupWindow]::PostMessage($button, 0xF5, 0, 0)) { throw 'Click failed' }
}
function Wait-Exit($process, $expected = 0) {
    if (!$process.WaitForExit(90000)) { throw 'Setup timed out' }
    if ($process.ExitCode -ne $expected) { throw "Unexpected exit code $($process.ExitCode)" }
}
function Remove-TestInstallation($uninstaller) {
    # NSIS starts a temporary copy so it can remove the original executable.
    # Wait for that process tree, not just the short-lived launcher.
    $folder = Split-Path $uninstaller
    $editor = Join-Path $folder 'NuSMV Studio.exe'
    $started = Get-Date
    $result = Start-Process $uninstaller -ArgumentList '/currentuser /S' -Wait -PassThru
    Wait-Exit $result
    $elapsed = [int]((Get-Date) - $started).TotalSeconds
    Write-Host "Uninstaller and children exited after $elapsed seconds for $folder"
    $registered = Get-StudioRegistration
    if ((Test-Path $editor) -or $registered) {
        $leftovers = @(Get-ChildItem -LiteralPath $folder -ErrorAction SilentlyContinue)
        Write-Host "Files left in the install directory: $($leftovers.Name -join ', ')"
        Write-Host "Remaining uninstall registration: $($registered.QuietUninstallString)"
        if (Test-Path $editor) {
            try {
                $handle = [System.IO.File]::Open($editor, 'Open', 'Read', 'None')
                $handle.Dispose()
                Write-Host 'Executable is still present and unlocked'
            } catch { Write-Host "Cannot open the executable exclusively: $_" }
        }
        throw "Uninstall failed at $folder"
    }
}
try {
    Set-ItemProperty $theme -Name AppsUseLightTheme -Type DWord -Value 1
    $process = Start-Process $installer -PassThru
    $window = Wait-Stage $process 'Downloaded'
    Save-Stage $window 'light'
    Set-ItemProperty $theme -Name AppsUseLightTheme -Type DWord -Value 0
    # WM_SETTINGCHANGE carries a string, so send it synchronously.
    $reply = [UIntPtr]::Zero
    if ([SetupWindow]::SendMessageTimeout($window, 0x001A, 0, 'ImmersiveColorSet', 2, 5000, [ref]$reply) -eq 0) {
        throw 'Cannot signal a theme change'
    }
    $window = Wait-Stage $process 'Downloaded'
    Save-Stage $window 'switched-to-dark'
    Click-Button $window 2
    Wait-Exit $process 1
    if (Get-StudioRegistration) { throw 'Cancel installed the app' }
    Write-Host 'Cancel left the application uninstalled'

    $process = Start-Process $installer -PassThru
    $window = Wait-Stage $process 'Downloaded'
    Save-Stage $window 'downloaded'
    Click-Button $window 1
    $window = Wait-Stage $process 'Installing'
    Save-Stage $window 'installing'
    $window = Wait-Stage $process 'Installed'
    Save-Stage $window 'installed'
    Click-Button $window 1
    Wait-Exit $process
    $info = Get-StudioRegistration
    Write-Host "Registered uninstall: $($info.QuietUninstallString)"
    if ($info.QuietUninstallString -notmatch '^"([^"]+)" /currentuser /S$') { throw 'Missing per-user uninstall registration' }
    $uninstaller = $Matches[1]
    $folder = Split-Path $uninstaller
    $editor = Join-Path $folder 'NuSMV Studio.exe'
    if (!(Test-Path $editor) -or !(Test-Path $uninstaller)) { throw 'Missing application or uninstaller' }
    Write-Host 'Interactive installation completed'

    Wait-Exit (Start-Process $installer -ArgumentList '/S --updated' -PassThru)
    if (!(Test-Path $editor) -or (Get-StudioRegistration).QuietUninstallString -ne $info.QuietUninstallString) { throw 'Update lost the installation' }
    Write-Host 'Silent update completed'
    Remove-TestInstallation $uninstaller
    Write-Host 'Uninstall completed'

    # A path supplied on the command line must survive an update too.
    $alternate = Join-Path $env:RUNNER_TEMP 'Setup tests\NuSMV Studio'
    Wait-Exit (Start-Process $installer -ArgumentList "/S /D=$alternate" -PassThru)
    $alternateExe = Join-Path $alternate 'NuSMV Studio.exe'
    $alternateUninstaller = Join-Path $alternate 'Uninstall NuSMV Studio.exe'
    if (!(Test-Path $alternateExe)) { throw 'Custom destination ignored' }
    Wait-Exit (Start-Process $installer -ArgumentList "/S --updated /D=$alternate" -PassThru)
    $registered = (Get-StudioRegistration).QuietUninstallString
    Write-Host "Updated custom install: $registered"
    if (!(Test-Path $alternateExe) -or $registered -ne ('"' + $alternateUninstaller + '" /currentuser /S')) {
        throw 'Update did not register the custom destination'
    }
    # Deny deletion through the entire uninstall attempt. A failed removal
    # must leave a working installation that the user can uninstall later.
    $lock = [System.IO.File]::Open($alternateExe, 'Open', 'Read', 'ReadWrite')
    try {
        Start-Process $alternateUninstaller -ArgumentList '/currentuser /S' -Wait
        if (!(Test-Path $alternateUninstaller) -or !(Test-Path "$alternate\resources\app\main.mjs") -or
            (Get-StudioRegistration).QuietUninstallString -ne $registered) {
            throw 'Uninstall stripped files or registration while the executable was locked'
        }
    } finally { $lock.Dispose() }
    Write-Host 'Locked application stayed installed and registered'
    Remove-TestInstallation $alternateUninstaller
    Write-Host 'Custom install, update and uninstall completed'
} finally {
    if ($null -ne $previous) { Set-ItemProperty $theme -Name AppsUseLightTheme -Type DWord -Value $previous }
    else { Remove-ItemProperty $theme -Name AppsUseLightTheme -ErrorAction SilentlyContinue }
}
