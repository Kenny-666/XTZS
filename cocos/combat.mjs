import rules from '../game-rules.js';

const config = { TILE:44, COLS:80, ROWS:62 };
const sword = rules.swordStats(1);
const ACTIVE_CAP = 30;
const TRIAL_TIME = 180;

export function createArenaCombat(seed = 42) {
    const grid = rules.buildArena(config, rules.randomStream(seed, 'map:1'));
    const rng = rules.randomStream(seed, 'combat:1');
    const player = { x:284, y:1364, r:13, hp:200, maxHp:200, inv:0 };
    const trial = rules.createSwordTrial(config, grid, player);
    const altar = { x:1782, y:1386 };
    const state = { config, grid, player, trial, altar, time:0, kills:0, hitstop:0,
        enemies:[], projectiles:[], phase:'survive', notice:'' };
    const clock = rules.createSimulationClock();
    let id = 0, spawnCd = 0, swordCd = 0, boss, exitStay = 0;

    function spawn(x, y, elder = false) {
        const r = elder ? 34 : 14;
        if(state.enemies.length >= ACTIVE_CAP || rules.circleHitsWall(config,grid,x,y,r)) return;
        const entity = { id:++id, x,y,r, hp:elder ? 3000 : 30, elder, cooldown:elder ? 2.2 : 0, cast:null };
        state.enemies.push(entity);
        return entity;
    }
    function shot(origin, angle, hostile) {
        const speed = hostile ? 205 : sword.spd;
        state.projectiles.push({ x:origin.x,y:origin.y, vx:Math.cos(angle)*speed,vy:Math.sin(angle)*speed,
            life:hostile ? 7 : sword.life, radius:hostile ? 10 : sword.r, hostile, hits:[] });
    }
    function hurt(damage) {
        if(player.inv > 0) return;
        player.hp = Math.max(0,player.hp - damage);
        player.inv = 0.6;
        if(!player.hp) state.phase = 'dead';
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
            if(state.time >= TRIAL_TIME) {
                if(state.enemies.length === ACTIVE_CAP) state.enemies.shift();
                boss = spawn(altar.x,altar.y-30,true);
                if(boss) { state.phase = 'elder'; state.notice = '剑冢长老降临'; }
            }
        }
        spawnCd -= dt;
        if(spawnCd <= 0) {
            const angle = rng()*Math.PI*2;
            spawn(player.x+420*Math.cos(angle),player.y+420*Math.sin(angle));
            spawnCd = state.phase === 'elder' ? 2.2 : 0.85;
        }
        swordCd -= dt;
        if(swordCd <= 0) {
            const target = rules.nearestEnemy(state.enemies,player.x,player.y,310,null);
            if(target) { shot(player,Math.atan2(target.y-player.y,target.x-player.x),false); swordCd = sword.cd; }
            else swordCd = 0;
        }
        for(const enemy of state.enemies) {
            const dx = player.x-enemy.x, dy = player.y-enemy.y, distance = Math.hypot(dx,dy) || 1;
            if(enemy.cast) {
                enemy.cast.remaining -= dt;
                if(enemy.cast.remaining <= 0) {
                    for(const angle of enemy.cast.volley) shot(enemy,angle,true);
                    enemy.cast = null;
                }
            } else {
                const speed = enemy.elder ? (distance > 205 ? 82 : 0) : 83;
                rules.moveEntity(config,grid,enemy,dx/distance*speed*dt,dy/distance*speed*dt,enemy.r);
                enemy.cooldown -= dt;
                if(enemy.elder && enemy.cooldown <= 0 && distance < 550) {
                    enemy.sequence = (enemy.sequence || 0)+1;
                    const gap = trial.chosen?.name === '破阵' && !trial.widened ? 2 : 1;
                    if(gap === 2) trial.widened = true;
                    enemy.cast = { remaining:0.65, volley:rules.bossVolley('swordLanes',Math.atan2(dy,dx),enemy.hp<1500?2:1,enemy.sequence,gap) };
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
                    hurt(16); state.projectiles.splice(i,1);
                    if(state.phase === 'dead') return;
                }
                continue;
            }
            for(const target of state.enemies) {
                if(target.dead || b.hits.includes(target.id) || rules.segDist2(x,y,b.x,b.y,target.x,target.y) >= (b.radius+target.r)**2) continue;
                b.hits.push(target.id); target.hp -= sword.dmg*0.88;
                if(target.hp <= 0) { target.dead = true; state.kills++; }
                if(b.hits.length > sword.pierce) { state.projectiles.splice(i,1); break; }
            }
        }
        if(boss?.dead) {
            state.phase = 'exit'; state.notice = '法阵已开 · 返回中央撤离';
            state.enemies.length = 0; state.projectiles.length = 0;
        } else {
            for(let i=state.enemies.length-1;i>=0;i--) if(state.enemies[i].dead) state.enemies.splice(i,1);
        }
    }
    return {
        state,
        advance(seconds,x,y) {
            const length = Math.max(1,Math.hypot(x,y));
            clock.advance(seconds,state,dt => tick(dt,x/length,y/length));
        },
        resetClock() { clock.reset(); },
    };
}
