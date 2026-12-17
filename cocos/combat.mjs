import rules from '../game-rules.js';
import { createTrialSpells, schoolNames } from './spells.mjs';
import { pendingBreakthrough, readBreakthroughs, schoolModifiers } from './breakthroughs.mjs';
import { campaignEnemyCap, createCampaignDirector } from './campaign-director.mjs';
import { CAMPAIGN_END, STAGE_SECTS, MAIN_BOSS_HP, STAGE_TALK, campaignXpNeed } from './campaign-content.mjs';

export { CAMPAIGN_END };

const config = { TILE:44, COLS:80, ROWS:62, stageQuotaBase:1000, stageQuotaMul:1.15, stageGrace:360 };
const LEGACY_CAMPAIGN_END = 63;
const BASE_HP = 200, CLEAR_HP_GAIN = 25;
const CHECKPOINT_VERSION = 3;
const ELDER_SKILLS = ['swordLanes','fireLine','frostFan','summon','poisonPool','bellRing'];
const ELDER_NAMES = ['剑冢长老','赤霄真人','冰魄仙子','白骨尊者','毒叟','天音长老'];
const CAMPAIGN_SPECIALS = {
    fireLine:[['fireNova',2]], frostFan:[['frostPrison',2]],
    summon:[['boneSpikes',1],['soulRush',2]], poisonPool:[['poisonRain',2]],
};
const SPECIAL_SOURCES = { fireNova:'地火喷涌', frostPrison:'千里冰封', boneSpikes:'万骨噬心', poisonRain:'腐毒瘴' };
const RUSH_SPEED = 620, RUSH_DURATION = 0.52;
const TERRAIN = {
    fire:{ reach:1.30, linger:1.4, interval:0.55, damage:8, source:'地火灼烧' },
    poison:{ reach:1.35, linger:2, interval:0.75, damage:20, source:'腐毒' },
};
const PROLOGUE_KILLS = 1000, PROLOGUE_CAP = 88;
const PROLOGUE_WAVES = [
    { threshold:500, count:52, notice:'追兵合围 · 后路已断' },
    { threshold:880, count:64, notice:'最后合围 · 六门弟子尽出' },
];
const PROLOGUE_ELDER_HP = Math.round(12000 * 1.95**5 * 1.13**(CAMPAIGN_END-6) / ELDER_SKILLS.length);
const PROLOGUE_BOSS_DAMAGE = 2.4 * Math.sqrt(1.5);
const PROLOGUE_STORY = {
    meeting:[
        ['旁白','千军已尽。你踏着尸山走上祭坛，六道身影自四面浮现。'],
        [ELDER_NAMES[0],'何人如此猖狂，敢屠我六宗弟子千余？'],
        [ELDER_NAMES[1],'一身剑气……这是玄剑宗养出来的孽种。'],
        [ELDER_NAMES[2],'剑修大成。可惜，大成也只是一个人。'],
        [ELDER_NAMES[3],'骨山正缺一副好骨架，你这副，老夫收了。'],
        [ELDER_NAMES[4],'先别急着杀。气血这么足，容老夫先尝个鲜。'],
        [ELDER_NAMES[5],'六门齐至，你还想站着说话？'],
        ['你','千军我已杀尽。今日上山，只要一个说法。'],
        [ELDER_NAMES[0],'说法？——剑，就是说法。'],
    ],
    aftermath:[
        ['旁白','六道气机同时压下，你的剑，第一次握不住了。'],
        [ELDER_NAMES[3],'剑修大成？在我六人面前，不过一把会飞的铁片。'],
        [ELDER_NAMES[1],'经脉已断，丹田已碎。废了吧。'],
        [ELDER_NAMES[4],'看你日后还怎么聚气。'],
        ['','武功尽废 · 修为归零'],
        ['你','……记住今日。这笔债，我一步一步来讨。'],
        [ELDER_NAMES[5],'废人一个，也敢放话。滚下山去。'],
    ],
};

const ACTIVE_CAP = 30;
const TRIAL_TIME = 180;
const WAVE_SECONDS = 60, ELDER_INTERVAL = 120;
const TRIAL_PARTNER = { sword:'frost', frost:'sword', talisman:'thunder', thunder:'talisman' };
const PURSUERS = {
    walker:{ hp:10, speed:104, damage:22, r:12, xp:0.7 },
    runner:{ hp:7, speed:118, damage:13, r:10, xp:0.7 },
    tank:{ hp:40, speed:91, damage:42, r:18, xp:2.4 },
    mage:{ hp:11, speed:96, damage:17, r:12, xp:1.3 },
};
const UPGRADES = [
    { id:'sword', title:'飞剑精进', description:'飞剑升一层', cap:14, weight:150 },
    { id:'dmg', title:'灵力精纯', description:'伤害 +18%', cap:8, weight:95 },
    { id:'cd', title:'丹田吐纳', description:'出招间隔 -13%', cap:8, weight:95 },
    { id:'armor', title:'护体罡气', description:'受伤 -12%', cap:6, weight:95 },
];

export function readArenaCheckpoint(raw) {
    try {
        const save = JSON.parse(raw);
        const whole = (n,min,max) => Number.isSafeInteger(n) && n>=min && n<=max;
        const p = save?.player, t = save?.taken;
        if(![1,2].includes(save?.version) || !whole(save.seed,0,0xffffffff) || !Object.hasOwn(schoolNames,save.school) ||
            !whole(save.stage,2,CAMPAIGN_END) || !p || p.maxHp!==200 || !(p.hp>0 && p.hp<=200) || typeof p.hp!=='number' ||
            !whole(p.level,1,1000) || !whole(p.xp,0,10000000) || p.xpNeed!==(p.level===1?15:rules.xpNeedOf(p.level)) || p.xp>=p.xpNeed ||
            !p.weapons || !Object.hasOwn(p.weapons,save.school) ||
            !Object.entries(p.weapons).every(([key,value])=>Object.hasOwn(schoolNames,key) && whole(value,1,14)) ||
            p.swordLevel!==(p.weapons.sword || 0) || !t || !whole(t.dmg,0,8) || !whole(t.cd,0,8) || !whole(t.armor,0,6) ||
            !whole(save.pendingLevels,0,1000) || !whole(save.cardDraws,0,100000) ||
            !whole(save.kills,0,10000000) || !whole(save.score,0,1000000000)) return null;
        const { hp,maxHp,level,xp,xpNeed,swordLevel,weapons } = p;
        const breakthroughs = save.version===1 ? {} : readBreakthroughs(p.breakthroughs,weapons);
        if(!breakthroughs) return null;
        return { version:2, seed:save.seed, school:save.school, stage:save.stage, player:{hp,maxHp,level,xp,xpNeed,swordLevel,weapons,breakthroughs},
            taken:{ dmg:t.dmg,cd:t.cd,armor:t.armor }, pendingLevels:save.pendingLevels, cardDraws:save.cardDraws,kills:save.kills,score:save.score };
    } catch { return null; }
}

export function createArenaCombat(seed = 42, school = 'sword', mode = 'trial', checkpoint, entry) {
    const campaign = mode === 'campaign';
    if(!campaign) checkpoint = undefined;
    const stage = checkpoint?.stage || 1;
    const prologue = campaign && !checkpoint && entry === 'prologue' ? { waves:0, story:null } : null;
    if(prologue) school = 'sword';
    const endless = mode === 'endless' ? { wave:1, elders:0, nextWaveAt:WAVE_SECONDS, nextElder:TRIAL_TIME } : null;
    const goal = prologue ? { quota:PROLOGUE_KILLS, seconds:Infinity } : campaign ? rules.stageGoal(config,stage,null,false) : { quota:null, seconds:endless ? Infinity : TRIAL_TIME };
    const roster = prologue ? rules.stageSectIdxs(CAMPAIGN_END) : campaign ? rules.stageSectIdxs(stage) : [0];
    if(!Object.hasOwn(schoolNames,school)) throw new RangeError('Unknown starting school');
    const map = prologue ? 'prologue' : stage;
    const grid = rules.buildArena(config, rules.randomStream(seed, 'map:' + map));
    const rng = rules.randomStream(seed, 'combat:' + map);
    const draw = rules.randomStream(seed,'cards');
    let cardDraws = checkpoint?.cardDraws || 0;
    for(let i=0;i<cardDraws;i++) draw();
    const cardsRandom = () => { cardDraws++; return draw(); };
    const player = { x:284, y:1364, r:13, hp:200, maxHp:200, inv:0, breakthroughs:{}, level:1, xp:0, xpNeed:15, swordLevel:school === 'sword' ? 1 : 0, weapons:{ [school]:1 } };
    if(prologue) Object.assign(player,{ hp:300,maxHp:300,inv:1.2,swordLevel:8,weapons:{ sword:8 } });
    if(checkpoint) Object.assign(player,checkpoint.player,{ weapons:{...checkpoint.player.weapons}, breakthroughs:readBreakthroughs(checkpoint.player.breakthroughs,checkpoint.player.weapons) ?? {} });
    if(endless) {
        const partner = TRIAL_PARTNER[school];
        if(partner) player.weapons[partner] = 1;
        player.swordLevel = player.weapons.sword || 0;
        player.inv = 1.2;
    }
    const trial = rules.createSwordTrial(config, grid, player);
    if(campaign) trial.nodes = [];
    const altar = { x:1782, y:1386 };
    const state = { config, grid, player, trial, altar, time:0, kills:0, hitstop:0,
        enemies:[], projectiles:[], effects:[], warnings:[], hazards:[], phase:'survive',
        notice:prologue ? '剑修大成 · 屠尽千军' : endless ? '追兵不停 · 阵眼可选' : '', pendingLevels:checkpoint?.pendingLevels || 0,
        offer:[], score:checkpoint?.score || 0, stage, goal, roster, mode, stageKills:0, endless, prologue,
        subtitle:campaign && !checkpoint && entry === 'afterPrologue' ? '这一次，我会拿回属于我的一切' : null };
    if(checkpoint) state.kills = checkpoint.kills;
    const taken = { dmg:0, cd:0, armor:0, ...checkpoint?.taken };
    let damageScale = 1.18**taken.dmg, cooldownScale = 0.87**taken.cd, armorScale = 0.88**taken.armor;
    const clock = rules.createSimulationClock();
    let id = 0, spawnCd = 0, waveCd = 8, exitStay = 0, deathCause = null;
    const bosses = [];
    const spells = createTrialSpells(state, damageEnemy, shot);
    const terrainStatus = { poison:{ remaining:0,tick:0 }, fire:{ remaining:0,tick:0 } };
    let moveX = 0, moveY = 0, chill = 0;
    const progress = () => Math.min(1,state.time/TRIAL_TIME);
    const waveStrength = () => 1 + (endless.wave-1)*0.28;
    const enemyCap = () => Math.min(100,20+endless.wave*8) - (bosses.length ? 0 : 1);
    const campaignRandom = campaign && !prologue ? rules.randomStream(seed,'director:' + map) : null;
    const director = campaignRandom && createCampaignDirector(stage,roster.length,campaignRandom);
    const campaignProgress = () => Math.min(1,state.stageKills/goal.quota);
    const campaignField = {
        get time() { return state.time; },
        get progress() { return campaignProgress(); },
        get elder() { return state.phase === 'elder'; },
        get count() { return state.enemies.length; },
        fieldHp: () => state.enemies.reduce((hp,enemy)=>hp+(!enemy.elder && !enemy.dead ? Math.max(0,enemy.hp) : 0),0),
        spawn: (angle,radius,type) => spawnAtRange(angle,radius,type)?.maxHp,
        announce: notice => { state.notice = notice; },
    };

    function spawn(x, y, elder = false, sect = 0, type = 'walker') {
        const def = (endless || prologue || director) && !elder ? PURSUERS[type] : null;
        const r = elder ? 34 : def?.r ?? 14;
        const cap = prologue ? PROLOGUE_CAP : endless ? enemyCap() + (elder && !bosses.length ? 1 : 0)
            : director ? campaignEnemyCap(stage,campaignProgress(),state.phase === 'elder',elder ? 0 : roster.length) : ACTIVE_CAP;
        if(state.enemies.length >= cap || rules.circleHitsWall(config,grid,x,y,r)) return;
        // Keep native campaign balance bounded rather than importing the browser's exponential HP and damage scaling.
        const hp = elder ? prologue ? PROLOGUE_ELDER_HP : campaign ? Math.round(3000 * (1 + (Math.min(stage,45)-1)*0.4) / roster.length)
            : Math.round(3000 * (1 + (endless?.elders || 0)*0.65)) : prologue ? def.hp*0.42
            : director ? def.hp*(1+campaignProgress()*0.22)*(1+Math.min(12,stage-1)*0.32)
            : def ? def.hp*(1+progress()*0.22)*0.85*waveStrength() : 30;
        const entity = { id:++id, x,y,r, hp,maxHp:hp, elder, sect, cooldown:elder ? 2.2 + (prologue ? sect*0.55 : 0) : 0, cast:null };
        if(prologue && def) Object.assign(entity,{ type,speed:def.speed,damage:3,wob:rng()*Math.PI*2 });
        else if(director && def) Object.assign(entity,{
            type, speed:def.speed*(1+campaignProgress()*0.13)*(0.94+campaignRandom()*0.12),
            damage:def.damage*0.36, shootCd:1+campaignRandom(), wob:campaignRandom()*Math.PI*2,
        });
        else if(def) Object.assign(entity,{
            type, speed:def.speed*(1+progress()*0.13)*(0.94+rng()*0.12), damage:def.damage*(1+(endless.wave-1)*0.10),
            xp:def.xp*0.85*4.6*(1+Math.max(0,waveStrength()-1.3)*0.6), shootCd:1+rng(), wob:rng()*Math.PI*2,
        });
        state.enemies.push(entity);
        return entity;
    }
    function shot(origin, angle, hostile, options = {}) {
        const sword = rules.swordStats(player.weapons.sword || 1);
        const mod = schoolModifiers(player.breakthroughs,'sword');
        const mage = hostile && origin.type === 'mage';
        const speed = mage ? 235 : hostile ? 205 : sword.spd;
        const homing = !hostile && !options.orbit && mod.full;
        const damage = options.damage ?? sword.dmg*(options.orbit?0.9:0.88)*damageScale*mod.damage;
        state.projectiles.push({ x:origin.x,y:origin.y, vx:Math.cos(angle)*speed,vy:Math.sin(angle)*speed,
            life:mage ? 2.6 : hostile ? 7 : sword.life, radius:mage ? 5 : hostile ? 10 : sword.r,
            damage:mage ? origin.damage : hostile ? 16*(prologue ? PROLOGUE_BOSS_DAMAGE : 1) : damage,
            pierce:options.secondary ? 0 : sword.pierce+(mod.dao?2:0), hostile, hits:options.hits || [],
            secondary:options.secondary, home:homing ? 8.8 : options.secondary || options.orbit ? 5.5 : 0,
            turnLeft:homing ? Infinity : Math.PI*(options.orbit?1/3:1.1), lockRange:homing ? 600 : 320,
            source:mage ? '执剑弟子弹幕' : hostile ? '万剑归宗' : null });
    }
    function startStory(kind) {
        prologue.story = { kind, index:0 };
        state.phase = 'story';
        clock.reset();
    }
    function hurt(damage, cause, kind) {
        const environmental = kind === 'terrain';
        if((!environmental && player.inv > 0) || state.phase === 'dead' || state.phase === 'story') return;
        const scale = environmental || kind === 'rush'
            ? Math.min(2.4,1.02**((prologue ? CAMPAIGN_END : stage)-1))*Math.sqrt(Math.min(6,Math.max(0.4,player.maxHp/200))) : 1;
        const qi = player.breakthroughs.qi;
        const armor = armorScale*(qi?.[8]?0.8:1)*(qi?.[14]?0.85:1);
        // The opening horde cannot end the run before the elder encounter.
        const lost = damage*scale*armor;
        player.hp = Math.max(prologue && state.phase === 'survive' ? 1 : 0,player.hp - lost);
        if(!environmental) {
            director?.recordHurt(lost,player.maxHp);
            player.inv = endless || kind ? 0.70 : 0.6;
        }
        if(!player.hp) {
            if(prologue) startStory('aftermath');
            else { state.phase = 'dead'; deathCause = cause; }
        }
    }
    function rewardKill(enemy) {
        state.kills++;
        if(prologue) {
            if(state.phase === 'survive') {
                state.stageKills++;
                player.hp = Math.min(player.maxHp,player.hp+2);
            }
            return;
        }
        if(endless) {
            if(enemy.elder) {
                state.score += 300;
                state.pendingLevels++;
                state.hitstop = 0.12;
                bosses.length = 0;
                endless.elders++;
                endless.nextElder = Math.max(endless.nextElder+ELDER_INTERVAL,state.time+30);
                state.phase = 'survive';
                state.notice = '长老伏诛 · 追兵不退 · 继续生存';
                return;
            }
            state.score += 10;
            if(player.level>=999) { state.score += Math.round((enemy.xp ?? 8)*2); return; }
        } else if(state.phase === 'elder') { state.score += 16; return; }
        state.stageKills++;
        player.xp += enemy.xp ?? 8;
        while(player.xp >= player.xpNeed) {
            player.xp -= player.xpNeed;
            player.xpNeed = rules.xpNeedOf(++player.level);
            player.hp = Math.min(player.maxHp,player.hp+8);
            state.pendingLevels++;
            if(endless && player.level===999) { player.xp = 0; player.xpNeed = 1; break; }
        }
    }
    function damageEnemy(target,amount) {
        if(target.dead) return;
        director?.recordHit(target.hp,amount,target.elder);
        target.hp -= amount;
        if(target.hp <= 0) {
            target.dead = true;
            rewardKill(target);
            spells.enemyKilled(target,damageScale);
        }
    }
    function spawnAtRange(angle, radius, type) {
        const x = player.x+radius*Math.cos(angle), y = player.y+radius*Math.sin(angle);
        const border = config.TILE*2;
        if(x<border || y<border || x>config.COLS*config.TILE-border || y>config.ROWS*config.TILE-border) return;
        return spawn(x,y,false,0,type);
    }
    function updatePrologue(dt) {
        const wave = PROLOGUE_WAVES[prologue.waves];
        if(wave && state.stageKills >= wave.threshold) {
            prologue.waves++;
            for(let i=0;i<wave.count;i++) {
                const type = i%7 === 0 ? 'tank' : i%3 === 0 ? 'runner' : 'walker';
                spawnAtRange(i/wave.count*Math.PI*2+rng()*0.10,240+rng()*80,type);
            }
            state.notice = wave.notice;
        }
        spawnCd -= dt;
        if(spawnCd > 1e-9) return;
        spawnCd = 0.32;
        const clearApproach = (x,y) => {
            const dx = x-player.x, dy = y-player.y;
            const steps = Math.ceil(Math.hypot(dx,dy)/14);
            for(let i=1;i<=steps;i++) {
                if(rules.circleHitsWall(config,grid,player.x+dx*i/steps,player.y+dy*i/steps,14)) return false;
            }
            return true;
        };
        if(state.enemies.length >= PROLOGUE_CAP) {
            const index = state.enemies.findIndex(enemy => !clearApproach(enemy.x,enemy.y));
            if(index < 0) return;
            state.enemies.splice(index,1);
        }
        for(let i=0;i<6;i++) {
            const type = i===0 ? 'tank' : i<3 ? 'runner' : 'walker';
            for(let j=0;j<12;j++) {
                const angle = rng()*Math.PI*2, radius = 145+rng()*165;
                if(clearApproach(player.x+Math.cos(angle)*radius,player.y+Math.sin(angle)*radius) && spawnAtRange(angle,radius,type)) break;
            }
        }
    }
    function spawnEndless(dt) {
        const grace = state.time<16 ? 1.9 : state.time<32 ? 1.35 : 1;
        const rate = Math.max(0.32,1.45*grace/(1+(endless.wave-1)*0.45));
        spawnCd -= dt;
        if(spawnCd<=1e-9 && state.enemies.length<enemyCap()) {
            spawnCd = rate*(0.8+rng()*0.45);
            const gap = enemyCap()-state.enemies.length;
            const burst = state.time<6 ? 1 : Math.min(10,1+endless.wave,Math.ceil(gap/4));
            for(let i=0;i<burst;i++) {
                const type = rules.drawWeighted(rules.enemyWeights(progress(),1,0,true),1,rng)[0].id;
                let added;
                for(let j=0;j<30 && !added;j++) added = spawnAtRange(rng()*Math.PI*2,490+rng()*190,type);
                if(!added) break;
            }
        }
        waveCd -= dt;
        if(waveCd<=1e-9 && state.enemies.length<enemyCap()) {
            waveCd = Math.max(7,15-state.time/14);
            let left = Math.min(24,3+endless.wave*2);
            for(let group=0;group<6 && left && state.enemies.length<enemyCap();group++) {
                const start = rng()*Math.PI*2;
                for(let i=0;i<6 && left && state.enemies.length<enemyCap();i++) {
                    const type = rng()<0.16+progress()*0.15 ? 'tank' : 'walker';
                    if(spawnAtRange(start+i*Math.PI/3,400+rng()*170,type)) left--;
                }
            }
        }
    }
    function updateTrial(dt) {
        rules.advanceSwordTrial(trial,player,dt,node => {
            state.notice = `${node.name}阵眼 · 停留 3 秒`;
            for(let i=0;i<8;i++) spawn(node.x+180*Math.cos(i*Math.PI/4),node.y+180*Math.sin(i*Math.PI/4));
        },node => {
            state.notice = `${node.name}阵眼已激活`;
            if(node.name === '回春') player.hp = Math.min(player.maxHp,player.hp+player.maxHp/4);
        });
    }
    function updateEndless() {
        const wave = 1+Math.floor((state.time+1e-9)/WAVE_SECONDS);
        if(wave !== endless.wave) {
            endless.wave = wave;
            endless.nextWaveAt = wave*WAVE_SECONDS;
            state.notice = `无尽第 ${wave} 波 · 追兵攻势增强`;
        }
        if(bosses.length || state.time+1e-9<endless.nextElder) return;
        const elder = spawn(altar.x,altar.y-30,true);
        if(!elder) return;
        bosses.push(elder);
        player.inv = 1.6;
        state.phase = 'elder';
        state.notice = '剑冢长老降临 · 追兵仍在涌入';
    }
    function warnSwordRain() {
        state.warnings.push({ x:player.x,y:player.y,r:46,delay:0.95 });
        for(let i=0;i<5;i++) {
            const angle = i*Math.PI*2/5+0.4;
            state.warnings.push({ x:player.x+Math.cos(angle)*104,y:player.y+Math.sin(angle)*104,r:46,delay:1.12+i*0.16 });
        }
    }
    function warnTripleBell() {
        for(let i=0;i<3;i++) state.warnings.push({ x:player.x,y:player.y,r:138+i*44,inner:40+i*44,
            delay:0.9+i*0.36,damage:23,source:'三叠惊魂钟' });
    }
    function warnCampaignSpecial(kind, enemy, phase) {
        const { x,y } = player;
        const add = (x,y,r,delay,damage,extra) => {
            const area = { x,y,r,delay,damage,kind,source:SPECIAL_SOURCES[kind],...extra };
            if(area.terrain && rules.isWallTile(config,grid,Math.floor(x/config.TILE),Math.floor(y/config.TILE))) return;
            state.warnings.push(area);
        };
        if(kind === 'fireNova' || kind === 'poisonRain') {
            const fire = kind === 'fireNova', terrain = fire ? 'fire' : 'poison';
            for(let i=0;i<5;i++) {
                const angle = i*Math.PI*2/5 + (fire ? 0.8 : 0.3), offset = fire ? 104 : 96;
                add(x+Math.cos(angle)*offset,y+Math.sin(angle)*offset,fire ? 62 : 64,
                    fire ? 0.72+i*0.1 : 0.7+i*0.12,fire ? 22 : 19,{ terrain,duration:3.6 });
            }
            if(fire) add(enemy.x,enemy.y,190,0.6,24,{ inner:132 });
        } else if(kind === 'frostPrison') {
            add(x,y,152,0.92,24,{ inner:74,chill:true });
            add(x+(enemy.x-x)*0.22,y+(enemy.y-y)*0.22,152,1.26,22,{ inner:74,chill:true });
        } else if(kind === 'boneSpikes') {
            add(x,y,48,0.5,17,{ chain:{ n:phase===2 ? 4 : 2,gap:0.42 } });
        }
    }
    function updateTerrain(dt) {
        for(let i=state.hazards.length-1;i>=0;i--) {
            const area = state.hazards[i];
            if((area.life -= dt)<=1e-9) { state.hazards.splice(i,1); continue; }
            if((area.x-player.x)**2+(area.y-player.y)**2 < area.radius**2) {
                terrainStatus[area.type].remaining = TERRAIN[area.type].linger;
            }
        }
        for(const type of ['poison','fire']) {
            const status = terrainStatus[type], def = TERRAIN[type];
            if(status.remaining > 1e-9) {
                status.remaining -= dt;
                if((status.tick -= dt)<=1e-9) {
                    status.tick = def.interval;
                    hurt(def.damage,def.source,'terrain');
                    if(state.phase === 'dead' || state.phase === 'story') return;
                }
            } else if(type === 'poison') status.tick = 0;
        }
        chill = Math.max(0,chill-dt);
    }
    function tick(dt, dx, dy) {
        if(['dead','clear','story','path'].includes(state.phase)) return;
        state.time += dt;
        if(state.subtitle && state.time >= 6) state.subtitle = null;
        player.inv = Math.max(0,player.inv-dt);
        const chilled = campaign && chill > 1e-9 && state.phase !== 'exit';
        if(chilled && (dx || dy)) {
            const follow = 1-Math.exp(-3.2*dt);
            moveX += (dx-moveX)*follow; moveY += (dy-moveY)*follow;
        } else { moveX = dx; moveY = dy; }
        const speed = chilled ? 150 : 250;
        rules.moveEntity(config,grid,player,moveX*speed*dt,moveY*speed*dt,player.r);
        if(state.phase === 'exit') {
            exitStay = Math.hypot(player.x-altar.x,player.y-altar.y) < 72 ? exitStay+dt : 0;
            if(exitStay > 0.8) state.phase = 'clear';
            return;
        }
        if(endless) {
            updateEndless();
            updateTrial(dt);
        } else if(state.phase === 'survive') {
            updateTrial(dt);
            if(state.time >= goal.seconds || (goal.quota !== null && state.stageKills >= goal.quota)) {
                if(prologue) {
                    state.enemies.length = 0; state.projectiles.length = 0; state.effects.length = 0;
                    Object.assign(player,{ x:altar.x,y:altar.y+72,inv:1.6 });
                } else if(!director) while(state.enemies.length > ACTIVE_CAP - roster.length) state.enemies.shift();
                for(const [i,sect] of roster.entries()){
                    const angle = (i / roster.length)*Math.PI*2 - (prologue ? Math.PI/2 : 0);
                    const spread = prologue ? 264 : roster.length > 1 ? 104 : 0;
                    const boss = spawn(altar.x+Math.cos(angle)*spread,altar.y-30+Math.sin(angle)*spread,true,sect);
                    if(boss) bosses.push(boss);
                }
                if(bosses.length){
                    state.phase = 'elder'; state.notice = bosses.length + ' 位长老降临';
                    if(prologue) { startStory('meeting'); return; }
                }
            }
        }
        if(endless) spawnEndless(dt);
        else if(prologue) {
            if(state.phase === 'survive') updatePrologue(dt);
        } else if(director) director.update(dt,campaignField);
        else {
            spawnCd -= dt;
            if(spawnCd <= 0) {
                const angle = rng()*Math.PI*2;
                spawn(player.x+420*Math.cos(angle),player.y+420*Math.sin(angle));
                spawnCd = state.phase === 'elder' ? 2.2 : 0.85;
            }
        }
        if(campaign) {
            updateTerrain(dt);
            if(state.phase === 'dead' || state.phase === 'story') return;
        }
        for(let i=state.warnings.length-1;i>=0;i--) {
            const area = state.warnings[i];
            if((area.delay -= dt)>(area.kind ? 1e-9 : 0)) continue;
            state.warnings.splice(i,1);
            if(rules.areaHits(area,player.x,player.y)) {
                const damage = area.damage ?? 20;
                hurt(area.kind ? damage : damage*(prologue ? PROLOGUE_BOSS_DAMAGE : 1),
                    area.source ?? '剑雨覆顶',area.kind ? 'special' : undefined);
                if(area.chill) chill = Math.max(chill,1.6);
            }
            if(area.chain?.n > 1) state.warnings.push({ ...area,x:player.x,y:player.y,delay:area.chain.gap,
                chain:{ ...area.chain,n:area.chain.n-1 } });
            if(area.terrain) state.hazards.push({ x:area.x,y:area.y,radius:area.r*TERRAIN[area.terrain].reach,
                type:area.terrain,life:area.duration });
            if(state.phase === 'story' || (area.kind && state.phase === 'dead')) return;
        }
        if(state.phase === 'dead') return;
        spells.update(dt,damageScale,cooldownScale);
        for(const enemy of state.enemies) {
            if(enemy.dead || enemy.frozenFor > 0) continue;
            if(enemy.rush) {
                const rush = enemy.rush;
                const travel = Math.min(dt,rush.remaining)*RUSH_SPEED;
                rush.remaining -= dt;
                rules.moveEntity(config,grid,enemy,rush.dx*travel,rush.dy*travel,enemy.r);
                if(!rush.hit && (player.x-enemy.x)**2+(player.y-enemy.y)**2 < (enemy.r+player.r+12)**2) {
                    rush.hit = true;
                    hurt(60,ELDER_NAMES[enemy.sect]+' 的亡魂白骨冲','rush');
                }
                if(rush.remaining<=1e-9) { enemy.rush = null; enemy.cooldown = 1; }
                if(state.phase === 'dead' || state.phase === 'story') return;
                continue;
            }
            const dx = player.x-enemy.x, dy = player.y-enemy.y, distance = Math.hypot(dx,dy) || 1;
            if((endless || prologue) && enemy.elder) {
                enemy.attackCd = (enemy.attackCd || 0)-dt;
                if(enemy.attackCd<=0 && distance<enemy.r+player.r) {
                    enemy.attackCd = 0.9;
                    hurt(78*(prologue ? PROLOGUE_BOSS_DAMAGE : 1),ELDER_NAMES[enemy.sect]);
                }
            }
            if(enemy.type === 'mage') {
                const dir = distance>330 ? 1 : distance<230 ? -1 : 0;
                enemy.wob += dt*2.2;
                const side = Math.sin(enemy.wob)*0.3;
                const step = enemy.speed*dt*spells.enemySpeedScale(enemy)/distance;
                rules.moveEntity(config,grid,enemy,(dir*dx-side*dy)*step,(dir*dy+side*dx)*step,enemy.r);
                enemy.shootCd -= dt;
                if(enemy.shootCd<=0 && distance<430) {
                    enemy.shootCd = 3.2;
                    shot(enemy,Math.atan2(dy,dx),true);
                }
                continue;
            }
            if(enemy.cast) {
                enemy.cast.remaining -= dt;
                if(enemy.cast.remaining <= 0) {
                    for(const angle of enemy.cast.volley) shot(enemy,angle,true);
                    for(const area of enemy.cast.areas){
                        if(enemy.cast.kind==='summon') {
                            if(!rules.areaHits(area,player.x,player.y)) spawn(area.x,area.y);
                        } else if(rules.areaHits(area,player.x,player.y)) hurt(23*(prologue ? PROLOGUE_BOSS_DAMAGE : 1));
                    }
                    if(enemy.cast.rush) enemy.rush = { ...enemy.cast.rush,remaining:RUSH_DURATION,hit:false };
                    enemy.cast = null;
                    enemy.releasedAt = state.time;
                }
            } else {
                const speed = enemy.elder ? (distance > 205 ? 82 : 0) : enemy.speed ?? 83;
                const step = speed*dt*spells.enemySpeedScale(enemy)/distance;
                const side = enemy.type ? Math.sin(enemy.wob += dt*2.2)*0.25 : 0;
                rules.moveEntity(config,grid,enemy,(dx-side*dy)*step,(dy+side*dx)*step,enemy.r);
                enemy.cooldown -= dt;
                if(enemy.elder && enemy.cooldown<=0 && (endless || distance<550)) {
                    const phase = enemy.hp < enemy.maxHp * (endless || campaign ? 0.75 : 0.5) ? 2 : 1;
                    const base = ELDER_SKILLS[enemy.sect];
                    const rain = phase===2 && (endless ? enemy.lastCast==='swordLanes' || (!enemy.lastCast && rng()<0.5)
                        : campaign && base==='swordLanes' && enemy.lastCast!=='swordRain');
                    const triple = campaign && phase===2 && base==='bellRing' && enemy.lastCast!=='bellTriple';
                    let kind = rain ? 'swordRain' : triple ? 'bellTriple' : base;
                    enemy.cooldown = endless ? (phase===2 ? 2.4 : 3.3)*(0.9+rng()*0.25) : 3.3;
                    if(campaign && CAMPAIGN_SPECIALS[base]) {
                        const pool = [base,...CAMPAIGN_SPECIALS[base].filter(([,unlock])=>phase>=unlock).map(([skill])=>skill)];
                        if(pool.length>1) {
                            if(state.warnings.length>=16) { enemy.cooldown = 0.4; continue; }
                            const squad = Math.max(1,bosses.filter(boss=>!boss.dead).length);
                            enemy.cooldown = (phase===2 ? 2.4 : 3.3)*(0.9+rng()*0.25)*(1+0.34*(squad-1));
                            const index = Math.floor(rng()*pool.length);
                            kind = pool[index] === enemy.lastCast ? pool[(index+1)%pool.length] : pool[index];
                        }
                    }
                    enemy.sequence = (enemy.sequence || 0)+1;
                    enemy.lastCast = kind;
                    const direction = Math.atan2(dy,dx);
                    const gap = (!endless || kind==='swordLanes') && trial.chosen?.name === '破阵' && !trial.widened ? 2 : 1;
                    if(gap === 2) trial.widened = true;
                    const volley = kind === 'swordLanes' || kind === 'frostFan' ? rules.bossVolley(kind,direction,phase,enemy.sequence,gap) : [];
                    const source = kind === 'summon' ? enemy : player;
                    const special = Object.hasOwn(SPECIAL_SOURCES,kind);
                    const areas = volley.length || rain || triple || special || kind === 'soulRush' ? [] : rules.bossAreas(kind,source.x,source.y,direction,phase);
                    if(rain) warnSwordRain();
                    if(triple) warnTripleBell();
                    if(special) warnCampaignSpecial(kind,enemy,phase);
                    let rush;
                    if(kind === 'soulRush') {
                        const aim = Math.atan2(player.y-enemy.y,player.x-enemy.x);
                        rush = { dx:Math.cos(aim),dy:Math.sin(aim),range:RUSH_SPEED*RUSH_DURATION };
                    }
                    enemy.cast = { kind, remaining:rush ? 0.62 : rain || triple || special ? 0.55 : volley.length ? 0.65 : 1.15,
                        volley, areas, ...(rush && { rush }) };
                } else if(!enemy.elder && enemy.cooldown<=0 && distance<enemy.r+player.r+(endless ? 2 : 0)) {
                    enemy.cooldown = 0.75;
                    hurt(enemy.damage ?? 8,'追兵近身攻击');
                }
            }
            if(state.phase === 'story') return;
        }
        if(state.phase === 'dead') return;
        for(let i=state.projectiles.length-1;i>=0;i--) {
            const b = state.projectiles[i], x = b.x, y = b.y;
            if(!b.hostile) spells.steerSword(b,dt);
            b.x += b.vx*dt; b.y += b.vy*dt; b.life -= dt;
            if(b.life <= 0 || rules.isWallTile(config,grid,Math.floor(b.x/config.TILE),Math.floor(b.y/config.TILE))) {
                state.projectiles.splice(i,1); continue;
            }
            if(b.hostile) {
                if(rules.segDist2(x,y,b.x,b.y,player.x,player.y) < (b.radius+player.r)**2) {
                    hurt(b.damage,b.source); state.projectiles.splice(i,1);
                    if(state.phase === 'dead' || state.phase === 'story') return;
                }
                continue;
            }
            spells.traceSword(b,x,y);
            for(const target of state.enemies) {
                if(target.dead || b.hits.includes(target.id) || rules.segDist2(x,y,b.x,b.y,target.x,target.y) >= (b.radius+target.r)**2) continue;
                b.hits.push(target.id);
                spells.swordHit(target,b);
                damageEnemy(target,b.damage);
                if(b.hits.length > b.pierce) { state.projectiles.splice(i,1); break; }
            }
        }
        if(!endless && bosses.length && bosses.every(boss=>boss.dead)) {
            if(prologue) { player.hp = 0; startStory('aftermath'); return; }
            state.phase = 'exit'; state.notice = '法阵已开 · 返回中央撤离';
            state.enemies.length = 0; state.projectiles.length = 0; state.effects.length = 0;
            if(campaign) { state.warnings.length = 0; state.hazards.length = 0; }
        } else {
            for(let i=state.enemies.length-1;i>=0;i--) if(state.enemies[i].dead) state.enemies.splice(i,1);
        }
    }
    const eligibleForUpgrade = () => !prologue && ['survive','elder'].includes(state.phase);
    const pendingBreak = () => eligibleForUpgrade() ? pendingBreakthrough(player.weapons,player.breakthroughs) : null;
    return {
        state,
        hasPendingBreakthrough: () => !!pendingBreak(),
        advance(seconds,x,y) {
            if(state.offer.length || state.phase === 'story' || state.phase === 'path') return;
            const length = Math.max(1,Math.hypot(x,y));
            clock.advance(seconds,state,dt => tick(dt,x/length,y/length));
        },
        storyLine() {
            const story = prologue?.story;
            if(!story) return null;
            const [speaker,text] = PROLOGUE_STORY[story.kind][story.index];
            return { speaker,text };
        },
        advanceStory() {
            const story = prologue?.story;
            if(!story) return false;
            if(++story.index === PROLOGUE_STORY[story.kind].length) {
                prologue.story = null;
                state.phase = story.kind === 'meeting' ? 'elder' : 'path';
            }
            clock.reset();
            return true;
        },
        beginCampaign(school) {
            if(!prologue || state.phase !== 'path' || !Object.hasOwn(schoolNames,school)) return null;
            return createArenaCombat(seed,school,'campaign',undefined,'afterPrologue');
        },
        openUpgrade() {
            if(!eligibleForUpgrade() || state.offer.length) return false;
            const breakthroughs = pendingBreak() ?? [];
            if(!breakthroughs.length && !state.pendingLevels) return false;
            const upgrades = UPGRADES.filter(card => card.id === 'sword' ? player.swordLevel > 0 && player.swordLevel < card.cap : taken[card.id] < card.cap)
                .map(card => ({ ...card, w:card.weight }));
            for(const [id,title] of Object.entries(schoolNames)){
                if(id === 'sword' && player.swordLevel) continue;
                const level = player.weapons[id] || 0;
                if(level < 14) upgrades.push({ id, title:level ? title + '精进' : '新修 · ' + title, description:level ? '功法升一层' : '习得功法', w:level ? 130 : 60 });
            }
            state.offer = [...breakthroughs,...(state.pendingLevels ? rules.drawWeighted(upgrades,3-breakthroughs.length,cardsRandom) : [])];
            if(!state.offer.length) return false;
            clock.reset();
            return true;
        },
        chooseUpgrade(index) {
            if(!Number.isInteger(index)) return false;
            const card = state.offer[index];
            if(!card || (!card.school && !state.pendingLevels)) return false;
            state.offer = [];
            if(card.school) {
                (player.breakthroughs[card.school] ??= {})[card.level] = card.id;
                director?.onUpgrade();
                return true;
            }
            state.pendingLevels--;
            if(Object.hasOwn(schoolNames,card.id)) {
                player.weapons[card.id] = (player.weapons[card.id] || 0)+1;
                player.swordLevel = player.weapons.sword || 0;
            } else taken[card.id]++;
            if(card.id === 'dmg') damageScale *= 1.18;
            if(card.id === 'cd') cooldownScale *= 0.87;
            if(card.id === 'armor') armorScale *= 0.88;
            director?.onUpgrade();
            return true;
        },
        summary() {
            if(!endless || state.phase!=='dead') return null;
            return { seed, school, wave:endless.wave, elders:endless.elders, seconds:Math.floor(state.time+1e-9),
                kills:state.kills, score:state.score, level:player.level, cause:deathCause, node:trial.chosen?.name ?? null,
                frostSword:trial.frostSword, fireThunder:trial.fireThunder };
        },
        checkpoint() {
            if(!campaign || prologue || state.phase!=='clear' || stage>=CAMPAIGN_END) return null;
            const { hp,maxHp,level,xp,xpNeed,swordLevel,weapons,breakthroughs } = player;
            return { version:2, seed, school, stage:stage+1, player:{ hp:Math.min(maxHp,hp+maxHp*0.4),maxHp,level,xp,xpNeed,swordLevel,weapons:{...weapons},
                breakthroughs:readBreakthroughs(breakthroughs,weapons) },
                taken:{...taken}, pendingLevels:state.pendingLevels, score:state.score, kills:state.kills, cardDraws };
        },
        resetClock() { clock.reset(); },
    };
}
