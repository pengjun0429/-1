const MAPS = {
  zero_dam: {
    display: '零號大壩',
    internal: 'zero_dam',
    alternatives: ['零號', '大壩', 'Zero Dam'],
    region: '北部山區',
    difficulties: {
      '普通模式': { display: '普通模式', forbidden: false, min_level: 1, ocr_text: ['普通', 'Normal'] },
      '機密模式': { display: '機密模式', forbidden: true, min_level: 20, ocr_text: ['機密', 'Secure'] },
      '絕密模式': { display: '絕密模式', forbidden: true, min_level: 30, ocr_text: ['絕密', 'Top Secret'] },
    },
    missions: [
      { id: 'tactical_evac', display: '戰術撤離', ocr_text: ['戰術撤離', '戰術', '撤離', 'Tactical'] },
      { id: 'boss_hunt', display: '首領獵殺', ocr_text: ['首領獵殺', '首領', 'Boss'] },
      { id: 'data_scan', display: '資料掃描', ocr_text: ['資料掃描', '掃描', 'Data Scan'] },
    ],
    loot_zones: [
      { id: 'substation', display: '變電站', risk: 'low', points: [{ x: 520, y: 380, label: '伺服器房' }, { x: 490, y: 420, label: '武器箱' }] },
      { id: 'cement_plant', display: '水泥廠', risk: 'medium', points: [{ x: 650, y: 300, label: '主廠房' }, { x: 680, y: 350, label: '辦公室' }] },
      { id: 'dam', display: '大壩主體', risk: 'high', points: [{ x: 780, y: 250, label: '控制室' }, { x: 750, y: 290, label: '補給箱' }] },
      { id: 'village', display: '村莊', risk: 'low', points: [{ x: 400, y: 480, label: '民房' }] },
      { id: 'cave', display: '洞穴', risk: 'medium', points: [{ x: 600, y: 450, label: '隱藏儲藏室' }] },
    ],
    extractions: [
      { id: 'ext_main', display: '主要撤離點', ocr_text: ['主要撤離', '撤離點'] },
      { id: 'ext_emergency', display: '緊急撤離', ocr_text: ['緊急撤離', '緊急'] },
    ],
    safety_checks: ['門檻限制警告', '身價不足', '條件不足', '無法匹配'],
    start_button: '開始匹配',
  },
  long_zone: {
    display: '長弓溪谷',
    internal: 'long_zone',
    alternatives: ['長弓', '溪谷', 'Long Zone', '長弓溪谷'],
    region: '南部濕地',
    difficulties: {
      '普通模式': { display: '普通模式', forbidden: false, min_level: 1, ocr_text: ['普通', 'Normal'] },
      '機密模式': { display: '機密模式', forbidden: true, min_level: 20, ocr_text: ['機密', 'Secure'] },
      '絕密模式': { display: '絕密模式', forbidden: true, min_level: 30, ocr_text: ['絕密', 'Top Secret'] },
    },
    missions: [
      { id: 'tactical_evac', display: '戰術撤離', ocr_text: ['戰術撤離', '戰術', '撤離', 'Tactical'] },
      { id: 'supply_dispatch', display: '補給派遣', ocr_text: ['補給派遣', '補給', 'Supply'] },
    ],
    loot_zones: [
      { id: 'stream_village', display: '溪谷村落', risk: 'low', points: [{ x: 420, y: 350, label: '倉庫' }, { x: 450, y: 390, label: '小屋' }] },
      { id: 'warehouse', display: '大型倉庫', risk: 'medium', points: [{ x: 580, y: 280, label: '貨架區' }, { x: 550, y: 320, label: '管理室' }] },
      { id: 'bridge', display: '橋樑據點', risk: 'high', points: [{ x: 700, y: 220, label: '檢查站' }] },
    ],
    extractions: [
      { id: 'ext_main', display: '主要撤離點', ocr_text: ['主要撤離', '撤離點'] },
      { id: 'ext_boat', display: '船隻撤離', ocr_text: ['船隻撤離', '船隻', 'Boat'] },
    ],
    safety_checks: ['門檻限制警告', '身價不足', '條件不足', '無法匹配'],
    start_button: '開始匹配',
  },
};

const DIFFICULTY_ORDER = ['普通模式', '機密模式', '絕密模式'];
const LOOT_STRATEGIES = {
  speed: { display: '速刷撤離', description: '快速搜刮後撤離，追求效率', priority: 'value_per_second', min_value: 10000 },
  safe: { display: '穩健搜索', description: '安全優先，避開高風險區', priority: 'safety', min_value: 5000 },
  aggressive: { display: '激進搜刮', description: '高風險高回報，直衝高價值區', priority: 'max_value', min_value: 0 },
  mission: { display: '任務優先', description: '以完成任務為首要目標', priority: 'mission', min_value: 0 },
};

function getMap(mapId) {
  return MAPS[mapId] || null;
}

function getMapList() {
  return Object.entries(MAPS).map(([id, m]) => ({
    id,
    display: m.display,
    region: m.region,
    difficulties: Object.keys(m.difficulties),
    loot_zones: m.loot_zones.map(z => z.display),
  }));
}

function getDifficultyInfo(mapId, difficulty) {
  const map = MAPS[mapId];
  if (!map) return null;
  return map.difficulties[difficulty] || null;
}

function isDifficultyAllowed(mapId, difficulty) {
  const info = getDifficultyInfo(mapId, difficulty);
  return info ? !info.forbidden : false;
}

function getAllowedDifficulties(mapId) {
  const map = MAPS[mapId];
  if (!map) return [];
  return DIFFICULTY_ORDER.filter(d => map.difficulties[d] && !map.difficulties[d].forbidden);
}

function getMission(mapId, missionId) {
  const map = MAPS[mapId];
  if (!map) return null;
  return map.missions.find(m => m.id === missionId) || null;
}

function getDefaultMission(mapId) {
  const map = MAPS[mapId];
  if (!map) return null;
  return map.missions[0] || null;
}

function getLootZones(mapId, strategy, maxRisk = 'high') {
  const map = MAPS[mapId];
  if (!map) return [];
  const riskLevels = { low: 0, medium: 1, high: 2 };
  const maxLevel = riskLevels[maxRisk] || 2;
  let zones = map.loot_zones.filter(z => riskLevels[z.risk] <= maxLevel);
  if (strategy === 'safe') zones = zones.filter(z => riskLevels[z.risk] <= 1);
  if (strategy === 'aggressive') return map.loot_zones;
  return zones;
}

function getExtractions(mapId) {
  const map = MAPS[mapId];
  if (!map) return [];
  return map.extractions;
}

module.exports = {
  MAPS,
  DIFFICULTY_ORDER,
  LOOT_STRATEGIES,
  getMap,
  getMapList,
  getDifficultyInfo,
  isDifficultyAllowed,
  getAllowedDifficulties,
  getMission,
  getDefaultMission,
  getLootZones,
  getExtractions,
};
