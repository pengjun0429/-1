const { execSync } = require('child_process');

function moveMouse(x, y) {
  const ps = `
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${Math.round(x)}, ${Math.round(y)})
  `;
  execSync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, { timeout: 5000 });
}

function click(x, y, button = 'Left') {
  const ps = `
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${Math.round(x)}, ${Math.round(y)})
    Start-Sleep -Milliseconds 50
    [System.Windows.Forms.MouseButtons]::${button}
    $sig = @'
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
    '@
    $type = Add-Type -MemberDefinition $sig -Name "Mouse" -Namespace "Win32" -PassThru
    $type::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 50
    $type::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
  `;
  execSync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, { timeout: 10000 });
}

function clickAndWait(x, y, waitMs = 1500, button = 'Left') {
  click(x, y, button);
  return new Promise(resolve => setTimeout(resolve, waitMs));
}

async function clickTextPosition(pos, waitMs = 1000) {
  if (!pos.found) {
    throw new Error(`Text not found on screen, cannot click`);
  }
  click(pos.x, pos.y);
  await new Promise(r => setTimeout(r, waitMs));
}

function getScreenSize() {
  const ps = `
    Add-Type -AssemblyName System.Windows.Forms
    $s = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    Write-Output "$($s.Width)x$($s.Height)"
  `;
  const result = execSync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, {
    timeout: 5000, encoding: 'utf-8'
  }).trim();
  const [w, h] = result.split('x').map(Number);
  return { width: w, height: h };
}

function typeText(text) {
  const escaped = text.replace(/"/g, '`"');
  const ps = `
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.SendKeys]::SendWait("${escaped}")
  `;
  execSync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, { timeout: 5000 });
}

function pressKey(key) {
  const ps = `
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.SendKeys]::SendWait("{${key}}")
  `;
  execSync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, { timeout: 5000 });
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

module.exports = {
  moveMouse, click, clickAndWait, clickTextPosition,
  getScreenSize, typeText, pressKey, sleep,
};
