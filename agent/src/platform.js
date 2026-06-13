const os = require('os');
const { execSync } = require('child_process');

function getPlatform() {
  const p = process.platform;
  const release = os.release();
  let name = p;
  let version = release;

  if (p === 'win32') {
    try {
      const ver = execSync('powershell -NoProfile -Command "(Get-CimInstance Win32_OperatingSystem).Caption"', {
        timeout: 5000, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe']
      }).trim();
      if (ver) name = 'Windows';
    } catch (e) { name = 'Windows'; }
  } else if (p === 'darwin') {
    try {
      const ver = execSync('sw_vers -productVersion', { timeout: 5000, encoding: 'utf-8' }).trim();
      if (ver) version = ver;
    } catch (e) {}
  } else if (p === 'linux') {
    try {
      const distro = execSync('cat /etc/os-release 2>/dev/null | grep "^PRETTY_NAME=" | cut -d"=" -f2', {
        timeout: 5000, encoding: 'utf-8'
      }).trim().replace(/"/g, '');
      if (distro) name = distro;
    } catch (e) {}
  }

  return { name, version, arch: os.arch() };
}

function isWindows() {
  return process.platform === 'win32';
}

function isMacOS() {
  return process.platform === 'darwin';
}

function isLinux() {
  return process.platform === 'linux';
}

module.exports = { getPlatform, isWindows, isMacOS, isLinux };
