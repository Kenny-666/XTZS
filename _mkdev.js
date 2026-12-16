// 生成《仙途追杀》调试版：同步共享规则并从正式版生成 DEV 页面
const fs = require('fs');
const SRC = './仙途追杀.html';
const OUT = './仙途追杀-调试版.html';

function replaceOnce(text, marker, value){
  if(text.split(marker).length !== 2) throw new Error('Missing or duplicate marker: ' + marker);
  return text.replace(marker, () => value);
}

const dev = `
/* ================= 调试版面板（仅本文件，正式版没有） ================= */
(function(){
  const D = { open:false, god:false, autoPick:true };

  /* ---------- 样式 ---------- */
  const css = document.createElement('style');
  css.textContent = [
    '#devBtn{position:fixed;right:10px;bottom:10px;z-index:90;width:50px;height:50px;border-radius:50%;',
      'background:rgba(220,38,38,.85);border:2px solid #fca5a5;color:#fff;font-family:inherit;font-size:12px;',
      'font-weight:800;letter-spacing:1px;box-shadow:0 6px 20px rgba(0,0,0,.55);}',
    '#devBtn.on{background:rgba(30,36,46,.92);border-color:#6b7280;color:#9ca3af;}',
    '#devPanel{position:fixed;left:0;right:0;bottom:0;z-index:91;max-height:78vh;overflow-y:auto;',
      'background:rgba(9,12,18,.975);border-top:2px solid #dc2626;padding:10px 10px 18px;display:none;',
      'color:#e8edf3;font-family:inherit;touch-action:pan-y;overscroll-behavior:contain;}',
    '#devPanel.on{display:block;}',
    '#devPanel .dv-h{display:flex;justify-content:space-between;align-items:center;font-size:12px;',
      'letter-spacing:1px;color:#fca5a5;margin-bottom:6px;}',
    '#devPanel .dv-h span:last-child{border:1px solid #3a4453;border-radius:8px;padding:3px 10px;color:#cbd5e1;}',
    '#devPanel .dv-lab{font-size:10px;color:#7c8899;margin:9px 0 5px;letter-spacing:.5px;}',
    '#devPanel .dv-g{display:grid;gap:6px;}',
    '#devPanel .s5{grid-template-columns:repeat(5,1fr);}',
    '#devPanel .s4{grid-template-columns:repeat(4,1fr);}',
    '#devPanel .s3{grid-template-columns:repeat(3,1fr);}',
    '#devPanel .dv-b{padding:11px 2px;border-radius:9px;border:1px solid #2c3546;background:#1a2130;',
      'color:#e8edf3;font-family:inherit;font-size:14px;font-weight:700;line-height:1.25;}',
    '#devPanel .dv-b:active{background:#2b3746;}',
    '#devPanel .dv-b.boss{background:#3a1414;border-color:#dc2626;color:#fca5a5;}',
    '#devPanel .dv-b.cur{box-shadow:inset 0 0 0 2px #fbbf24;}',
    '#devPanel .dv-b.act{background:#14532d;border-color:#22c55e;color:#bbf7d0;}',
    '#devPanel .dv-b.pre{background:#16243a;border-color:#3b82f6;color:#bfdbfe;font-size:12px;font-weight:700;}',
    '#devPanel .dv-i{font-size:10px;color:#8b98a8;line-height:1.7;margin-top:9px;font-variant-numeric:tabular-nums;}'
  ].join('');
  document.head.appendChild(css);

  /* ---------- DOM ---------- */
  const btn = document.createElement('button');
  btn.id = 'devBtn';
  btn.textContent = 'DEV';
  (document.getElementById('stage')||document.body).appendChild(btn);

  const pn = document.createElement('div');
  pn.id = 'devPanel';
  pn.innerHTML =
    '<div class="dv-h"><span>调试面板 · 仙途追杀</span><span id="dvClose">收起</span></div>' +
    '<div class="dv-lab">一键速测：新开一局 → 按关卡给起手强度 → 直接站到长老面前</div>' +
    '<div class="dv-g s3" id="dvPreset"></div>' +
    '<div class="dv-lab">跳关（红色 = 长老关，点一下直接进图）</div>' +
    '<div class="dv-g s5" id="dvStages"></div>' +
    '<div class="dv-lab">手动升级：升完停下来，卡自己点（不自动选）</div>' +
    '<div class="dv-g s4" id="dvLv"></div>' +
    '<div class="dv-lab">功法层数：点一次 +1 层，随便叠着测搭配</div>' +
    '<div class="dv-g s5" id="dvWp"></div>' +
    '<div class="dv-lab">功法快测：重置功法 / 清突破记录 / 立刻触发突破</div>' +
    '<div class="dv-g s3" id="dvMix"></div>' +
    '<div class="dv-lab">工具</div>' +
    '<div class="dv-g s4" id="dvTools"></div>' +
    '<div class="dv-i" id="dvInfo"></div>';
  (document.getElementById('stage')||document.body).appendChild(pn);

  const $ = function(id){ return document.getElementById(id); };
  function mkBtn(parent, html, cls, fn){
    const b = document.createElement('button');
    b.className = 'dv-b' + (cls ? ' ' + cls : '');
    b.innerHTML = html;
    b.addEventListener('click', function(){ fn(b); });
    parent.appendChild(b);
    return b;
  }
  function openPanel(v){
    D.open = v;
    pn.classList.toggle('on', v);
    btn.classList.toggle('on', v);
    if(v){ refresh(); refreshWp(); refreshMix(); }
  }

  /* ---------- 核心操作 ---------- */
  function closeOv(){
    hideAllOverlays();
    if(G.state !== 'dead' && G.state !== 'win') G.state = 'playing';
  }

  // 升 n 级并按正常流程各抽一次三选一（随机选，模拟真人成长）
  function levelAndPick(n){
    for(let i = 0; i < n; i++){
      const p = G.player;
      if(p.level >= CFG.maxLevel) break;
      p.level++;
      p.xpNeed = xpNeedOf(p.level);
      p.hp = Math.min(p.maxHp, p.hp + 8);
      G.state = 'playing';
      G.pendingLevels++;
      openUpgradeFromButton();
      if(!pendingCards.length) break;
      pickCard(pendingCards[Math.floor(Math.random() * pendingCards.length)]);
    }
    closeOv();
    syncHud();
  }

  function jump(st){
    st = Math.max(1, Math.min(CFG.stageCount, st));
    if(!G.player || G.state === 'dead' || G.state === 'win') startRun();
    G.stage = st;
    startStage();
    syncHud();
    closeOv();
    refresh();
  }

  // 直接落到殿前广场，长老就在眼前
  function warpToBoss(){
    if(!G.boss) return;
    const p = G.player;
    p.x = G.boss.x - 170;
    p.y = G.boss.y;
    p.inv = 1.0;
    G.lastPX = p.x;
    G.cam.x = clampCam(p.x - (vw / scale) * CAM_FRAC, W - vw / scale, 0);
    G.cam.y = clampCam(p.y - vh / (2 * scale), H - vh / scale, 0);
  }

  function preset(st, n){
    startRun();
    closeOv();
    levelAndPick(n);
    jump(st);
    if(isBossStage(st)){
      G.stageTime = stageSeconds();
      G.bossSpawned = true;
      spawnBoss();
      warpToBoss();
    }
    openPanel(false);
    banner('调试 · 第 ' + st + ' 关 · 起手 ' + n + ' 级');
  }

  /* ---------- 手动升级（自己点卡） ---------- */
  const WNAME = { thunder:'雷', talisman:'火', frost:'冰', qi:'罡', sword:'剑' };
  const WFULL = { thunder:'紫雷诀', talisman:'赤阳符', frost:'玄冰诀', qi:'罡气阵', sword:'飞剑' };

  function stopAuto(){
    if(D.autoPick){
      D.autoPick = false;
      autoBtn.textContent = '自动选卡：关';
      autoBtn.classList.remove('act');
    }
  }

  // 只涨等级、攒待升级次数，然后弹一次卡并停住等玩家自己点
  function levelManual(n){
    if(G.state === 'pick' || G.state === 'menu'){ banner('先在开局界面选一门起手功法'); return; }
    stopAuto();
    const p = G.player;
    let up = 0;
    for(let i = 0; i < n; i++){
      if(p.level >= CFG.maxLevel) break;
      p.level++; p.xpNeed = xpNeedOf(p.level);
      p.hp = Math.min(p.maxHp, p.hp + 12);
      G.pendingLevels++; up++;
    }
    if(G.state !== 'levelup'){
      if(G.state !== 'playing') G.state = 'playing';
      openUpgradeFromButton();
    }
    syncHud(); refreshWp(); refreshMix(); refresh();
    if(up) banner('修为 +' + up + ' · 现在选卡');
    else banner('已经满级了');
  }

  function reroll(){
    if(G.state !== 'levelup'){ banner('现在没有待选卡'); return; }
    openLevelUp(levelSource);
  }

  function closePick(){
    if(G.state !== 'levelup') return;
    pendingCards = [];
    finishLevelUp(levelSource === 'battle');
  }

  function addWp(id){
    const p = G.player;
    p.weapons[id] = (p.weapons[id] || 0) + 1;
    if(!p.focus || !p.weapons[p.focus]) p.focus = id;
    syncHud(); refreshWp(); refreshMix(); refresh();
    banner(WFULL[id] + ' → ' + p.weapons[id] + ' 层');
  }

  function resetWp(){
    const p = G.player;
    const order = ['thunder','talisman','frost','qi','sword'];
    const keep = p.focus || 'sword';
    for(const id of order){ if(id !== keep) delete p.weapons[id]; }
    p.weapons[keep] = 1;
    banner('功法重置：只剩 ' + WFULL[keep]);
    syncHud(); refreshWp(); refreshMix(); refresh();
  }

  function allWpPlus(n){
    const p = G.player;
    for(const id of ['thunder','talisman','frost','qi','sword']){
      if(!p.weapons[id] && n <= 0) continue;
      p.weapons[id] = Math.min(99, (p.weapons[id] || 0) + n);
    }
    banner('全门 +' + n + ' 层');
    syncHud(); refreshWp(); refreshMix(); refresh();
  }

  function clearBreak(){
    const p = G.player;
    p.br = { small:{}, big:{}, full:{}, dao:{}, final:{} };
    syncHud(); refreshMix(); refresh();
    banner('突破记录已清空');
  }

  function forceBreak(){
    stopAuto();
    if(G.state !== 'playing' && G.state !== 'levelup') G.state = 'playing';
    G.pendingLevels++;
    if(G.state === 'playing') openUpgradeFromButton();
    syncHud(); refresh();
  }

  function clearMobs(){
    for(let i = G.zombies.length - 1; i >= 0; i--){
      if(G.zombies[i].boss) continue;
      G.zombies.splice(i, 1);
    }
  }

  /* ---------- 预设 ---------- */
  const pb = $('dvPreset');
  mkBtn(pb, '第 2 关<br>起手 7 级', 'pre', function(){ preset(2, 7); });
  mkBtn(pb, '第 4 关<br>起手 15 级', 'pre', function(){ preset(4, 15); });
  mkBtn(pb, '第 6 关<br>起手 22 级', 'pre', function(){ preset(6, 22); });

  /* ---------- 关卡格 ---------- */
  const sg = $('dvStages');
  for(let s = 1; s <= CFG.stageCount; s++){
    const b = mkBtn(sg, String(s), (s % CFG.bossEvery === 0 ? 'boss' : ''), function(){ jump(s); openPanel(false); });
    b.dataset.stage = String(s);
  }
  function markStage(){
    const cur = G.stage || 1;
    for(let i = 0; i < sg.children.length; i++){
      const b = sg.children[i];
      b.classList.toggle('cur', Number(b.dataset.stage) === cur);
    }
  }

  /* ---------- 手动升级组 ---------- */
  const lvBox = $('dvLv');
  mkBtn(lvBox, '升 1 级<br>自己选', 'pre', function(){ levelManual(1); });
  mkBtn(lvBox, '升 3 级<br>自己选', 'pre', function(){ levelManual(3); });
  mkBtn(lvBox, '重抽<br>当前卡', '', function(){ reroll(); });
  mkBtn(lvBox, '关掉<br>弹窗', '', function(){ closePick(); });

  /* ---------- 功法层数组 ---------- */
  const wpBox = $('dvWp');
  const wpBtns = {};
  ['thunder','talisman','frost','qi','sword'].forEach(function(id){
    wpBtns[id] = mkBtn(wpBox, '', '', function(){ addWp(id); });
  });
  function refreshWp(){
    const p = G.player || { weapons:{} };
    ['thunder','talisman','frost','qi','sword'].forEach(function(id){
      const b = wpBtns[id];
      if(!b) return;
      const l = p.weapons[id] || 0;
      b.innerHTML = WNAME[id] + ' ' + l + ' 层';
      b.classList.toggle('cur', p.focus === id);
      b.style.opacity = l ? '1' : '.55';
    });
  }

  /* ---------- 混修组 ---------- */
  const mixBox = $('dvMix');
  const subBtn = mkBtn(mixBox, '功法重置', '', function(){ resetWp(); });
  mkBtn(mixBox, '全门 +3 层', '', function(){ allWpPlus(3); });
  mkBtn(mixBox, '清突破<br>记录', '', function(){ clearBreak(); });
  mkBtn(mixBox, '立刻<br>触发突破', 'pre', function(){ forceBreak(); });
  function refreshMix(){
    const p = G.player || { weapons:{} };
    let n = 0, mx = 0;
    for(const id in p.weapons){ if(p.weapons[id]){ n++; mx = Math.max(mx, p.weapons[id]); } }
    subBtn.innerHTML = '已修 ' + n + ' 门<br><span style="font-size:10px;color:#8b98a8">最高 ' + mx + ' 层</span>';
  }

  /* ---------- 工具 ---------- */
  const tb = $('dvTools');
  mkBtn(tb, '满血', '', function(){ const p = G.player; p.hp = p.maxHp; p.inv = 0.6; syncHud(); });
  mkBtn(tb, '清追兵', '', function(){ clearMobs(); });
  mkBtn(tb, '秒长老', '', function(){ if(G.boss) damageZombie(G.boss, 9999999, 0, 0); });
  mkBtn(tb, '传长老前', '', function(){ warpToBoss(); });
  mkBtn(tb, '直接过关', '', function(){ if(G.state === 'playing'){ openPanel(false); stageClear(); } });
  mkBtn(tb, '随机升1级', '', function(){ levelAndPick(1); });
  mkBtn(tb, '随机升5级', '', function(){ levelAndPick(5); });
  const godBtn = mkBtn(tb, '无敌：关', '', function(b){
    D.god = !D.god;
    window.__god = D.god;
    b.textContent = '无敌：' + (D.god ? '开' : '关');
    b.classList.toggle('act', D.god);
  });
  const dirBtn = mkBtn(tb, '导演HUD：关', '', function(b){
    window.__dirShow = !window.__dirShow;
    b.textContent = '导演HUD：' + (window.__dirShow ? '开' : '关');
    b.classList.toggle('act', !!window.__dirShow);
  });
  mkBtn(tb, '导演清零', '', function(){ if(window.__dev && __dev.dirReset){ __dev.dirReset(); refresh(); } });
  const autoBtn = mkBtn(tb, '自动选卡：开', 'act', function(b){
    D.autoPick = !D.autoPick;
    b.textContent = '自动选卡：' + (D.autoPick ? '开' : '关');
    b.classList.toggle('act', D.autoPick);
  });

  /* ---------- 信息条 ---------- */
  function refresh(){
    markStage();
    const p = G.player || { level:1, hp:0, maxHp:1, x:0, y:0 };
    const box = $('dvInfo');
    if(!box) return;
    box.innerHTML = '状态 ' + G.state + ' · 第 ' + (G.stage || 1) + ' 关 · ' + cultName(p.level) +
      '（Lv ' + p.level + '）· 气血 ' + Math.ceil(p.hp) + '/' + p.maxHp +
      ' · 追兵 ' + G.zombies.length + ' · 长老 ' + (G.boss ? Math.ceil(G.boss.hp) + '/' + G.boss.maxHp : '无') +
      ' · 积分 ' + G.score +
      (G.dir ? '<br>导演 输出 ' + Math.round(G.dir.dps) + '/s · 目标 ' + Math.round(G.dir.target) +
        '/s · 预算 ' + Math.round(G.dir.budget) + ' · 承伤 ' + Math.round(G.dir.tough) +
        ' · 冻结 ' + G.dir.freeze.toFixed(1) + 's · 放水 ×' + G.dir.mercy : '') +
      '<br>坐标 (' + Math.round(p.x) + ', ' + Math.round(p.y) + ') · 地图 ' +
      COLS + '×' + ROWS + ' 格 · 出口 x=' + Math.round(escapeX);
  }
  setInterval(function(){ if(D.open) refresh(); }, 250);

  /* ---------- 自动选卡 ---------- */
  setInterval(function(){
    if(D.autoPick && G.state === 'levelup' && pendingCards.length){
      pickCard(pendingCards[Math.floor(Math.random() * pendingCards.length)]);
    }
  }, 90);

  /* ---------- 开关 ---------- */
  btn.addEventListener('click', function(){ openPanel(!D.open); });
  $('dvClose').addEventListener('click', function(){ openPanel(false); });

  /* 截图/自测用：?devopen=1 直接展开 */
  if(typeof location !== 'undefined' && /devopen/.test(location.search)){ stopAuto(); openPanel(true); }

  /* 自测用：?devjump=5 直接起手跳到第 5 关（长老关） */
  if(typeof location !== 'undefined' && typeof URLSearchParams !== 'undefined'){
    const dj = parseInt(new URLSearchParams(location.search).get('devjump') || '0', 10) || 0;
    if(dj > 0){
      const cards = dj <= 5 ? 7 : (dj <= 10 ? 15 : 22);
      setTimeout(function(){ preset(Math.min(CFG.stageCount, dj), cards); }, 80);
    }
  }

  /* 暴露给无头脚本 */
  window.__dbg = {
    jump: jump, preset: preset, levelAndPick: levelAndPick,
    god: function(v){ D.god = !!v; window.__GOD = D.god; },
    panel: openPanel,
    levelManual: levelManual, reroll: reroll, closePick: closePick,
    addWp: addWp, resetWp: resetWp, allWpPlus: allWpPlus, clearBreak: clearBreak, forceBreak: forceBreak
  };
})();
`;

const base = fs.readFileSync(SRC, 'utf8');
const eol = base.includes('\r\n') ? '\r\n' : '\n';
const normalize = text => text.replace(/\r?\n/g, eol);
const rules = normalize(fs.readFileSync('./game-rules.js', 'utf8').trimEnd());
const core = /\/\* GAME_RULES_START \*\/[\s\S]*?\/\* GAME_RULES_END \*\//g;
if((base.match(core) || []).length !== 1) throw new Error('Invalid rules markers');
const motion = normalize(fs.readFileSync('./actor-motion.js', 'utf8').trimEnd());
const motionCore = /\/\* ACTOR_MOTION_START \*\/[\s\S]*?\/\* ACTOR_MOTION_END \*\//g;
if((base.match(motionCore) || []).length !== 1) throw new Error('Invalid actor motion markers');
const rig = normalize(fs.readFileSync('./hero-rig.js', 'utf8').trimEnd());
const rigCore = /\/\* HERO_RIG_START \*\/[\s\S]*?\/\* HERO_RIG_END \*\//g;
if((base.match(rigCore) || []).length !== 1) throw new Error('Invalid hero rig markers');
const withRules = base.replace(core, () => ['/* GAME_RULES_START */', rules, '/* GAME_RULES_END */'].join(eol))
  .replace(motionCore, () => ['/* ACTOR_MOTION_START */', motion, '/* ACTOR_MOTION_END */'].join(eol))
  .replace(rigCore, () => ['/* HERO_RIG_START */', rig, '/* HERO_RIG_END */'].join(eol));
let out = replaceOnce(withRules, '<title>仙途追杀</title>', '<title>仙途追杀 · 调试版</title>');
out = replaceOnce(out, '/* DEV_PANEL_INSERT */', normalize(dev));
if(process.argv.includes('--check')){
  if(withRules !== base || out !== fs.readFileSync(OUT, 'utf8')) throw new Error('Generated HTML is stale');
} else {
  if(withRules !== base) fs.writeFileSync(SRC, withRules, 'utf8');
  fs.writeFileSync(OUT, out, 'utf8');
  console.log('已同步内嵌规则并生成', OUT);
}
