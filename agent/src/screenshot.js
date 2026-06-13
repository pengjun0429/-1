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

const CRASH_PATTERNS = [
  '已停止回應', 'stopped responding', 'has stopped working',
  '停止運作', '沒有回應', 'not responding',
  'crash', 'Crashed', 'crashed',
  'Error', '錯誤', '異常', '例外',
  'Fatal Error', 'fatal error', 'FatalError',
  'Application Error', '應用程式錯誤',
  'Exception', '例外狀況',
  'unexpected error', 'unexpected',
  '損毀', 'corrupted',
  '崩潰', '崩坏',
  'DeltaForce', 'Delta Force',
  'd3d', 'D3D', 'graphics driver', '顯示器驅動程式',
  'out of memory', '記憶體不足', '記憶體',
];

const GAME_PROCESSES = [
  'DeltaForce.exe', 'DeltaForce-Launcher.exe',
  'DeltaForce_BE.exe', 'launcher.exe',
];

async function findCrashDialog() {
  const platform = getPlatform();
  if (platform.name !== 'win32') return null;
  try {
    const ps = `
      $patterns = @(${CRASH_PATTERNS.map(p => `'${p.replace(/'/g, "''")}'`).join(', ')})
      $windows = @()
      Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle.Trim() -ne '' } | ForEach-Object {
        $title = $_.MainWindowTitle
        $match = $false
        foreach ($p in $patterns) { if ($title -match $p) { $match = $true; break } }
        if ($match) {
          $windows += @{ pid = $_.Id; title = $title; hwnd = $_.MainWindowHandle }
        }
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
        for (const pat of CRASH_PATTERNS) {
          if (w.title && w.title.includes(pat)) return w;
        }
      }
    }
    return null;
  } catch (e) {
    return null;
  }
}

async function findCrashDialogs() {
  const platform = getPlatform();
  if (platform.name !== 'win32') return [];
  try {
    const ps = `
      $patterns = @(${CRASH_PATTERNS.map(p => `'${p.replace(/'/g, "''")}'`).join(', ')})
      $windows = @()
      Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle.Trim() -ne '' } | ForEach-Object {
        $title = $_.MainWindowTitle
        foreach ($p in $patterns) { if ($title -match $p) { $windows += @{ pid = $_.Id; title = $title; hwnd = $_.MainWindowHandle }; break } }
      }
      return $windows | ConvertTo-Json -Compression
    `;
    const result = execSync(
      `powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`,
      { timeout: 8000, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
    ).trim();
    return JSON.parse(result) || [];
  } catch (e) {
    return [];
  }
}

async function isGameProcessAlive() {
  try {
    const names = GAME_PROCESSES.map(n => `'${n}'`).join(', ');
    const ps = `Get-Process | Where-Object { ${GAME_PROCESSES.map(n => `$_.ProcessName -eq '${n.replace('.exe', '')}'`).join(' -or ')} } | Measure-Object | Select-Object -ExpandProperty Count`;
    const result = execSync(
      `powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`,
      { timeout: 5000, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
    ).trim();
    return parseInt(result) > 0;
  } catch (e) { return false; }
}

async function detectGameHealth() {
  const crashDialog = await findCrashDialog();
  const processAlive = await isGameProcessAlive();
  const dialogs = await findCrashDialogs();
  const allDialogs = await findAllDialogs();
  return { crash: !!crashDialog, process_alive: processAlive, dialogs: dialogs.length + (allDialogs ? allDialogs.filter(d => d.is_crash).length : 0) };
}

async function findAllDialogs() {
  try {
    const ps = `
      Add-Type -AssemblyName System.Windows.Forms
      $dialogs = @()
      Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle.Trim() -ne '' } | ForEach-Object {
        $t = $_.MainWindowTitle
        $isCrash = $false
        $patterns = @('已停止回應', 'stopped responding', '停止運作', '沒有回應', 'not responding', 'crash', 'Error', '錯誤', 'Fatal', 'Exception')
        foreach ($p in $patterns) { if ($t -match $p) { $isCrash = $true; break } }
        $dialogs += @{ pid = $_.Id; title = $t; hwnd = $_.MainWindowHandle; is_crash = $isCrash }
      }
      return $dialogs | ConvertTo-Json -Compression
    `;
    const result = execSync(
      `powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`,
      { timeout: 8000, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
    ).trim();
    return JSON.parse(result) || [];
  } catch (e) { return []; }
}

async function dismissCrashDialog(windowInfo) {
  const platform = getPlatform();
  if (platform.name !== 'win32') return false;

  const methods = [
    async () => {
      const ps = `
        Add-Type @"
          [DllImport("user32.dll")] public static extern int FindWindow(string lpClassName, string lpWindowName);
          [DllImport("user32.dll")] public static extern int SetForegroundWindow(int hWnd);
          [DllImport("user32.dll")] public static extern int SendMessage(int hWnd, int Msg, int wParam, int lParam);
          [DllImport("user32.dll")] public static extern int GetDlgItem(int hDlg, int nIDDlgItem);
          [DllImport("user32.dll")] public static extern int GetWindowTextLength(int hWnd);
          [DllImport("user32.dll")] public static extern int GetClassName(int hWnd, System.Text.StringBuilder lpClassName, int nMaxCount);
"@
        $hwnd = ${windowInfo.hwnd}
        [Win32.User32]::SetForegroundWindow($hwnd) | Out-Null
        Start-Sleep -Milliseconds 500
        $okBtn = [Win32.User32]::GetDlgItem($hwnd, 1)
        if ($okBtn -eq 0) { $okBtn = [Win32.User32]::GetDlgItem($hwnd, 2) }
        if ($okBtn -eq 0) { $okBtn = [Win32.User32]::GetDlgItem($hwnd, 0x1002) }
        if ($okBtn -ne 0) {
          [Win32.User32]::SetForegroundWindow($okBtn) | Out-Null
          Start-Sleep -Milliseconds 200
          [Win32.User32]::SendMessage($okBtn, 0x00F5, 0, 0) | Out-Null
          Write-Host "OK"
          return
        }
        [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
        Write-Host "ENTER"
      `;
      execSync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, { timeout: 10000, stdio: 'ignore' });
      return true;
    },
    async () => {
      const ps = `
        Get-Process | Where-Object { \$_.MainWindowHandle -eq ${windowInfo.hwnd} } | ForEach-Object { \$_.CloseMainWindow() | Out-Null }
        Write-Host "CloseMainWindow"
      `;
      execSync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, { timeout: 5000, stdio: 'ignore' });
      return true;
    },
    async () => {
      const pid = windowInfo.pid;
      execSync(`taskkill /F /PID ${pid} 2>nul`, { timeout: 5000, stdio: 'ignore' });
      return true;
    },
  ];

  for (const method of methods) {
    try {
      await method();
      await new Promise(r => setTimeout(r, 1000));
      const stillThere = await findCrashDialog();
      if (!stillThere) return true;
    } catch (e) {
      console.error(`[CrashDismiss] method failed: ${e.message}`);
    }
  }
  return false;
}

async function dismissAllCrashDialogs() {
  const dialogs = await findAllDialogs();
  let dismissed = 0;
  for (const d of dialogs) {
    if (d.is_crash) {
      try {
        await dismissCrashDialog(d);
        dismissed++;
      } catch (e) {}
    }
  }
  return dismissed;
}

async function dismissCrashDialogs() {
  const dialogs = await findCrashDialogs();
  for (const d of dialogs) {
    try { await dismissCrashDialog(d); } catch (e) {}
  }
  const allDialogs = await findAllDialogs();
  for (const d of allDialogs) {
    if (d.is_crash) {
      try { await dismissCrashDialog(d); } catch (e) {}
    }
  }
  return dialogs.length;
}

module.exports = { captureGameWindow, foregroundWindow, findCrashDialog, findCrashDialogs, dismissCrashDialog, dismissAllCrashDialogs, dismissCrashDialogs, detectGameHealth, isGameProcessAlive, findAllDialogs };
