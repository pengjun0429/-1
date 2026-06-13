const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const os = require('os');

function resolvePath(raw) {
  let resolved = raw;
  resolved = resolved.replace(/%APPDATA%/g, process.env.APPDATA || '');
  resolved = resolved.replace(/%LOCALAPPDATA%/g, process.env.LOCALAPPDATA || '');
  resolved = resolved.replace(/%USERPROFILE%/g, process.env.USERPROFILE || '');
  resolved = resolved.replace(/%TEMP%/g, process.env.TEMP || '');
  resolved = resolved.replace(/%SYSTEMDRIVE%/g, process.env.SYSTEMDRIVE || 'C:');
  return resolved;
}

function injectFile(targetPath, credentialBlob) {
  const fullPath = resolvePath(targetPath);
  const dir = path.dirname(fullPath);

  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const buffer = Buffer.from(credentialBlob, 'base64');
  fs.writeFileSync(fullPath, buffer);

  return { path: fullPath, bytesWritten: buffer.length };
}

function injectRegistry(targetPath, credentialBlob) {
  const value = Buffer.from(credentialBlob, 'base64').toString('utf-8');

  const parts = targetPath.split('\\');
  const valueName = parts.pop();
  let hive = parts[0];
  const keyPath = parts.slice(1).join('\\');

  const hiveMap = {
    HKEY_LOCAL_MACHINE: 'HKLM',
    HKLM: 'HKLM',
    HKEY_CURRENT_USER: 'HKCU',
    HKCU: 'HKCU',
    HKEY_CLASSES_ROOT: 'HKCR',
    HKCR: 'HKCR',
  };

  const regHive = hiveMap[hive] || 'HKCU';
  const fullKeyPath = keyPath;

  try {
    execSync(
      `reg add "${regHive}\\${fullKeyPath}" /v "${valueName}" /t REG_SZ /d "${value}" /f`,
      { stdio: 'ignore', timeout: 10000 }
    );
    return { hive: `${regHive}\\${fullKeyPath}`, valueName, written: true };
  } catch (e) {
    throw new Error(`Registry write failed: ${e.message}`);
  }
}

function inject(storageType, targetPath, credentialBlob) {
  if (storageType === 'REGISTRY') {
    return injectRegistry(targetPath, credentialBlob);
  }
  return injectFile(targetPath, credentialBlob);
}

function clearGameCache() {
  const cacheDirs = [
    path.join(process.env.LOCALAPPDATA || '', 'DeltaForce', 'Cache'),
    path.join(process.env.LOCALAPPDATA || '', 'DeltaForce', 'Logs'),
    path.join(process.env.LOCALAPPDATA || '', 'DeltaForce', 'Saved', 'Config'),
    path.join(process.env.APPDATA || '', 'DeltaForce', 'Cache'),
  ];
  let cleared = 0;
  for (const dir of cacheDirs) {
    try {
      if (fs.existsSync(dir)) {
        const files = fs.readdirSync(dir);
        for (const file of files) {
          const fp = path.join(dir, file);
          try {
            if (fs.statSync(fp).isDirectory()) {
              fs.rmSync(fp, { recursive: true, force: true });
            } else {
              fs.unlinkSync(fp);
            }
            cleared++;
          } catch (e) {}
        }
        console.log(`  Cache cleared: ${dir} (${files.length} items)`);
      }
    } catch (e) {
      console.log(`  Cache skip: ${dir} - ${e.message}`);
    }
  }
  return { cleared: cleared > 0, items_removed: cleared };
}

module.exports = { inject, resolvePath, clearGameCache };
