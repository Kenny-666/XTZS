import rules from '../game-rules.js';
import { createTrialSpells, schoolNames } from './spells.mjs';

const config = { TILE:44, COLS:80, ROWS:62, stageQuotaBase:1000, stageQuotaMul:1.15, stageGrace:360 };
const CAMPAIGN_END = 63;
const ELDER_SKILLS = ['swordLanes','fireLine','frostFan','summon','poisonPool','bellRing'];

const ACTIVE_CAP = 30;
const TRIAL_TIME = 180;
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
        if(save?.version!==1 || !whole(save.seed,0,0xffffffff) || !Object.hasOwn(schoolNames,save.school) ||
            !whole(save.stage,2,CAMPAIGN_END) || !p || p.maxHp!==200 || !(p.hp>0 && p.hp<=200) || typeof p.hp!=='number' ||
            !whole(p.level,1,1000) || !whole(p.xp,0,10000000) || p.xpNeed!==(p.level===1?15:rules.xpNeedOf(p.level)) || p.xp>=p.xpNeed ||
            !p.weapons || !Object.hasOwn(p.weapons,save.school) ||
            !Object.entries(p.weapons).every(([key,value])=>Object.hasOwn(schoolNames,key) && whole(value,1,14)) ||
            p.swordLevel!==(p.weapons.sword || 0) || !t || !whole(t.dmg,0,8) || !whole(t.cd,0,8) || !whole(t.armor,0,6) ||
            !whole(save.pendingLevels,0,1000) || !whole(save.cardDraws,0,100000) ||
            !whole(save.kills,0,10000000) || !whole(save.score,0,1000000000)) return null;
        const { hp,maxHp,level,xp,xpNeed,swordLevel,weapons } = p;
        return { version:1, seed:save.seed, school:save.school, stage:save.stage, player:{hp,maxHp,level,xp,xpNeed,swordLevel,weapons},
            taken:{ dmg:t.dmg,cd:t.cd,armor:t.armor }, pendingLevels:save.pendingLevels, cardDraws:save.cardDraws,kills:save.kills,score:save.score };
    } catch { return null; }
}

export function createArenaCombat(seed = 42, school = 'sword', mode = 'trial', checkpoint) {
    const stage = checkpoint?.stage || 1;
    const campaign = mode === 'campaign';
    const goal = campaign ? rules.stageGoal(config,stage,null,false) : { quota:null, seconds:TRIAL_TIME };
    const roster = campaign ? rules.stageSectIdxs(stage) : [0];
    if(!Object.hasOwn(schoolNames,school)) throw new RangeError('Unknown starting school');
    const grid = rules.buildArena(config, rules.randomStream(seed, 'map:' + stage));
    const rng = rules.randomStream(seed, 'combat:' + stage);
    const draw = rules.randomStream(seed,'cards');
    let cardDraws = checkpoint?.cardDraws || 0;
    for(let i=0;i<cardDraws;i++) draw();
    const cardsRandom = () => { cardDraws++; return draw(); };
    const player = { x:284, y:1364, r:13, hp:200, maxHp:200, inv:0, level:1, xp:0, xpNeed:15, swordLevel:school === 'sword' ? 1 : 0, weapons:{ [school]:1 } };
    if(checkpoint) Object.assign(player,checkpoint.player,{ weapons:{...checkpoint.player.weapons} });
    const trial = rules.createSwordTrial(config, grid, player);
    if(campaign) trial.nodes = [];
    const altar = { x:1782, y:1386 };
    const state = { config, grid, player, trial, altar, time:0, kills:0, hitstop:0,
        enemies:[], projectiles:[], effects:[], phase:'survive', notice:'', pendingLevels:checkpoint?.pendingLevels || 0, offer:[], score:checkpoint?.score || 0, stage, goal, roster, mode, stageKills:0 };
    if(checkpoint) state.kills = checkpoint.kills;
    const taken = { dmg:0, cd:0, armor:0, ...checkpoint?.taken };
    let damageScale = 1.18**taken.dmg, cooldownScale = 0.87**taken.cd, armorScale = 0.88**taken.armor;
    const clock = rules.createSimulationClock();
    let id = 0, spawnCd = 0, exitStay = 0;
    const bosses = [];
    const spells = createTrialSpells(state, damageEnemy, shot);

    function spawn(x, y, elder = false, sect = 0) {
        const r = elder ? 34 : 14;
        if(state.enemies.length >= ACTIVE_CAP || rules.circleHitsWall(config,grid,x,y,r)) return;
        const hp = elder ? (campaign ? Math.round(3000 * (1 + (Math.min(stage,45)-1)*0.4) / roster.length) : 3000) : 30;
        const entity = { id:++id, x,y,r, hp,maxHp:hp, elder, sect, cooldown:elder ? 2.2 : 0, cast:null };
        state.enemies.push(entity);
        return entity;
    }
    function shot(origin, angle, hostile) {
        const sword = rules.swordStats(player.weapons.sword || 1);
        const speed = hostile ? 205 : sword.spd;
        state.projectiles.push({ x:origin.x,y:origin.y, vx:Math.cos(angle)*speed,vy:Math.sin(angle)*speed,
            life:hostile ? 7 : sword.life, radius:hostile ? 10 : sword.r, damage:hostile ? 16 : sword.dmg*0.88*damageScale, pierce:sword.pierce, hostile, hits:[] });
    }
    function hurt(damage) {
        if(player.inv > 0) return;
        player.hp = Math.max(0,player.hp - damage*armorScale);
        player.inv = 0.6;
        if(!player.hp) state.phase = 'dead';
    }
    function rewardKill() {
        state.kills++;
        if(state.phase === 'elder') { state.score += 16; return; }
        state.stageKills++;
        player.xp += 8;
        while(player.xp >= player.xpNeed) {
            player.xp -= player.xpNeed;
            player.xpNeed = rules.xpNeedOf(++player.level);
            player.hp = Math.min(player.maxHp,player.hp+8);
            state.pendingLevels++;
        }
    }
    function damageEnemy(target,amount) {
        if(target.dead) return;
        target.hp -= amount;
        if(target.hp <= 0) { target.dead = true; rewardKill(); }
    }
    function tick(dt, dx, dy) {
        if(state.phase === 'dead' || state.phase === 'clear') return;
        state.time += dt;
        player.inv = Math.max(0,player.inv-dt);
        rules.moveEntity(config,grid,player,dx*250*dt,dy*250*dt,player.r);
        if(state.phase === 'exit') {
            exitStay = Math.hypot(player.x-altar.x,player.y-altar.y) < 72 ? exitStay+dt : 0;
            if(exitStay > 0.8) state.phase = 'clear';
            return;
        }
        if(state.phase === 'survive') {
            rules.advanceSwordTrial(trial,player,dt,node => {
                state.notice = `${node.name}阵眼 · 停留 3 秒`;
                for(let i=0;i<8;i++) spawn(node.x+180*Math.cos(i*Math.PI/4),node.y+180*Math.sin(i*Math.PI/4));
            },node => {
                state.notice = `${node.name}阵眼已激活`;
                if(node.name === '回春') player.hp = Math.min(player.maxHp,player.hp+player.maxHp/4);
            });
            if(state.time >= goal.seconds || (goal.quota !== null && state.stageKills >= goal.quota)) {
                while(state.enemies.length > ACTIVE_CAP - roster.length) state.enemies.shift();
                for(const [i,sect] of roster.entries()){
                    const angle = (i / roster.length)*Math.PI*2;
                    const spread = roster.length > 1 ? 104 : 0;
                    const boss = spawn(altar.x+Math.cos(angle)*spread,altar.y-30+Math.sin(angle)*spread,true,sect);
                    if(boss) bosses.push(boss);
                }
                if(bosses.length){ state.phase = 'elder'; state.notice = bosses.length + ' 位长老降临'; }
            }
        }
        spawnCd -= dt;
        if(spawnCd <= 0) {
            const angle = rng()*Math.PI*2;
            spawn(player.x+420*Math.cos(angle),player.y+420*Math.sin(angle));
            spawnCd = state.phase === 'elder' ? 2.2 : 0.85;
        }
        spells.update(dt,damageScale,cooldownScale);
        for(const enemy of state.enemies) {
            if(enemy.dead || enemy.frozenFor > 0) continue;
            const dx = player.x-enemy.x, dy = player.y-enemy.y, distance = Math.hypot(dx,dy) || 1;
            if(enemy.cast) {
                enemy.cast.remaining -= dt;
                if(enemy.cast.remaining <= 0) {
                    for(const angle of enemy.cast.volley) shot(enemy,angle,true);
                    for(const area of enemy.cast.areas){
                        if(enemy.cast.kind==='summon') {
                            if(!rules.areaHits(area,player.x,player.y)) spawn(area.x,area.y);
                        } else if(rules.areaHits(area,player.x,player.y)) hurt(23);
                    }
                    enemy.cast = null;
                    enemy.releasedAt = state.time;
                }
            } else {
                const speed = enemy.elder ? (distance > 205 ? 82 : 0) : 83;
                const step = speed*dt*(enemy.chillFor > 0 ? 0.62 : 1);
                rules.moveEntity(config,grid,enemy,dx/distance*step,dy/distance*step,enemy.r);
                enemy.cooldown -= dt;
                if(enemy.elder && enemy.cooldown <= 0 && distance < 550) {
                    enemy.sequence = (enemy.sequence || 0)+1;
                    const gap = trial.chosen?.name === '破阵' && !trial.widened ? 2 : 1;
                    if(gap === 2) trial.widened = true;
                    const kind = ELDER_SKILLS[enemy.sect];
                    const direction = Math.atan2(dy,dx), phase = enemy.hp < enemy.maxHp / 2 ? 2 : 1;
                    const volley = kind === 'swordLanes' || kind === 'frostFan' ? rules.bossVolley(kind,direction,phase,enemy.sequence,gap) : [];
                    const source = kind === 'summon' ? enemy : player;
                    const areas = volley.length ? [] : rules.bossAreas(kind,source.x,source.y,direction,phase);
                    enemy.cast = { kind, remaining:volley.length ? 0.65 : 1.15, volley, areas };
                    enemy.cooldown = 3.3;
                } else if(!enemy.elder && enemy.cooldown <= 0 && distance < enemy.r+player.r) {
                    enemy.cooldown = 0.75; hurt(8);
                }
            }
        }
        if(state.phase === 'dead') return;
        for(let i=state.projectiles.length-1;i>=0;i--) {
            const b = state.projectiles[i], x = b.x, y = b.y;
            b.x += b.vx*dt; b.y += b.vy*dt; b.life -= dt;
            if(b.life <= 0 || rules.isWallTile(config,grid,Math.floor(b.x/config.TILE),Math.floor(b.y/config.TILE))) {
                state.projectiles.splice(i,1); continue;
            }
            if(b.hostile) {
                if(rules.segDist2(x,y,b.x,b.y,player.x,player.y) < (b.radius+player.r)**2) {
                    hurt(b.damage); state.projectiles.splice(i,1);
                    if(state.phase === 'dead') return;
                }
                continue;
            }
            for(const target of state.enemies) {
                if(target.dead || b.hits.includes(target.id) || rules.segDist2(x,y,b.x,b.y,target.x,target.y) >= (b.radius+target.r)**2) continue;
                b.hits.push(target.id);
                spells.swordHit(target,b);
                damageEnemy(target,b.damage);
                if(b.hits.length > b.pierce) { state.projectiles.splice(i,1); break; }
            }
        }
        if(bosses.length && bosses.every(boss=>boss.dead)) {
            state.phase = 'exit'; state.notice = '法阵已开 · 返回中央撤离';
            state.enemies.length = 0; state.projectiles.length = 0; state.effects.length = 0;
        } else {
            for(let i=state.enemies.length-1;i>=0;i--) if(state.enemies[i].dead) state.enemies.splice(i,1);
        }
    }
    return {
        state,
        advance(seconds,x,y) {
            if(state.offer.length) return;
            const length = Math.max(1,Math.hypot(x,y));
            clock.advance(seconds,state,dt => tick(dt,x/length,y/length));
        },
        openUpgrade() {
            if(!state.pendingLevels || state.offer.length || !['survive','elder'].includes(state.phase)) return false;
            const upgrades = UPGRADES.filter(card => card.id === 'sword' ? player.swordLevel > 0 && player.swordLevel < card.cap : taken[card.id] < card.cap)
                .map(card => ({ ...card, w:card.weight }));
            for(const [id,title] of Object.entries(schoolNames)){
                if(id === 'sword' && player.swordLevel) continue;
                const level = player.weapons[id] || 0;
                if(level < 14) upgrades.push({ id, title:level ? title + '精进' : '新修 · ' + title, description:level ? '功法升一层' : '习得功法', w:level ? 130 : 60 });
            }
            state.offer = rules.drawWeighted(upgrades,3,cardsRandom);
            if(!state.offer.length) return false;
            clock.reset();
            return true;
        },
        chooseUpgrade(index) {
            if(!Number.isInteger(index)) return false;
            const card = state.offer[index];
            if(!card) return false;
            state.offer = [];
            state.pendingLevels--;
            if(Object.hasOwn(schoolNames,card.id)) {
                player.weapons[card.id] = (player.weapons[card.id] || 0)+1;
                player.swordLevel = player.weapons.sword || 0;
            } else taken[card.id]++;
            if(card.id === 'dmg') damageScale *= 1.18;
            if(card.id === 'cd') cooldownScale *= 0.87;
            if(card.id === 'armor') armorScale *= 0.88;
            return true;
        },
        checkpoint() {
            if(!campaign || state.phase!=='clear' || stage>=CAMPAIGN_END) return null;
            const { hp,maxHp,level,xp,xpNeed,swordLevel,weapons } = player;
            return { version:1, seed, school, stage:stage+1, player:{ hp:Math.min(maxHp,hp+maxHp*0.4),maxHp,level,xp,xpNeed,swordLevel,weapons:{...weapons} },
                taken:{...taken}, pendingLevels:state.pendingLevels, score:state.score, kills:state.kills, cardDraws };
        },
        resetClock() { clock.reset(); },
    };
}
