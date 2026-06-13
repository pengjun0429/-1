const { spawn } = require('child_process');
const path = require('path');

function launch(exePath, args = [], timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const fullPath = path.resolve(exePath);
    const child = spawn(fullPath, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });

    const timer = setTimeout(() => {
      resolve({ pid: child.pid, launched: true, note: 'Process started, no crash within timeout' });
    }, timeoutMs);

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Launch failed: ${err.message}`));
    });

    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0 && code !== null) {
        reject(new Error(`Process exited with code ${code}`));
      }
    });
  });
}

module.exports = { launch };
