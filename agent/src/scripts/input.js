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

function keyDown(virtualKeyCode) {
  const ps = `
    $sig = @'
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    '@
    $type = Add-Type -MemberDefinition $sig -Name "Keyboard" -Namespace "Win32" -PassThru
    $type::keybd_event(${virtualKeyCode}, 0, 0, [UIntPtr]::Zero)
  `;
  execSync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, { timeout: 5000 });
}

function keyUp(virtualKeyCode) {
  const ps = `
    $sig = @'
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    '@
    $type = Add-Type -MemberDefinition $sig -Name "Keyboard" -Namespace "Win32" -PassThru
    $type::keybd_event(${virtualKeyCode}, 0, 0x0002, [UIntPtr]::Zero)
  `;
  execSync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, { timeout: 5000 });
}

const VK = {
  W: 0x57, A: 0x41, S: 0x53, D: 0x44,
  SHIFT: 0x10, CTRL: 0x11, SPACE: 0x20,
  F: 0x46, TAB: 0x09, M: 0x4D, ESCAPE: 0x1B,
  E: 0x45, Q: 0x51, R: 0x52, T: 0x54,
  Z: 0x5A, X: 0x58, C: 0x43, B: 0x42,
  ONE: 0x31, TWO: 0x32, THREE: 0x33, FOUR: 0x34, FIVE: 0x35,
};

async function holdKey(virtualKeyCode, durationMs) {
  keyDown(virtualKeyCode);
  await new Promise(r => setTimeout(r, durationMs));
  keyUp(virtualKeyCode);
}

async function moveWASD(direction, durationMs) {
  const keyMap = { forward: VK.W, back: VK.S, left: VK.A, right: VK.D };
  const key = keyMap[direction];
  if (key == null) throw new Error(`Unknown direction: ${direction}`);
  await holdKey(key, durationMs);
}

async function moveToward(angle, durationMs) {
  const keyMap = { forward: VK.W, back: VK.S, left: VK.A, right: VK.D };
  let keys = [];
  if (angle >= -22.5 && angle < 22.5) keys = [VK.W];
  else if (angle >= 22.5 && angle < 67.5) keys = [VK.W, VK.D];
  else if (angle >= 67.5 && angle < 112.5) keys = [VK.D];
  else if (angle >= 112.5 && angle < 157.5) keys = [VK.S, VK.D];
  else if (angle >= 157.5 || angle < -157.5) keys = [VK.S];
  else if (angle >= -157.5 && angle < -112.5) keys = [VK.S, VK.A];
  else if (angle >= -112.5 && angle < -67.5) keys = [VK.A];
  else if (angle >= -67.5 && angle < -22.5) keys = [VK.W, VK.A];

  for (const k of keys) keyDown(k);
  await new Promise(r => setTimeout(r, durationMs));
  for (const k of keys) keyUp(k);
}

function mouseMoveRelative(dx, dy) {
  const ps = `
    Add-Type -AssemblyName System.Windows.Forms
    $pos = [System.Windows.Forms.Cursor]::Position
    [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(($pos.X + ${Math.round(dx)}), ($pos.Y + ${Math.round(dy)}))
  `;
  execSync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, { timeout: 5000 });
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

module.exports = {
  moveMouse, click, clickAndWait, clickTextPosition,
  getScreenSize, typeText, pressKey, sleep,
  keyDown, keyUp, holdKey, moveWASD, moveToward, mouseMoveRelative, VK,
};
