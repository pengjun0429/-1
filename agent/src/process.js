const { execSync } = require('child_process');

const TARGET_PROCESSES = [
  'DeltaForce.exe',
  'DeltaForce-Launcher.exe',
  'launcher.exe',
  'Garena.exe',
  'GarenaPlatform.exe',
];

function killProcesses(additional = []) {
  const targets = [...new Set([...TARGET_PROCESSES, ...additional])];
  const results = [];

  for (const name of targets) {
    try {
      execSync(`taskkill /F /IM "${name}" /T 2>nul`, { stdio: 'ignore', timeout: 5000 });
      results.push({ process: name, killed: true });
    } catch {
      results.push({ process: name, killed: false });
    }
  }

  return results;
}

module.exports = { killProcesses, TARGET_PROCESSES };
