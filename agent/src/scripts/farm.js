const vision = require('./vision');
const input = require('./input');
const maps = require('./maps');

const MAX_RETRY = 15;
const RETRY_DELAY = 2000;
const POST_CLICK_DELAY = 1500;
const DEGRADE_THRESHOLD = 8;

const STUCK_CHECK_INTERVAL = 15000;
const STUCK_TIMEOUT = 120000;
const SCREENSHOT_SIMILARITY_THRESHOLD = 0.95;
const MATCH_WAIT_TIMEOUT = 300000;
const LOADING_TIMEOUT = 180000;
const LOOT_SEARCH_CYCLES = 3;
const MOVE_STEP_MS = 3000;
const INTERACT_COOLDOWN = 2000;
const MATCH_RETRY_LIMIT = 3;
const LOOT_ZONE_STAY_MS = 15000;

let logCallback = null;
let matchCount = 0;
let lastScreenHash = null;
let stuckTimer = null;

const POST_MATCH_TEXTS = [
  '返回大廳', '繼續', 'Continue', '返回',
  '確認', '確定', 'OK', '大廳',
  '結算', '獎勵', '獎品', 'Rewards',
  '跳過', 'Skip', '下一頁', 'Next',
];

const POPUP_TEXTS = [
  '關閉', 'Close', 'X', '取消', 'Cancel',
  '領取', 'Claim', '收取', 'Collect',
  '跳過', 'Skip', '略過', '下一頁', 'Next',
  '確認', '確定', 'OK', '好的',
  '每日獎勵', '每日簽到', '簽到', 'Daily',
  '戰令', 'Battle Pass', '賽季', 'Season',
  '活動', 'Event', '公告', 'Notice',
  '升級', 'Level Up', '獎勵', 'Reward',
  '知道了', '了解', 'Got it', 'I see',
  '繼續遊戲', '進入遊戲', 'Enter Game',
  '維護', 'Maintenance', '維修', '停機維護',
  '伺服器', 'Server', '無法連接', '連線失敗',
  '網絡異常', 'Network Error', 'Timeout', '超時',
  '更新中', 'Update', '正在更新',
];

const MAINTENANCE_DETECT_TEXTS = [
  '維護', '維修', 'Maintenance', '停機',
  '伺服器維護', '伺服器正在維護',
  '無法連接至伺服器', '連線失敗',
  '網絡異常', 'Network Error',
  '更新中', 'Update',
];

const OPERATOR_CONFIRM_TEXTS = [
  '確認', '準備', 'Ready', '開始', '鎖定', 'Lock',
];

function log(msg, level = 'info') {
  const line = `[Farm] ${msg}`;
  console.log(line);
  if (logCallback) logCallback(line, level);
}

function setLogCallback(cb) { logCallback = cb; }

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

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
            log(` 防卡死觸發: 畫面 ${STUCK_TIMEOUT / 1000} 秒無變化 (相似度 ${(similarity * 100).toFixed(1)}%)`, 'error');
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
    } catch (e) {}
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
  let hash = 0;
  const step = Math.max(1, Math.floor(data.length / 256));
  for (let i = 0; i < data.length; i += step) {
    hash = ((hash << 5) - hash) + data[i];
    hash = hash & hash;
  }
  return String(hash);
}

let _screenW = 0;
let _screenH = 0;

function updateScreenDims() {
  try {
    const dims = input.getScreenSize();
    _screenW = dims.width;
    _screenH = dims.height;
  } catch (e) {
    const screen = vision.captureScreen();
    _screenW = screen?.width || 1920;
    _screenH = screen?.height || 1080;
  }
}

function pctX(ratio) {
  if (!_screenW) updateScreenDims();
  return Math.round(_screenW * ratio);
}

function pctY(ratio) {
  if (!_screenH) updateScreenDims();
  return Math.round(_screenH * ratio);
}

function sc(x, y) {
  if (!_screenW) updateScreenDims();
  return {
    x: Math.round(x / 1920 * _screenW),
    y: Math.round(y / 1080 * _screenH),
  };
}

function hashSimilarity(h1, h2) {
  if (h1 === h2) return 1.0;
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
    log('按壓 Escape 鍵...');
    await input.pressKey('Escape');
    await sleep(2000);

    const screen = vision.captureScreen();
    if (screen && screen.data) {
      const currentHash = simpleHash(screen.data);
      if (lastScreenHash && hashSimilarity(lastScreenHash, currentHash) < SCREENSHOT_SIMILARITY_THRESHOLD) {
        log('✅ Escape 成功，畫面已變化');
        return;
      }
    }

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
    if (elapsed % 30 === 0) log(`  ⏳ 休息中... ${elapsed}/${idleSec} 秒`);
  }
  log('✅ 休息結束');
}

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
        const centerX = region ? region.x + region.w / 2 : pctX(0.5);
        const centerY = region ? region.y + region.h / 2 : pctY(0.46);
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
    } catch (e) {}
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
      if (recheck.found) throw new Error(`安全校驗失敗：畫面中發現「${tag}」- 腳本中止`);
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

async function clickTextAlternative(text, alternatives, label = null, maxRetries = 5) {
  const tag = label || text;
  try {
    await clickTextWithRetry(text, null, tag);
    return true;
  } catch (e) {
    log(`標準點擊「${tag}」失敗，嘗試替代文字...`, 'warn');
    for (const alt of alternatives) {
      try {
        await clickTextWithRetry(alt, null, alt, maxRetries);
        return true;
      } catch (e2) {}
    }
    return false;
  }
}

async function scanSafetyChecks(safetyChecks, region) {
  for (const warning of safetyChecks) {
    try {
      await verifyTextAbsent(warning, region, warning);
    } catch (e) {
      log(`安全校驗攔截: ${e.message}`, 'error');
      throw e;
    }
  }
  log('所有安全校驗通過，畫面乾淨');
  return true;
}

async function findAndClickCandidates(searchTexts, region, label = null) {
  const tag = label || searchTexts[0];
  for (const text of searchTexts) {
    try {
      const pos = await vision.findTextPosition(text, region);
      if (pos.found) {
        log(`找到「${text}」 @ (${pos.x}, ${pos.y})，點擊中...`);
        await input.click(pos.x, pos.y);
        await input.sleep(POST_CLICK_DELAY);
        return pos;
      }
    } catch (e) {}
  }
  throw new Error(`找不到「${tag}」(已嘗試 ${searchTexts.length} 個候選文字)`);
}

async function waitForScreenChange(previousHash, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const screen = vision.captureScreen();
      if (screen && screen.data) {
        const currentHash = simpleHash(screen.data);
        if (previousHash && hashSimilarity(previousHash, currentHash) < 0.85) return currentHash;
      }
    } catch (e) {}
    await sleep(1000);
  }
  return null;
}

async function dismissAllDialogs(maxCycles = 15) {
  log('清除所有彈窗/對話框...');
  const allTexts = [...POST_MATCH_TEXTS, ...POPUP_TEXTS];
  for (let cycle = 0; cycle < maxCycles; cycle++) {
    let clicked = false;
    for (const text of allTexts) {
      try {
        const pos = await vision.findTextPosition(text);
        if (pos.found) {
          log(`  點擊彈窗: 「${text}」 @ (${pos.x}, ${pos.y})`);
          await input.click(pos.x, pos.y);
          await sleep(800);
          clicked = true;
          break;
        }
      } catch (e) {}
    }
    if (!clicked) {
      if (cycle === 0) log('  無彈窗需要清除');
      else log(`  所有彈窗已清除 (共 ${cycle} 輪)`);
      return true;
    }
    await sleep(500);
  }
  log('  彈窗清除完成 (達到最大輪數)');
  return true;
}

async function selectOperator() {
  log('\n--- 角色選擇 (Operator Selection) ---');

  async function clickOnOperatorCards() {
    const screen = vision.captureScreen();
    if (!screen || !screen.data) return false;
    const w = screen.width || 1920;
    const h = screen.height || 1080;
    const positions = [
      { x: Math.round(w * 0.25), y: Math.round(h * 0.45) },
      { x: Math.round(w * 0.40), y: Math.round(h * 0.45) },
      { x: Math.round(w * 0.55), y: Math.round(h * 0.45) },
      { x: Math.round(w * 0.70), y: Math.round(h * 0.45) },
      { x: Math.round(w * 0.25), y: Math.round(h * 0.60) },
      { x: Math.round(w * 0.40), y: Math.round(h * 0.60) },
      { x: Math.round(w * 0.55), y: Math.round(h * 0.60) },
      { x: Math.round(w * 0.70), y: Math.round(h * 0.60) },
    ];
    for (const pos of positions) {
      await input.click(pos.x, pos.y);
      await sleep(300);
    }
    return true;
  }

  await clickOnOperatorCards();
  await sleep(1000);

  const confirmed = await clickTextAlternative('確認', OPERATOR_CONFIRM_TEXTS, '確認選擇', 8);
  if (confirmed) {
    log('✅ 角色選擇已確認');
    await sleep(2000);
    return true;
  }

  log('未找到確認按鈕，嘗試點擊螢幕中央...', 'warn');
  await input.click(pctX(0.5), pctY(0.5));
  await sleep(2000);
  const retry = await clickTextAlternative('確認', OPERATOR_CONFIRM_TEXTS, '確認選擇 (二次)', 5);
  if (retry) {
    log('✅ 角色選擇已確認 (二次)');
    await sleep(2000);
    return true;
  }

  log('角色選擇階段可能已跳過', 'warn');
  return false;
}

async function handlePostMatch() {
  log('\n--- 結算畫面處理 (Post-Match Results) ---');

  for (let stage = 0; stage < 3; stage++) {
    const waitTime = stage === 0 ? 8000 : stage === 1 ? 15000 : 30000;
    log(`  等待 ${waitTime / 1000} 秒讓結算畫面出現...`);
    await sleep(waitTime);
    await dismissAllDialogs(25);

    const lobbyTexts = ['開始匹配', '戰術撤離', '兵種', '倉庫', '商店', '大廳', '任務'];
    for (const text of lobbyTexts) {
      try {
        const result = await vision.findTextOnScreen(text, null, { fuzzy: true });
        if (result.found) {
          log(`✅ 已返回大廳 (偵測到「${text}」)`);
          await sleep(2000);
          return true;
        }
      } catch (e) {}
    }

    const resultTexts = ['結算', '獎勵', 'Rewards', '排名', 'Result', 'Summary'];
    for (const text of resultTexts) {
      try {
        const r = await vision.findTextOnScreen(text, null, { fuzzy: true });
        if (r.found) {
          log(`  仍在結算畫面 (偵測到「${text}」), 繼續等待...`);
        }
      } catch (e) {}
    }

    log(`  嘗試 Escape 返回 (階段 ${stage + 1}/3)...`, 'warn');
    await input.pressKey('Escape');
    await sleep(2000);
    await dismissAllDialogs(15);
  }

  log('  結算畫面處理完成');
  return true;
}

async function waitForMatchFound() {
  log('\n--- 等待匹配成功 ---');
  const deadline = Date.now() + MATCH_WAIT_TIMEOUT;

  const matchFoundTexts = [
    '已找到匹配', '匹配成功', 'Match Found',
    '接受', 'Accept', '確認',
    '進入', 'Enter',
  ];

  let prevHash = simpleHash(vision.captureScreen()?.data || '');

  while (Date.now() < deadline) {
    try {
      const screen = vision.captureScreen();
      if (screen && screen.data) {
        const currentHash = simpleHash(screen.data);
        const similarity = prevHash ? hashSimilarity(prevHash, currentHash) : 0;

        if (similarity < 0.7) {
          log(`  畫面變化偵測到 (相似度 ${(similarity * 100).toFixed(0)}%)`);

          for (const text of matchFoundTexts) {
            try {
              const result = await vision.findTextOnScreen(text);
              if (result.found) {
                log(`✅ 匹配成功! 偵測到「${text}」, 點擊接受`);
                await input.click(result.x, result.y);
                await sleep(2000);
                return true;
              }
            } catch (e) {}
          }

          const detectResult = await vision.findTextOnScreen('角色', null, { fuzzy: true });
          if (detectResult.found) {
            log('✅ 已進入角色選擇畫面');
            return true;
          }
        }
        prevHash = currentHash;
      }
    } catch (e) {}

    const elapsed = Math.round((Date.now() - (deadline - MATCH_WAIT_TIMEOUT)) / 1000);
    if (elapsed > 0 && elapsed % 30 === 0) log(`  ⏳ 匹配等待中... ${elapsed}s / ${MATCH_WAIT_TIMEOUT / 1000}s`);
    await sleep(2000);
  }

  log('⚠ 匹配等待超時，取消匹配', 'warn');
  try {
    await clickTextWithRetry('取消', null, '取消匹配', 5);
  } catch (e) {
    log('無法取消匹配，嘗試 Escape', 'warn');
    await input.pressKey('Escape');
    await sleep(2000);
  }
  throw new Error(`匹配超時 (${MATCH_WAIT_TIMEOUT / 1000} 秒)`);
}

async function waitForLoading() {
  log('\n--- 等待載入完成 ---');
  const deadline = Date.now() + LOADING_TIMEOUT;
  let loadingDetected = false;
  const loadingTexts = ['載入', 'Loading', '加載', '地圖', 'Map'];

  while (Date.now() < deadline) {
    try {
      const screen = vision.captureScreen();
      if (!screen || !screen.data) { await sleep(2000); continue; }

      if (!loadingDetected) {
        for (const text of loadingTexts) {
          try {
            const result = await vision.findTextOnScreen(text);
            if (result.found) { loadingDetected = true; log(`✅ 載入畫面已偵測 (「${text}」)`); break; }
          } catch (e) {}
        }
      }

      if (loadingDetected) {
        const currentHash = simpleHash(screen.data);
        if (lastScreenHash && hashSimilarity(lastScreenHash, currentHash) > 0.92) {
          log('✅ 載入畫面消失，遊戲已開始');
          await sleep(5000);
          return true;
        }
        lastScreenHash = currentHash;
      }
    } catch (e) {}
    await sleep(3000);
  }

  log('⚠ 載入等待超時', 'warn');
  return false;
}

async function waitForLanding() {
  log('\n--- 等待跳傘/落地 ---');
  const deadline = Date.now() + 90000;
  let stableCount = 0;
  let prevHash = null;

  while (Date.now() < deadline) {
    try {
      const screen = vision.captureScreen();
      if (!screen || !screen.data) { await sleep(2000); continue; }

      // Check for parachute-related text
      const chuteTexts = ['跳傘', 'Parachute', '降落', '空中', '運輸機', 'HALO'];
      for (const text of chuteTexts) {
        try {
          const result = await vision.findTextOnScreen(text, null, { fuzzy: true });
          if (result.found) {
            log(`  跳傘中 (偵測到「${text}」), 等待落地...`);
            prevHash = null;
            stableCount = 0;
            await sleep(3000);
            continue;
          }
        } catch (e) {}
      }

      const currentHash = simpleHash(screen.data);
      if (prevHash !== null) {
        const sim = hashSimilarity(prevHash, currentHash);
        if (sim > 0.92) {
          stableCount++;
          if (stableCount >= 3) {
            log('✅ 畫面穩定, 已落地');
            await sleep(3000);
            return true;
          }
        } else {
          stableCount = 0;
        }
      }
      prevHash = currentHash;
    } catch (e) {}
    await sleep(2000);
  }

  log('⚠ 落地等待超時, 強行繼續', 'warn');
  await sleep(5000);
  return false;
}

async function findAllLootUIElements() {
  const results = [];

  const pickupTriggers = [
    '拾取', '取', 'Loot', 'Take', '撿', '拿',
    '拾取全部', '全部拾取', 'Loot All', '快速拾取',
    '收取', 'Collect', 'Collect All', '全部收取',
  ];

  const seen = new Set();
  for (const term of pickupTriggers) {
    try {
      const textResults = await vision.findAllText(null, { fuzzy: true });
      for (const item of textResults) {
        const textLower = (item.text || '').toLowerCase();
        const termLower = term.toLowerCase();

        const isMatch = textLower.includes(termLower) || termLower.includes(textLower);
        if (!isMatch) continue;

        const key = `${Math.round(item.x / 20)},${Math.round(item.y / 20)}`;
        if (seen.has(key)) continue;
        seen.add(key);

        results.push({
          text: item.text,
          x: item.x,
          y: item.y,
          confidence: item.confidence || 0,
        });
      }
    } catch (e) {}
  }

  return results;
}

async function findAllItemNames() {
  const itemIndicators = [
    'x1', 'x2', 'x3', 'x4', 'x5',
    '普通', '稀有', '精良', '史詩', '傳說',
    'Common', 'Rare', 'Epic', 'Legendary',
    '武器', '裝備', '配件', '彈藥', '醫療',
    'Weapon', 'Armor', 'Attachment', 'Ammo', 'Med',
    '戰術', '道具', '容器', '箱子', '盒',
    'Chest', 'Box', 'Container', '背包', 'Bag',
  ];

  const found = [];
  try {
    const allText = await vision.findAllText(null, { fuzzy: true });
    for (const item of allText) {
      const text = (item.text || '').trim();
      if (!text || text.length < 2) continue;

      const isItem = itemIndicators.some(ind =>
        text.toLowerCase().includes(ind.toLowerCase())
      );

      if (text.startsWith('x') || text.match(/^[xX]\d+$/)) continue;

      if (isItem || text.length >= 3) {
        found.push({ text, x: item.x, y: item.y });
      }
    }
  } catch (e) {}

  return found.filter((item, idx, self) =>
    idx === self.findIndex(i =>
      Math.abs(i.x - item.x) < 30 && Math.abs(i.y - item.y) < 30
    )
  );
}

async function detectAndPickupAll(maxCycles = 5) {
  log('  執行全面拾取掃描...');
  let totalPicked = 0;

  for (let cycle = 0; cycle < maxCycles; cycle++) {
    let pickedAny = false;

    const lootButtons = await findAllLootUIElements();
    if (lootButtons.length > 0) {
      for (const btn of lootButtons) {
        log(`    點擊拾取按鈕: 「${btn.text}」 @ (${btn.x}, ${btn.y})`);
        await input.click(btn.x, btn.y);
        await sleep(300 + Math.random() * 300);
        pickedAny = true;
        totalPicked++;
      }
      await sleep(1000);
      continue;
    }

    const openUiBtn = await scanForSingleText(['全部拾取', '拾取全部', 'Loot All', 'Collect All', '快速拾取', '全部收取']);
    if (openUiBtn) {
      log(`    一鍵拾取: 「${openUiBtn.text}」`);
      await input.click(openUiBtn.x, openUiBtn.y);
      await sleep(1000);
      pickedAny = true;
      totalPicked++;
      continue;
    }

    const itemNames = await findAllItemNames();
    if (itemNames.length > 0) {
      const uiw = _screenW || 1920;
      const uih = _screenH || 1080;
      const lootRegion = { x: Math.round(uiw * 0.45), y: Math.round(uih * 0.15), w: Math.round(uiw * 0.50), h: Math.round(uih * 0.70) };

      for (const item of itemNames) {
        if (item.x < lootRegion.x || item.x > lootRegion.x + lootRegion.w) continue;
        if (item.y < lootRegion.y || item.y > lootRegion.y + lootRegion.h) continue;

        log(`    偵測到物品: 「${item.text}」 @ (${item.x}, ${item.y}), 點擊拾取`);
        await input.click(item.x, item.y + 20);
        await sleep(200 + Math.random() * 300);
        await input.click(item.x, item.y + 20);
        await sleep(300);
        pickedAny = true;
        totalPicked++;
      }
      if (pickedAny) {
        await sleep(1000);
        continue;
      }
    }

    if (!pickedAny) {
      if (cycle === 0) log('    未偵測到可拾取物品');
      else log(`    拾取掃描完成 (${cycle} 輪, 共 ${totalPicked} 次點擊)`);
      return totalPicked;
    }

    await sleep(500);
  }

  log(`    達到最大掃描輪數, 共 ${totalPicked} 次點擊`);
  return totalPicked;
}

async function scanForSingleText(searchTerms) {
  for (const term of searchTerms) {
    try {
      const result = await vision.findTextOnScreen(term, null, { fuzzy: true });
      if (result.found) return { text: term, x: result.x, y: result.y };
    } catch (e) {}
  }
  return null;
}

async function openAndLootContainer() {
  input.pressKey('F');
  await sleep(1000);

  const openTerms = ['開啟', 'Open', '搜', 'Search', '容器', 'Container', '箱子', 'Chest'];
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await scanForSingleText(openTerms);
    if (result) {
      log(`  互動按鈕: 「${result.text}」 @ (${result.x}, ${result.y})`);
      await input.click(result.x, result.y);
      await sleep(800);
      return true;
    }
    await sleep(500);
  }
  return false;
}

async function lootAllFromCurrentUI() {
  let total = 0;

  await sleep(500);

  total += await detectAndPickupAll(5);

  const collectBtn = await scanForSingleText(['全部拾取', '拾取全部', 'Loot All', 'Collect All', '快速拾取', '全部收取']);
  if (collectBtn) {
    log(`  點擊一鍵拾取: 「${collectBtn.text}」`);
    await input.click(collectBtn.x, collectBtn.y);
    await sleep(1500);
    total += 10;
  }

  await sleep(500);

  const retryItems = await findAllItemNames();
  if (retryItems.length > 5) {
    log(`  仍有 ${retryItems.length} 個物品, 再次拾取`);
    total += await detectAndPickupAll(3);
  }

  return total;
}

async function interactAndLoot() {
  const opened = await openAndLootContainer();
  await sleep(500);

  if (opened) {
    const picked = await lootAllFromCurrentUI();
    log(`  本輪拾取操作完成, 點擊 ${picked} 次`);
    return picked > 0;
  }

  const quickLoot = await detectAndPickupAll(3);
  return quickLoot > 0;
}

async function openInventoryAndCollectAll() {
  input.pressKey('Tab');
  await sleep(1500);

  const total = await detectAndPickupAll(4);

  input.pressKey('Tab');
  await sleep(500);
  return total;
}

async function navigateToward(targetX, targetY, durationMs = MOVE_STEP_MS) {
  const screen = vision.captureScreen();
  const w = screen?.width || 1920;
  const h = screen?.height || 1080;
  // Scale input coordinates (designed for 1920x1080) to actual resolution
  const sx = Math.round(targetX / 1920 * w);
  const sy = Math.round(targetY / 1080 * h);
  const cx = w / 2;
  const cy = h / 2;

  const dx = sx - cx;
  const dy = sy - cy;

  if (Math.abs(dx) > 50) {
    input.mouseMoveRelative(Math.round(dx * 0.3), 0);
    await sleep(100);
  }

  if (durationMs > 0) {
    input.keyDown(input.VK.W);
    await sleep(durationMs);
    input.keyUp(input.VK.W);
  }
}

async function lookAround() {
  const angles = [-300, 300, -200, 200, 0];
  for (const angle of angles) {
    input.mouseMoveRelative(angle, Math.round((Math.random() - 0.5) * 100));
    await sleep(400 + Math.random() * 400);
  }
}

async function exploreLootZone(zone) {
  log(`  探索搜刮點: ${zone.display} (風險: ${zone.risk})`);
  const points = zone.points || [];

  for (const point of points) {
    log(`    前往: ${point.label} @ (${point.x}, ${point.y})`);
    await navigateToward(point.x, point.y, 2000 + Math.random() * 2000);
    await sleep(500);

    for (let cycle = 0; cycle < LOOT_SEARCH_CYCLES; cycle++) {
      const didLoot = await interactAndLoot();
      await sleep(INTERACT_COOLDOWN);

      if (didLoot) {
        await input.pressKey('Tab');
        await sleep(1000);
        await detectAndPickupAll(4);
        input.pressKey('Tab');
        await sleep(500);
        break;
      }

      input.mouseMoveRelative(100 + Math.round(Math.random() * 200), Math.round((Math.random() - 0.5) * 150));
      await sleep(500);
    }

    const moreItems = await findAllItemNames();
    if (moreItems.length > 3) {
      log(`    仍有 ${moreItems.length} 個物品在畫面中, 繼續拾取...`);
      await detectAndPickupAll(3);
    }
  }

  await lookAround();
  await sleep(1000);
}

async function sprintAndMove(direction, durationMs) {
  input.keyDown(input.VK.SHIFT);
  await input.moveWASD(direction, durationMs);
  input.keyUp(input.VK.SHIFT);
}

async function randomExplore(durationMs) {
  const start = Date.now();
  while (Date.now() - start < durationMs) {
    const dirs = ['forward', 'forward', 'left', 'right'];
    const dir = dirs[Math.floor(Math.random() * dirs.length)];
    const dur = 1000 + Math.random() * 3000;
    await sprintAndMove(dir, dur);
    input.mouseMoveRelative(Math.round((Math.random() - 0.5) * 400), Math.round((Math.random() - 0.5) * 100));
    await sleep(500);
    await interactAndLoot();
    await sleep(1000);
  }
}

async function navigateToNearestExtraction(extractions, currentX, currentY) {
  if (!extractions || extractions.length === 0) {
    log('  無撤離點資料，隨機移動尋找撤離點', 'warn');
    await randomExplore(30000);
    return;
  }

  const nearest = extractions[0];
  log(`  導航至撤離點: ${nearest.display}`);

  for (let i = 0; i < 5; i++) {
    await navigateToward(960, 1080, 3000 + Math.random() * 3000);
    input.mouseMoveRelative(Math.round((Math.random() - 0.5) * 300), Math.round((Math.random() - 0.5) * 100));
    await sleep(1000);
  }

  log('  嘗試與撤離點互動...');
  for (let attempt = 0; attempt < 10; attempt++) {
    const didLoot = await interactAndLoot();
    await sleep(1500);

    const extractTexts = ['撤離', 'Extract', '逃脫', '撤離點', '互動撤離'];
    for (const text of extractTexts) {
      try {
        const result = await vision.findTextOnScreen(text, null, { fuzzy: true });
        if (result.found) {
          log(`  發現撤離提示「${text}」, 點擊`);
          await input.click(result.x, result.y);
          await sleep(1000);
        }
      } catch (e) {}
    }

    input.mouseMoveRelative(50, 0);
    await sleep(500);

    if (attempt > 0 && attempt % 3 === 0) {
      log(`  繞行尋找撤離點 (嘗試 ${attempt + 1})`);
      input.keyDown(input.VK.A);
      await sleep(2000);
      input.keyUp(input.VK.A);
    }
  }

  log('  撤離操作完成，等待結算...');
}

async function handleDeathOrResult() {
  log('  檢查是否已陣亡或結算...');
  const deathTexts = ['陣亡', '死亡', '淘汰', 'Eliminated', 'KIA', '倒地', '被淘汰'];
  const resultTexts = ['結算', '排名', 'Result', 'Summary', '獎勵', 'Rewards', 'Team Eliminated'];

  for (const texts of [deathTexts, resultTexts]) {
    for (const text of texts) {
      try {
        const result = await vision.findTextOnScreen(text, null, { fuzzy: true });
        if (result.found) {
          log(`  偵測到「${text}」`);
          await handleDeathActions();
          return true;
        }
      } catch (e) {}
    }
  }
  return false;
}

async function handleDeathActions() {
  log('  執行陣亡後處理...');
  const deathButtonTexts = [
    '返回大廳', '回大廳', 'To Lobby', 'Lobby',
    '觀戰', 'Spectate', '觀看',
    '保險回購', '回購', 'Buyback',
    '死亡回放', 'Kill Cam', '回放',
    '繼續', 'Continue', '下一步', 'Next',
    '確認', '確定', 'OK', '關閉',
  ];
  for (let attempt = 0; attempt < 8; attempt++) {
    let clicked = false;
    for (const text of deathButtonTexts) {
      try {
        const result = await vision.findTextOnScreen(text, null, { fuzzy: true });
        if (result.found) {
          log(`    點擊陣亡畫面按鈕: 「${text}」 @ (${result.x}, ${result.y})`);
          await input.click(result.x, result.y);
          await sleep(1500);
          clicked = true;
          break;
        }
      } catch (e) {}
    }
    if (!clicked) {
      log('  陣亡畫面按鈕處理完成');
      return;
    }
    await sleep(1000);
  }
}

async function handleGearScreen() {
  log('\n--- 戰備/準備畫面處理 ---');
  const gearTexts = ['戰備', '準備', 'Ready', '開始行動', '進入', 'Enter', '部署', 'Deploy', '確認', 'OK', '開始'];
  for (let attempt = 0; attempt < 5; attempt++) {
    let clicked = false;
    for (const text of gearTexts) {
      try {
        const result = await vision.findTextOnScreen(text, null, { fuzzy: true });
        if (result.found) {
          log(`  點擊「${text}」 @ (${result.x}, ${result.y})`);
          await input.click(result.x, result.y);
          await sleep(1500);
          clicked = true;
          break;
        }
      } catch (e) {}
    }
    if (!clicked) {
      log('  無戰備畫面需要處理');
      return;
    }
    await sleep(1000);
  }
  log('  戰備畫面處理完成');
}

async function playMatch(lootZones, extractions, strategy) {
  log('\n--- 局內自動操作 (In-Game Gameplay) ---');

  await sleep(5000);

  const isAggressive = strategy.priority === 'max_value';
  const isSafe = strategy.priority === 'safety';
  const maxTime = isAggressive ? 900000 : isSafe ? 300000 : 600000;
  const startTime = Date.now();

  log(`計劃拜訪 ${lootZones.length} 個搜刮點, 最大時間 ${Math.round(maxTime / 60000)} 分鐘`);

  for (let zoneIndex = 0; zoneIndex < lootZones.length; zoneIndex++) {
    if (Date.now() - startTime > maxTime) {
      log(`⏰ 已達最大局內時間, 停止搜刮`);
      break;
    }

    const zone = lootZones[zoneIndex];
    log(`\n  搜刮點 ${zoneIndex + 1}/${lootZones.length}: ${zone.display}`);

    await exploreLootZone(zone);

    const elapsed = Math.round((Date.now() - startTime) / 1000);
    log(`  已花費 ${elapsed}s, 剩餘 ${Math.round((maxTime - (Date.now() - startTime)) / 60000)} 分鐘`);

    if (await handleDeathOrResult()) {
      log('  偵測到陣亡/結算, 結束局內操作');
      return;
    }

    if (zoneIndex < lootZones.length - 1) {
      const travelTime = 3000 + Math.random() * 5000;
      log(`  移動至下一個搜刮點...`);
      input.keyDown(input.VK.W);
      await sleep(travelTime);
      input.keyUp(input.VK.W);
      await sleep(1000);
    }
  }

  log('\n--- 前往撤離點 ---');
  await navigateToNearestExtraction(extractions, 960, 540);
}

let stopRequested = false;
let sessionStats = {
  total_matches: 0,
  successful_matches: 0,
  failed_matches: 0,
  total_play_time: 0,
  start_time: null,
};

function requestStop() {
  stopRequested = true;
  log('⏹ 收到停止請求, 將在當前對局結束後停止循環', 'warn');
}

function resetStopFlag() {
  stopRequested = false;
}

async function ensureInLobby(config) {
  log('確認是否在大廳...');
  const lobbyIndicators = ['開始匹配', '戰術撤離', '兵種', '倉庫', '商店', '任務', '大廳'];
  for (let attempt = 0; attempt < 10; attempt++) {
    const screen = vision.captureScreen();
    if (!screen || screen.width <= 800) {
      log(`  螢幕不可用 (${attempt + 1}/10)`, 'warn');
      await sleep(3000);
      continue;
    }
    for (const text of lobbyIndicators) {
      try {
        const result = await vision.findTextOnScreen(text, null, { fuzzy: true });
        if (result.found) {
          log(`✅ 已確認在大廳 (偵測到「${text}」)`);
          await dismissAllDialogs(5);
          return true;
        }
      } catch (e) {}
    }
    log(`  等待大廳畫面... (${attempt + 1}/10)`);
    await sleep(3000);
  }

  log('⚠ 無法確認大廳狀態, 嘗試 Escape 返回', 'warn');
  for (let i = 0; i < 3; i++) {
    await input.pressKey('Escape');
    await sleep(2000);
    await dismissAllDialogs(5);
    for (const text of lobbyIndicators) {
      try {
        const result = await vision.findTextOnScreen(text, null, { fuzzy: true });
        if (result.found) {
          log(`✅ Escape 後返回大廳`);
          return true;
        }
      } catch (e) {}
    }
  }
  return false;
}

async function recoverFromError(config) {
  log('\n--- 錯誤恢復程序 ---', 'warn');
  await dismissAllDialogs(10);
  for (let i = 0; i < 5; i++) {
    await input.pressKey('Escape');
    await sleep(1500);
  }
  const inLobby = await ensureInLobby(config);
  if (inLobby) {
    log('✅ 錯誤恢復成功, 已返回大廳');
    return true;
  }
  log('⚠ 錯誤恢復: 嘗試重新啟動遊戲程序', 'warn');
  try {
    const { killProcesses } = require('../process');
    killProcesses();
    log('遊戲程序已終止, 等待重新就緒...');
    await sleep(5000);

    if (config.launcher_path) {
      log(`啟動遊戲: ${config.launcher_path}`, 'warn');
      try {
        const { launch } = require('../launcher');
        await launch(config.launcher_path, config.launcher_args || [], 120000);
        log('遊戲已重新啟動，等待就緒...');
        await sleep(30000);
      } catch (launchErr) {
        log(`啟動遊戲失敗: ${launchErr.message}`, 'error');
      }
    } else {
      log('無啟動器路徑，跳過自動重啟', 'warn');
    }
  } catch (e) {
    log(`終止程序失敗: ${e.message}`, 'error');
  }
  return false;
}

async function checkGameAlive() {
  try {
    const { detectGameHealth } = require('../screenshot');
    const health = await detectGameHealth();
    if (!health.process_alive) {
      log('⚠ 遊戲程序已終止', 'warn');
      return false;
    }
    return true;
  } catch (e) {
    const screen = vision.captureScreen();
    return screen && screen.width > 800;
  }
}

async function run(config = {}) {
  const mapTarget = config.map || 'zero_dam';
  const difficultyTarget = config.difficulty || '普通模式';
  const lootStrategy = config.loot_strategy || 'speed';
  const maxRisk = config.max_risk || 'medium';

  const mapInfo = maps.getMap(mapTarget);
  if (!mapInfo) throw new Error(`未知地圖: ${mapTarget}`);

  const diffInfo = maps.getDifficultyInfo(mapTarget, difficultyTarget);
  const lootZones = maps.getLootZones(mapTarget, lootStrategy, maxRisk);
  const extractions = maps.getExtractions(mapTarget);
  const strategy = maps.LOOT_STRATEGIES[lootStrategy] || maps.LOOT_STRATEGIES.speed;

  matchCount++;
  const antiStuck = config.anti_stuck_enabled !== false;

  log('');
  log('╔══════════════════════════════════════════════╗');
  log(`║  第 ${String(matchCount).padStart(3)} 局  |  ${mapInfo.display}  |  ${difficultyTarget.padEnd(8)}  ║`);
  log(`║  ${strategy.display.padEnd(14)} | ${lootZones.length} 個搜刮點                 ║`);
  log('╚══════════════════════════════════════════════╝');

  log('\n--- Phase 1: 等待遊戲就緒 ---');
  await waitForGameReady(config.gameReadyTimeout || 90000);
  await input.sleep(3000);

  if (antiStuck) {
    startStuckDetection(null);
  }

  const matchStartTime = Date.now();

  try {
    log('\n--- Phase 2: 清除殘留彈窗 ---');
    await dismissAllDialogs(10);

    // Maintenance detection after dialog dismiss
    for (const mt of MAINTENANCE_DETECT_TEXTS) {
      try {
        const maintCheck = await vision.findTextOnScreen(mt, null, { fuzzy: true });
        if (maintCheck.found) {
          throw new Error(`伺服器維護中 (偵測到「${mt}」)`);
        }
      } catch (e) {
        if (e.message.includes('伺服器維護中')) throw e;
      }
    }

    log('\n--- Phase 3: 選擇模式 (戰術撤離) ---');
    const modeFound = await clickTextAlternative('戰術撤離', ['戰術', '撤離', 'Tactical', '全面戰場'], '模式選擇', MAX_RETRY);
    if (!modeFound) log('無法選擇模式，可能已在正確畫面', 'warn');
    await input.sleep(2000);

    log('\n--- Phase 4: 地圖選擇 ---');
    const mapFound = await clickTextAlternative(mapInfo.display, mapInfo.alternatives, mapInfo.display);
    if (!mapFound) throw new Error(`無法找到地圖「${mapInfo.display}」(已嘗試所有替代方案)`);
    await input.sleep(2000);

    log('\n--- Phase 5: 難度選擇 ---');
    const diffRgn = sc(300, 200);
    const region = { x: diffRgn.x, y: diffRgn.y, w: Math.round(650 / 1920 * _screenW), h: Math.round(400 / 1080 * _screenH) };
    if (diffInfo && diffInfo.forbidden) {
      throw new Error(`安全中斷：${difficultyTarget} 已被管理員禁用`);
    }
    for (const forbiddenDiff of Object.values(mapInfo.difficulties).filter(d => d.forbidden)) {
      const check = await findTextFlexible(forbiddenDiff.display, { region, maxRetries: 3 });
      if (check.found) throw new Error(`安全中斷：偵測到禁用難度「${forbiddenDiff.display}」`);
    }
    try {
      const diffTexts = diffInfo ? diffInfo.ocr_text : [difficultyTarget];
      await findAndClickCandidates(diffTexts, region, difficultyTarget);
      log(`難度選擇完成: ${difficultyTarget}`);
    } catch (e) {
      log(`無法直接點擊「${difficultyTarget}」，嘗試模糊點擊...`, 'warn');
      const candidates = await vision.findAllText(region);
      const match = candidates.find(c =>
        difficultyTarget.includes(c.text) || c.text.includes(difficultyTarget) ||
        c.text.includes('普通') || c.text.includes('Normal'));
      if (match) {
        log(`模糊匹配找到: "${match.text}" @ (${match.x},${match.y})`);
        await input.click(match.x, match.y);
        await input.sleep(POST_CLICK_DELAY);
      } else {
        log(`無法找到難度選項，嘗試區域中心點擊...`, 'warn');
        await input.click(region.x + region.w / 2, region.y + region.h / 2);
        await input.sleep(1000);
      }
    }
    await input.sleep(1500);

    log('\n--- Phase 6: 安全反向校驗 ---');
    const { x: scX, y: scY } = sc(0, 0);
    await scanSafetyChecks(mapInfo.safety_checks, { x: scX, y: scY, w: _screenW, h: _screenH });

    let matchRetries = 0;
    while (matchRetries < MATCH_RETRY_LIMIT) {
      try {
        log(`\n--- Phase 7: 開始匹配 (嘗試 ${matchRetries + 1}/${MATCH_RETRY_LIMIT}) ---`);
        try {
          await clickTextWithRetry(mapInfo.start_button, null, '開始匹配');
        } catch (e) {
          log(`無法直接找到「開始匹配」，嘗試二次確認...`, 'warn');
          await input.sleep(3000);
          try {
            await clickTextWithRetry(mapInfo.start_button, null, '開始匹配', 8);
          } catch (e2) {
            log(`最終嘗試: 點擊螢幕中央...`, 'warn');
            await input.click(pctX(0.5), pctY(0.5));
            await input.sleep(2000);
            try {
              await findAndClickCandidates(['匹配', '開始', 'Join'], null, '匹配');
            } catch (e3) {
              throw new Error(`無法完成匹配 (所有嘗試均失敗)`);
            }
          }
        }

        if (config.random_idle_enabled && matchCount > 0) {
          const shortWait = 30 + Math.floor(Math.random() * 90);
          log(`匹配中，等待 ${shortWait} 秒模擬真人操作...`);
          await sleep(shortWait * 1000);
        }

        await waitForMatchFound();
        await selectOperator();
        await handleGearScreen();
        await waitForLoading();
        await waitForLanding();
        await playMatch(lootZones, extractions, strategy);
        await handlePostMatch();
        await dismissAllDialogs(10);

        // Match completed successfully
        break;
      } catch (matchErr) {
        matchRetries++;
        log(`⚠ 匹配/局內階段失敗 (${matchRetries}/${MATCH_RETRY_LIMIT}): ${matchErr.message}`, 'warn');
        await dismissAllDialogs(15);
        if (matchRetries >= MATCH_RETRY_LIMIT) {
          throw new Error(`匹配/局內連續失敗 ${MATCH_RETRY_LIMIT} 次: ${matchErr.message}`);
        }
        log('重新嘗試匹配...');
        await input.sleep(3000);
      }
    }

    const matchDuration = Math.round((Date.now() - matchStartTime) / 1000);

    sessionStats.total_matches++;
    sessionStats.successful_matches++;
    sessionStats.total_play_time += matchDuration;

    return {
      success: true,
      map: mapInfo.display,
      difficulty: difficultyTarget,
      loot_strategy: strategy.display,
      match_count: matchCount,
      duration_sec: matchDuration,
      session: { ...sessionStats },
    };
  } finally {
    stopStuckDetection();
  }
}

async function main(config = {}) {
  const maxMatches = config.max_matches || 0;
  const maxRuntimeMin = config.max_runtime_min || 0;

  stopRequested = false;
  sessionStats = {
    total_matches: 0,
    successful_matches: 0,
    failed_matches: 0,
    total_play_time: 0,
    start_time: new Date().toISOString(),
  };

  log('');
  log('╔══════════════════════════════════════════════════════╗');
  log('║       Delta Force 自動化循環 v3.0 啟動              ║');
  log('╠══════════════════════════════════════════════════════╣');
  log(`║  地圖: ${(config.map || 'zero_dam').padEnd(20)}                ║`);
  log(`║  難度: ${(config.difficulty || '普通模式').padEnd(20)}            ║`);
  log(`║  策略: ${(config.loot_strategy || 'speed').padEnd(20)}           ║`);
  log(`║  最大對局: ${(maxMatches > 0 ? maxMatches + ' 局' : '無限制').padEnd(14)}         ║`);
  log(`║  最長運行: ${(maxRuntimeMin > 0 ? maxRuntimeMin + ' 分鐘' : '無限制').padEnd(14)}       ║`);
  log('╚══════════════════════════════════════════════════════╝');
  log('');

  let consecutiveErrors = 0;
  const maxConsecutiveErrors = 5;
  const startTime = Date.now();

  while (!stopRequested) {
    if (maxMatches > 0 && sessionStats.total_matches >= maxMatches) {
      log(`✅ 已達到最大對局數 (${maxMatches} 局), 停止循環`);
      break;
    }

    if (maxRuntimeMin > 0) {
      const elapsedMin = (Date.now() - startTime) / 60000;
      if (elapsedMin >= maxRuntimeMin) {
        log(`✅ 已達到最大運行時間 (${maxRuntimeMin} 分鐘), 停止循環`);
        break;
      }
    }

    const alive = await checkGameAlive();
    if (!alive) {
      log('⚠ 遊戲程序未運行, 嘗試自動重啟...', 'warn');
      const recovered = await recoverFromError(config);
      if (!recovered) {
        consecutiveErrors++;
        if (consecutiveErrors >= maxConsecutiveErrors) {
          log('❌ 連續錯誤次數過多, 停止循環', 'error');
          break;
        }
      } else {
        consecutiveErrors = 0;
      }
      continue;
    }

    // Maintenance detection in main loop
    let maintFound = false;
    for (const mt of MAINTENANCE_DETECT_TEXTS) {
      try {
        const maintScreen = await vision.findTextOnScreen(mt, null, { fuzzy: true });
        if (maintScreen.found) {
          log(`⚠ 偵測到維護畫面 (「${mt}」), 等待 120 秒後重試`, 'warn');
          consecutiveErrors = 0;
          await sleep(120000);
          maintFound = true;
          break;
        }
      } catch (e) {}
    }
    if (maintFound) continue;

    const inLobby = await ensureInLobby(config);
    if (!inLobby) {
      log('⚠ 不在大廳, 嘗試恢復...', 'warn');
      const recovered = await recoverFromError(config);
      if (!recovered) {
        consecutiveErrors++;
        if (consecutiveErrors >= maxConsecutiveErrors) {
          log('❌ 無法恢復大廳狀態, 停止循環', 'error');
          break;
        }
        await sleep(10000);
        continue;
      }
    }

    consecutiveErrors = 0;

    try {
      const result = await run(config);
      log(`✅ 第 ${result.match_count} 局完成 (${result.duration_sec}s)`);

      if (config.random_idle_enabled) {
        await performRandomIdle(config);
      }
    } catch (err) {
      sessionStats.total_matches++;
      sessionStats.failed_matches++;
      log(`❌ 第 ${matchCount} 局失敗: ${err.message}`, 'error');

      const isMaintenance = MAINTENANCE_DETECT_TEXTS.some(mt => err.message.includes(mt));
      if (isMaintenance) {
        log('⚠ 偵測到維護/伺服器問題, 暫停 120 秒後重試', 'warn');
        consecutiveErrors = 0;
        stopStuckDetection();
        await dismissAllDialogs(10);
        await sleep(120000);
        continue;
      }

      consecutiveErrors++;
      stopStuckDetection();

      const skipRecovery = err.message.includes('安全校驗失敗') || err.message.includes('安全中斷');
      if (skipRecovery) {
        log('⚠ 安全事件, 暫停循環 60 秒', 'error');
        await sleep(60000);
        consecutiveErrors = 0;
      }

      if (consecutiveErrors >= maxConsecutiveErrors) {
        log(`❌ 連續 ${maxConsecutiveErrors} 次錯誤, 停止循環`, 'error');
        break;
      }

      const recovered = await recoverFromError(config);
      if (!recovered) {
        log('⚠ 無法恢復, 等待 30 秒後重試...', 'warn');
        await sleep(30000);
      }
    }

    if (stopRequested) break;

    const remainingMatches = maxMatches > 0 ? maxMatches - sessionStats.total_matches : -1;
    const elapsedMin = Math.round((Date.now() - startTime) / 60000);
    const remainingMin = maxRuntimeMin > 0 ? maxRuntimeMin - elapsedMin : -1;
    const rate = elapsedMin > 0 ? Math.round(sessionStats.total_matches / elapsedMin * 60) : 0;

    log('');
    log(`📊 目前進度: ${sessionStats.total_matches} 局完成 | ${sessionStats.successful_matches} 成功 | ${sessionStats.failed_matches} 失敗 | ${elapsedMin} 分鐘運行 | ${rate} 局/小時`);
    if (remainingMatches > 0) log(`   剩餘: ${remainingMatches} 局`);
    if (remainingMin > 0) log(`   剩餘時間: ${remainingMin} 分鐘`);

    vision.cleanup();
  }

  const totalElapsed = Math.round((Date.now() - startTime) / 1000);
  const finalRate = totalElapsed > 0 ? Math.round(sessionStats.total_matches / totalElapsed * 3600) : 0;

  log('');
  log('╔══════════════════════════════════════════════╗');
  log('║           循環已結束                         ║');
  log('╠══════════════════════════════════════════════╣');
  log(`║  總對局: ${String(sessionStats.total_matches).padStart(4)}                    ║`);
  log(`║  成功:   ${String(sessionStats.successful_matches).padStart(4)}                    ║`);
  log(`║  失敗:   ${String(sessionStats.failed_matches).padStart(4)}                    ║`);
  log(`║  運行時間: ${String(Math.round(totalElapsed / 60)).padStart(4)} 分鐘               ║`);
  log(`║  效率:   ${String(finalRate).padStart(4)} 局/小時               ║`);
  log('╚══════════════════════════════════════════════╝');

  vision.cleanup();
  stopStuckDetection();

  return {
    success: sessionStats.successful_matches > 0,
    session: sessionStats,
    total_elapsed_sec: totalElapsed,
    matches_per_hour: finalRate,
  };
}

const MATCH_FLOW = {
  MODE_SELECTION: { text: '戰術撤離', alternatives: ['戰術', '撤離', 'Tactical'] },
  MAP_SELECTION: { maps: maps.MAPS },
  DIFFICULTY_SELECTION: {
    allowed: maps.getAllowedDifficulties('zero_dam'),
    forbidden: ['機密模式', '絕密模式'],
  },
  SAFETY_CHECKS: maps.MAPS.zero_dam.safety_checks,
  START_BUTTON: '開始匹配',
};

module.exports = { main, setLogCallback, run, requestStop, resetStopFlag, MATCH_FLOW, maps };
