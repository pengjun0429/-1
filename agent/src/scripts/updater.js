const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const { getPlatform } = require('../platform');

const SCRIPTS_DIR = __dirname;
const UPDATE_URL = process.env.SCRIPT_UPDATE_URL || 'https://raw.githubusercontent.com/huchialun9-ctrl/-1/main/agent/src/scripts';
const UPDATE_INTERVAL = 3600000;

const SCRIPT_MANIFEST = ['farm.js', 'vision.js', 'input.js', 'runner.js'];

let lastCheck = 0;

async function checkForUpdates(force = false) {
  const now = Date.now();
  if (!force && (now - lastCheck) < UPDATE_INTERVAL) return false;

  lastCheck = now;
  let updated = false;

  const platform = getPlatform();
  if (!platform.name.startsWith('Windows') && !force) {
    console.log(`[Updater] Skipping update check on ${platform.name}`);
    return false;
  }

  for (const scriptName of SCRIPT_MANIFEST) {
    try {
      const remoteContent = await fetchScript(scriptName);
      if (!remoteContent) continue;

      const localPath = path.join(SCRIPTS_DIR, scriptName);
      let shouldUpdate = true;

      if (fs.existsSync(localPath)) {
        const localContent = fs.readFileSync(localPath, 'utf-8');
        const localHash = simpleHash(localContent);
        const remoteHash = simpleHash(remoteContent);
        shouldUpdate = localHash !== remoteHash;
      }

      if (shouldUpdate) {
        fs.writeFileSync(localPath, remoteContent, 'utf-8');
        console.log(`[Updater] Updated ${scriptName}`);
        updated = true;
        clearRequireCache(scriptName);
      }
    } catch (e) {
      console.warn(`[Updater] Failed to check ${scriptName}: ${e.message}`);
    }
  }

  return updated;
}

function fetchScript(name) {
  return new Promise((resolve, reject) => {
    const url = `${UPDATE_URL}/${name}`;
    const client = url.startsWith('https') ? https : http;

    const req = client.get(url, { timeout: 10000 }, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

function clearRequireCache(scriptName) {
  const fullPath = path.join(SCRIPTS_DIR, scriptName);
  delete require.cache[require.resolve(fullPath)];
  const resolved = require.resolve(fullPath);
  delete require.cache[resolved];
}

function simpleHash(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const chr = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + chr;
    hash |= 0;
  }
  return hash.toString(36);
}

module.exports = { checkForUpdates, fetchScript };
