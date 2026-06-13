const { execSync } = require('child_process');
const os = require('os');
const { getPlatform } = require('./platform');

async function getSystemInfo() {
  const platform = getPlatform();

  if (platform.name === 'win32') {
    return await getWindowsSystemInfo();
  }
  if (platform.name === 'darwin' || platform.name === 'linux') {
    return await getUnixSystemInfo();
  }
  return { cpu: 0, memory: 0 };
}

async function getWindowsSystemInfo() {
  try {
    const cpuResult = execSync(
      `powershell -NoProfile -Command "Get-CimInstance Win32_Processor | Select-Object -ExpandProperty LoadPercentage"`,
      { timeout: 5000, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
    ).trim();
    const cpu = parseInt(cpuResult) || 0;

    const memResult = execSync(
      `powershell -NoProfile -Command "$os=Get-CimInstance Win32_OperatingSystem; [Math]::Round((1 - $os.FreePhysicalMemory/$os.TotalVisibleMemorySize)*100)"`,
      { timeout: 5000, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
    ).trim();
    const memory = parseInt(memResult) || 0;

    return { cpu, memory };
  } catch (e) {
    return { cpu: 0, memory: 0 };
  }
}

async function getUnixSystemInfo() {
  try {
    const cpus = os.cpus();
    const cpu = cpus.length > 0 ? Math.round(
      cpus.reduce((sum, c) => {
        const total = Object.values(c.times).reduce((a, b) => a + b, 0);
        const idle = c.times.idle;
        return sum + Math.round((1 - idle / total) * 100);
      }, 0) / cpus.length
    ) : 0;

    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const memory = Math.round((1 - freeMem / totalMem) * 100);

    return { cpu, memory };
  } catch (e) {
    return { cpu: 0, memory: 0 };
  }
}

module.exports = { getSystemInfo };
