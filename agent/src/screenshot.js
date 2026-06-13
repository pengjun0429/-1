const { execSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { getPlatform } = require('./platform');

const TMP_DIR = path.join(os.tmpdir(), 'delta-agent');

function ensureTmp() {
  if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });
}

async function captureGameWindow() {
  const platform = getPlatform();

  if (platform.name === 'win32') {
    return await captureWindowsWindow();
  }
  return null;
}

async function captureWindowsWindow() {
  try {
    ensureTmp();
    const outPath = path.join(TMP_DIR, `game_${Date.now()}.png`);
    const psScript = `
      Add-Type -AssemblyName System.Drawing
      Add-Type -AssemblyName System.Windows.Forms
      $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
      $bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      $g.CopyFromScreen($bounds.X, $bounds.Y, 0, 0, $bounds.Size)
      $ms = New-Object System.IO.MemoryStream
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $g.Dispose(); $bmp.Dispose()
      [Convert]::ToBase64String($ms.ToArray())
    `;
    const result = execSync(
      `powershell -NoProfile -Command "${psScript.replace(/"/g, '\\"')}"`,
      { timeout: 15000, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
    ).trim();

    if (result && result.length > 100) {
      return `data:image/png;base64,${result}`;
    }
    return null;
  } catch (e) {
    return null;
  }
}

async function foregroundWindow(titleMatch) {
  const platform = getPlatform();
  if (platform.name === 'win32') {
    try {
      const ps = `
        Add-Type @"
          [DllImport("user32.dll")] public static extern int FindWindow(string lpClassName, string lpWindowName);
          [DllImport("user32.dll")] public static extern int SetForegroundWindow(int hWnd);
          [DllImport("user32.dll")] public static extern int ShowWindow(int hWnd, int nCmdShow);
"@
        $h = [Win32.User32]::FindWindow($null, "${titleMatch}")
        if ($h -eq 0) {
          Get-Process | Where-Object { $_.MainWindowTitle -match "${titleMatch}" } | ForEach-Object {
            [Win32.User32]::SetForegroundWindow($_.MainWindowHandle) | Out-Null
            [Win32.User32]::ShowWindow($_.MainWindowHandle, 9) | Out-Null
          }
        } else {
          [Win32.User32]::SetForegroundWindow($h) | Out-Null
          [Win32.User32]::ShowWindow($h, 9) | Out-Null
        }
      `;
      execSync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, { timeout: 5000, stdio: 'ignore' });
    } catch (e) {}
  }
}

async function findCrashDialog() {
  const platform = getPlatform();
  if (platform.name !== 'win32') return null;
  try {
    const ps = `
      $windows = @()
      Get-Process | Where-Object { $_.MainWindowTitle -match "DeltaForce|已停止回應|stopped responding|Error|錯誤|crash" } | ForEach-Object {
        $windows += @{ pid = $_.Id; title = $_.MainWindowTitle; hwnd = $_.MainWindowHandle }
      }
      if ($windows.Count -gt 0) { return $windows | ConvertTo-Json -Compression }
      return "[]"
    `;
    const result = execSync(
      `powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`,
      { timeout: 8000, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
    ).trim();
    const windows = JSON.parse(result);
    if (windows && windows.length > 0) {
      for (const w of windows) {
        if (w.title && (w.title.includes('已停止回應') || w.title.includes('stopped responding') || w.title.includes('crash') || w.title.includes('Error') || w.title.includes('錯誤'))) {
          return w;
        }
      }
    }
    return null;
  } catch (e) {
    return null;
  }
}

async function dismissCrashDialog(windowInfo) {
  const platform = getPlatform();
  if (platform.name !== 'win32') return false;
  try {
    const ps = `
      Add-Type @"
        [DllImport("user32.dll")] public static extern int FindWindow(string lpClassName, string lpWindowName);
        [DllImport("user32.dll")] public static extern int SetForegroundWindow(int hWnd);
        [DllImport("user32.dll")] public static extern int SendMessage(int hWnd, int Msg, int wParam, int lParam);
        [DllImport("user32.dll")] public static extern int GetDlgItem(int hDlg, int nIDDlgItem);
"@
      $hwnd = ${windowInfo.hwnd}
      [Win32.User32]::SetForegroundWindow($hwnd) | Out-Null
      Start-Sleep -Milliseconds 500
      # Try to find and click OK button (ID = 1 or 2 typically)
      $okBtn = [Win32.User32]::GetDlgItem($hwnd, 1)
      if ($okBtn -eq 0) { $okBtn = [Win32.User32]::GetDlgItem($hwnd, 2) }
      if ($okBtn -ne 0) {
        [Win32.User32]::SendMessage($okBtn, 0x00F5, 0, 0) | Out-Null  # BM_CLICK
      } else {
        # Send Enter key as fallback
        [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
      }
      Write-Host "Crash dialog dismissed"
    `;
    execSync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, { timeout: 10000, stdio: 'ignore' });
    return true;
  } catch (e) {
    // Fallback: use taskkill on matching windows
    try {
      execSync(`powershell -NoProfile -Command "Get-Process | Where-Object { \\$_.MainWindowTitle -match '已停止回應|stopped responding|crash' } | ForEach-Object { \\$_.CloseMainWindow() | Out-Null }"`, { timeout: 5000, stdio: 'ignore' });
    } catch (e2) {}
    return false;
  }
}

module.exports = { captureGameWindow, foregroundWindow, findCrashDialog, dismissCrashDialog };
