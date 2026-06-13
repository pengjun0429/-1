const path = require('path');
const { MessageTypes, AgentStages } = require('../../../shared/protocol');
const { checkForUpdates } = require('./updater');

const SCRIPTS_DIR = __dirname;

let sendCallback = null;

function setSendCallback(fn) {
  sendCallback = fn;
}

function reportProgress(stage, success = true, message = null) {
  if (sendCallback) sendCallback(stage, success, message);
}

async function runScript(scriptName, config = {}, progressCallback = null) {
  const name = scriptName || 'farm';
  const scriptPath = path.join(SCRIPTS_DIR, name);

  await checkForUpdates();

  let script;
  try {
    script = require(scriptPath);
  } catch (err) {
    try {
      script = require(scriptPath + '.js');
    } catch (err2) {
      throw new Error(`Script not found: ${name} (${err2.message})`);
    }
  }

  if (typeof script.main !== 'function') {
    throw new Error(`Script ${name} does not export a main() function`);
  }

  const origCallback = sendCallback;
  if (progressCallback) sendCallback = progressCallback;

  reportProgress('SCRIPT_START', true, `Running script: ${name}`);

  script.setLogCallback((msg, level) => {
    reportProgress('SCRIPT_LOG', true, `[${level}] ${msg}`);
  });

  const result = await script.main(config);

  reportProgress('SCRIPT_END', true, `Script completed`);

  if (progressCallback) sendCallback = origCallback;

  return result;
}

module.exports = { runScript, setSendCallback };
