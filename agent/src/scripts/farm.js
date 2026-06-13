const vision = require('./vision');
const input = require('./input');

const MAX_RETRY = 15;
const RETRY_DELAY = 2000;
const POST_CLICK_DELAY = 1500;
const DEGRADE_THRESHOLD = 8;

// Anti-stuck constants
const STUCK_CHECK_INTERVAL = 15000;
const STUCK_TIMEOUT = 120000;
const SCREENSHOT_SIMILARITY_THRESHOLD = 0.95;

let logCallback = null;
let matchCount = 0;
let lastScreenHash = null;
let stuckTimer = null;

function log(msg, level = 'info') {
  const line = `[Farm] ${msg}`;
  console.log(line);
  if (logCallback) logCallback(line, level);
}

function setLogCallback(cb) { logCallback = cb; }

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// === Anti-Stuck Detection ===
function startStuckDetection(taskId) {
  lastScreenHash = null;
  let stuckStartTime = null;

  stuckTimer = setInterval(async () => {
    try {
      const screen = vision.captureScreen();
      if (!screen || !screen.data) return;

      let currentHash = simpleHash(screen.data);
      if (lastScreenHash !== null) {
        const similarity = hashSimilarity(lastScreenHash, currentHash);
        if (similarity > SCREENSHOT_SIMILARITY_THRESHOLD) {
          if (stuckStartTime === null) {
            stuckStartTime = Date.now();
          } else if (Date.now() - stuckStartTime > STUCK_TIMEOUT) {
            log(`⚠ 防卡死觸發: 畫面 ${STUCK_TIMEOUT / 1000} 秒無變化 (相似度 ${(similarity * 100).toFixed(1)}%)`, 'error');
            if (logCallback) logCallback('[Anti-Stuck] 畫面靜止超過 2 分鐘，執行逃脫', 'error');
            await performStuckEscape(taskId);
            stuckStartTime = null;
            return;
          } else {
            const elapsed = Math.round((Date.now() - stuckStartTime) / 1000);
            if (elapsed % 30 === 0) {
              log(`  ⏳ 畫面靜止 ${elapsed}s / ${STUCK_TIMEOUT / 1000}s`, 'warn');
            }
          }
        } else {
          stuckStartTime = null;
        }
      }
      lastScreenHash = currentHash;
    } catch (e) {
      // Screen capture might fail during loading screens
    }
  }, STUCK_CHECK_INTERVAL);
}

function stopStuckDetection() {
  if (stuckTimer) {
    clearInterval(stuckTimer);
    stuckTimer = null;
  }
  lastScreenHash = null;
}

function simpleHash(data) {
  if (!data || data.length === 0) return '0';
  // Sample pixels for fast comparison
  let hash = 0;
  const step = Math.max(1, Math.floor(data.length / 256));
  for (let i = 0; i < data.length; i += step) {
    hash = ((hash << 5) - hash) + data[i];
    hash = hash & hash;
  }
  return String(hash);
}

function hashSimilarity(h1, h2) {
  if (h1 === h2) return 1.0;
  // Simple character-level similarity for hash strings
  let matches = 0;
  const len = Math.min(h1.length, h2.length);
  for (let i = 0; i < len; i++) {
    if (h1[i] === h2[i]) matches++;
  }
  return matches / Math.max(h1.length, h2.length, 1);
}

async function performStuckEscape(taskId) {
  log('執行卡死逃脫程序...', 'warn');
  try {
    // Try pressing Escape first
    log('按壓 Escape 鍵...');
    await input.pressKey('Escape');
    await sleep(2000);

    // Check if we're back in game
    const screen = vision.captureScreen();
    if (screen && screen.data) {
      const currentHash = simpleHash(screen.data);
      if (lastScreenHash && hashSimilarity(lastScreenHash, currentHash) < SCREENSHOT_SIMILARITY_THRESHOLD) {
        log('✅ Escape 成功，畫面已變化');
        return;
      }
    }

    // Esc didn't work, kill game process
    log('Escape 無效，強制終止遊戲程序', 'error');
    const { killProcesses } = require('../process');
    killProcesses();

    if (logCallback) logCallback('[Anti-Stuck] 遊戲已強制終止', 'error');
  } catch (e) {
    log(`逃脫程序異常: ${e.message}`, 'error');
    const { killProcesses } = require('../process');
    killProcesses();
  }
}

// === Random Idle ===
async function performRandomIdle(config) {
  if (!config.random_idle_enabled) return;

  const minSec = config.idle_min_sec || 180;
  const maxSec = config.idle_max_sec || 480;
  const idleSec = minSec + Math.floor(Math.random() * (maxSec - minSec + 1));

  log(`⏸ 本局完成，隨機休息 ${idleSec} 秒 (${Math.round(idleSec / 60)} 分鐘)...`);
  if (logCallback) logCallback(`[Idle] 休息 ${idleSec} 秒模擬真人`, 'info');

  const start = Date.now();
  while (Date.now() - start < idleSec * 1000) {
    await sleep(5000);
    const elapsed = Math.round((Date.now() - start) / 1000);
    if (elapsed % 30 === 0) {
      log(`  ⏳ 休息中... ${elapsed}/${idleSec} 秒`);
    }
  }
  log(`✅ 休息結束`);
}

// === Existing Farm Logic ===
async function waitForGameReady(timeoutMs = 90000) {
  log('等待遊戲畫面載入...');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const screen = vision.captureScreen();
      if (screen.width > 800 && screen.height > 600) {
        log(`遊戲視窗就緒 (${screen.width}x${screen.height})`);
        return screen;
      }
    } catch (e) {
      log(`螢幕擷取暫時失敗: ${e.message}`, 'warn');
    }
    await input.sleep(3000);
  }
  throw new Error(`遊戲未在 ${timeoutMs / 1000} 秒內就緒`);
}

async function clickTextWithRetry(targetText, region = null, label = null, maxRetries = MAX_RETRY) {
  const tag = label || targetText;
  let lastError = null;

  for (let i = 0; i < maxRetries; i++) {
    log(`尋找「${tag}」(${i + 1}/${maxRetries})...`);

    try {
      if (i >= DEGRADE_THRESHOLD) {
        log(`降級模式: 嘗試模糊匹配「${tag}」...`, 'warn');
        const degradeMatch = await vision.findTextPosition(targetText, region, { fuzzy: true, threshold: 0.3 });
        if (degradeMatch.found) {
          log(`[降級] 模糊找到「${tag}」 @ (${degradeMatch.x}, ${degradeMatch.y})，點擊中...`);
          await input.click(degradeMatch.x, degradeMatch.y);
          await input.sleep(POST_CLICK_DELAY);
          return degradeMatch;
        }
      }

      if (i >= DEGRADE_THRESHOLD + 3) {
        log(`寬鬆模式: 嘗試雙擊螢幕中心區域...`, 'warn');
        const centerX = region ? region.x + region.w / 2 : 960;
        const centerY = region ? region.y + region.h / 2 : 500;
        await input.click(centerX, centerY);
        await input.sleep(POST_CLICK_DELAY);
        return { found: true, x: centerX, y: centerY, degraded: true };
      }

      const pos = await vision.findTextPosition(targetText, region);
      if (pos.found) {
        log(`找到「${tag}」 @ (${pos.x}, ${pos.y})，點擊中...`);
        await input.click(pos.x, pos.y);
        await input.sleep(POST_CLICK_DELAY);
        return pos;
      }
    } catch (e) {
      lastError = e;
      log(`OCR 錯誤: ${e.message}`, 'warn');
    }

    await input.sleep(RETRY_DELAY + (i * 500));
  }

  throw new Error(`找不到「${tag}」- 已達重試上限 (${maxRetries})`);
}

async function findTextFlexible(targetText, options = {}) {
  const { region, maxRetries = 5, fuzzy = false } = options;
  for (let i = 0; i < maxRetries; i++) {
    try {
      const result = await vision.findTextOnScreen(targetText, region, { fuzzy });
      if (result.found) return result;
    } catch (e) { /* retry */ }
    await input.sleep(1500);
  }
  return { found: false };
}

async function verifyTextAbsent(targetText, region = null, label = null) {
  const tag = label || targetText;
  try {
    const result = await vision.findTextOnScreen(targetText, region);
    if (result.found) {
      log(`安全校驗觸發: 發現「${tag}」- 等待 3 秒重驗證...`, 'warn');
      await input.sleep(3000);
      const recheck = await vision.findTextOnScreen(targetText, region);
      if (recheck.found) {
        throw new Error(`安全校驗失敗：畫面中發現「${tag}」- 腳本中止`);
      }
      log(`二次驗證通過：「${tag}」已消失`);
      return true;
    }
    log(`安全校驗通過：「${tag}」未出現`);
    return true;
  } catch (e) {
    if (e.message.includes('安全校驗失敗')) throw e;
    log(`安全校驗暫時失敗: ${e.message} - 嘗試繼續`, 'warn');
    return false;
  }
}

const MATCH_FLOW = {
  ENTER_TACTICAL_EVAC: { menu: '戰術撤離', alternatives: ['戰術', '撤離', 'tactical'] },
  MAP_SELECTION: {
    maps: { zero_dam: { display: '零號大壩', internal: 'zero_dam', alternatives: ['零號', '大壩'] } },
  },
  DIFFICULTY_SELECTION: {
    allowed: ['普通模式'],
    forbidden: ['機密模式', '絕密模式'],
  },
  SAFETY_CHECKS: ['門檻限制警告', '身價不足', '條件不足', '無法匹配'],
  START_BUTTON: '開始匹配',
};

async function run(config = {}) {
  const mapTarget = config.map || 'zero_dam';
  const difficultyTarget = config.difficulty || '普通模式';

  matchCount++;
  const antiStuck = config.anti_stuck_enabled !== false;

  log('=== Delta Force 自動匹配流程 v2.1 (防卡死+隨機休息) ===');
  log(`目標地圖: ${MATCH_FLOW.MAP_SELECTION.maps[mapTarget]?.display || mapTarget}`);
  log(`目標難度: ${difficultyTarget}`);
  log(`本輪第 ${matchCount} 局`);

  log('\n--- Phase 1: 等待遊戲就緒 ---');
  await waitForGameReady(config.gameReadyTimeout || 90000);
  await input.sleep(3000);

  // Start stuck detection once game is loaded
  if (antiStuck) {
    log('啟動防卡死偵測...');
    startStuckDetection(null);
  }

  try {
    log('\n--- Phase 2: 進入戰術撤離 ---');
    try {
      await clickTextWithRetry(MATCH_FLOW.ENTER_TACTICAL_EVAC.menu, null, '戰術撤離');
    } catch (e) {
      log(`標準點擊戰術撤離失敗，嘗試替代文字...`, 'warn');
      let found = false;
      for (const alt of MATCH_FLOW.ENTER_TACTICAL_EVAC.alternatives) {
        try {
          await clickTextWithRetry(alt, null, alt, 5);
          found = true;
          break;
        } catch (e2) { /* continue */ }
      }
      if (!found) throw new Error(`無法找到戰術撤離選項 (已嘗試所有替代方案)`);
    }
    await input.sleep(3000);

    log('\n--- Phase 3: 地圖選擇 ---');
    const mapInfo = MATCH_FLOW.MAP_SELECTION.maps[mapTarget];
    if (!mapInfo) throw new Error(`未知地圖: ${mapTarget}`);

    try {
      await clickTextWithRetry(mapInfo.display, null, mapInfo.display);
    } catch (e) {
      log(`標準點擊地圖名稱失敗，嘗試替代文字...`, 'warn');
      let found = false;
      for (const alt of mapInfo.alternatives) {
        try {
          await clickTextWithRetry(alt, null, alt, 5);
          found = true;
          break;
        } catch (e2) { /* continue */ }
      }
      if (!found) throw new Error(`無法找到地圖「${mapInfo.display}」(已嘗試所有替代方案)`);
    }
    await input.sleep(2000);

    log('\n--- Phase 4: 難度選擇 ---');
    const lastClickPos = { x: 960, y: 540 };
    const diffRegion = {
      x: Math.max(0, lastClickPos.x - 350),
      y: Math.max(0, lastClickPos.y + 50),
      w: 500,
      h: 350,
    };

    for (const forbidden of MATCH_FLOW.DIFFICULTY_SELECTION.forbidden) {
      const check = await findTextFlexible(forbidden, { region: diffRegion, maxRetries: 3 });
      if (check.found) {
        throw new Error(`安全中斷：偵測到「${forbidden}」`);
      }
      log(`校驗通過：「${forbidden}」未出現`);
    }

    try {
      await clickTextWithRetry(difficultyTarget, diffRegion, difficultyTarget);
    } catch (e) {
      log(`無法直接點擊「${difficultyTarget}」，嘗試模糊點擊...`, 'warn');
      const candidates = await vision.findAllText(diffRegion);
      log(`畫面中找到文字: ${candidates.map(c => c.text).join(', ')}`, 'warn');
      const match = candidates.find(c => c.text.includes('普通') || c.text.includes('Normal'));
      if (match) {
        log(`模糊匹配找到: "${match.text}" @ (${match.x},${match.y})`);
        await input.click(match.x, match.y);
        await input.sleep(POST_CLICK_DELAY);
      } else {
        log(`無法找到難度選項，嘗試區域中心點擊...`, 'warn');
        await input.click(diffRegion.x + diffRegion.w / 2, diffRegion.y + diffRegion.h / 2);
        await input.sleep(1000);
      }
    }
    await input.sleep(1500);

    log('\n--- Phase 5: 安全反向校驗 ---');
    const fullScreenCheck = { x: 0, y: 0, w: 1920, h: 1080 };
    let safetyPassed = true;
    for (const warning of MATCH_FLOW.SAFETY_CHECKS) {
      try {
        await verifyTextAbsent(warning, fullScreenCheck, warning);
      } catch (e) {
        safetyPassed = false;
        log(`安全校驗攔截: ${e.message}`, 'error');
        throw e;
      }
    }
    if (safetyPassed) log('所有安全校驗通過，畫面乾淨');

    log('\n--- Phase 6: 開始匹配 ---');
    try {
      await clickTextWithRetry(MATCH_FLOW.START_BUTTON, null, '開始匹配');
    } catch (e) {
      log(`無法直接找到「開始匹配」，嘗試二次確認...`, 'warn');
      await input.sleep(3000);
      try {
        await clickTextWithRetry(MATCH_FLOW.START_BUTTON, null, '開始匹配', 8);
      } catch (e2) {
        log(`最終嘗試: 點擊螢幕中央...`, 'warn');
        await input.click(960, 540);
        await input.sleep(2000);
        try {
          await clickTextWithRetry('匹配', null, '匹配', 3);
        } catch (e3) {
          throw new Error(`無法完成匹配 (所有嘗試均失敗)`);
        }
      }
    }

    log('\n=== 匹配請求已送出 ===');

    // Perform random idle after match starts (simulating human waiting)
    if (config.random_idle_enabled && matchCount > 0) {
      const shortWait = 30 + Math.floor(Math.random() * 90);
      log(`匹配中，等待 ${shortWait} 秒模擬真人操作...`);
      await sleep(shortWait * 1000);
    }

    return { success: true, map: mapInfo.display, difficulty: difficultyTarget, match_count: matchCount };
  } finally {
    stopStuckDetection();
  }
}

async function main(config = {}) {
  try {
    vision.cleanup();
    const result = await run(config);
    vision.cleanup();

    // Perform random idle after match completes (in lobby)
    if (config.random_idle_enabled) {
      await performRandomIdle(config);
    }

    return result;
  } catch (err) {
    log(`腳本失敗: ${err.message}`, 'error');
    vision.cleanup();
    stopStuckDetection();
    if (err.message.includes('安全校驗失敗') || err.message.includes('安全中斷')) {
      log('⚠ 安全事件已記錄，建議檢查遊戲畫面', 'error');
    }
    throw err;
  }
}

module.exports = { main, setLogCallback, run, MATCH_FLOW };