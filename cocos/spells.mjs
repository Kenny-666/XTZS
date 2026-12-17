import rules from '../game-rules.js';
import { schoolModifiers } from './breakthroughs.mjs';

export const schoolNames = { sword:'飞剑', talisman:'赤阳符', frost:'玄冰诀', thunder:'紫雷诀', qi:'罡气阵' };

export function createTrialSpells(state, damage, shot) {
    const cooldowns = {};
    const durations = {};
    const progress = state.spellCooldowns = {};
    const { player, enemies, effects, config, grid } = state;
    const zones = [];
    let deferredBurns = null;
    let swordPulse = 0, daoLast = -Infinity, reactionDepth = 0, qiHits = 0;
    const modifiers = kind => schoolModifiers(player.breakthroughs,kind);
    const qiRadius = (st,mod) => Math.min(210,st.radius*(1+(mod.full?0.35:0)+(mod.dao?0.40:0))*(mod.small==='qi_eight'?1.18:1));
    function mark(kind, x, y, radius, ttl = 0.25, to) {
        if(effects.length < 80) effects.push({ kind,x,y,radius,ttl,to });
    }
    function near(x,y,r,ignore) {
        return rules.nearestEnemy(enemies,x,y,r,ignore);
    }
    function swordTarget(range) {
        if(player.weapons.frost){
            const shells = enemies.filter(enemy => enemy.frozenFor > 0 &&
                clearSegment(player.x,player.y,enemy.x-player.x,enemy.y-player.y));
            const shell = rules.nearestEnemy(shells,player.x,player.y,range,null);
            if(shell) return shell;
        }
        return near(player.x,player.y,range,null);
    }
    function around(x,y,r,fn) {
        for(const target of enemies) if(!target.dead && Math.hypot(target.x-x,target.y-y) < r+target.r) fn(target);
    }
    function clearSegment(x,y,dx,dy) {
        const steps=Math.ceil(Math.hypot(dx,dy)/(config.TILE/3));
        for(let i=1;i<steps;i++) if(rules.isWallTile(config,grid,Math.floor((x+dx*i/steps)/config.TILE),Math.floor((y+dy*i/steps)/config.TILE))) return false;
        return true;
    }
    function applyBurn(enemy, duration, dps) {
        if(deferredBurns) { deferredBurns.push([enemy,duration,dps]); return; }
        enemy.burn = Math.max(enemy.burn || 0,duration);
        enemy.burnDps = Math.max(enemy.burnDps || 0,dps);
    }
    function secondarySword(origin, target, damage, hits = []) {
        shot(origin,Math.atan2(target.y-origin.y,target.x-origin.x),false,{ secondary:true,damage,hits });
    }
    return {
        enemyKilled(enemy, damageScale = 1) {
            const sword = modifiers('sword');
            if(sword.dao && state.time-daoLast>=0.055) {
                daoLast = state.time;
                const target = near(enemy.x,enemy.y,420,null);
                if(target) secondarySword(enemy,target,rules.swordStats(player.weapons.sword).dmg*0.6*0.88);
            }
            const fire = modifiers('talisman');
            if(!fire.big || !(enemy.burn>0) || reactionDepth>=3) return;
            const radius = 110*(fire.dao?1.5:1);
            mark('talisman',enemy.x,enemy.y,radius,0.38);
            reactionDepth++;
            around(enemy.x,enemy.y,radius,other=>damage(other,Math.max(28,enemy.burnDps*2)));
            reactionDepth--;
            around(enemy.x,enemy.y,radius+20,other=>applyBurn(other,2,10*fire.damage*damageScale));
        },
        enemySpeedScale(enemy) {
            const frost = modifiers('frost');
            const chill = !enemy.chillFor ? 1 : frost.full ? 1-Math.min(0.84,enemy.cold*0.28) : 0.62;
            const qi = modifiers('qi');
            return qi.big && Math.hypot(enemy.x-player.x,enemy.y-player.y)<qiRadius(rules.schoolStats('qi',player.weapons.qi),qi) ? chill*0.75 : chill;
        },
        steerSword(projectile, dt) {
            if(!projectile.home || projectile.turnLeft<=0) return;
            const target = near(projectile.x,projectile.y,projectile.lockRange,projectile.hits);
            if(!target) return;
            const current = Math.atan2(projectile.vy,projectile.vx);
            const wanted = Math.atan2(target.y-projectile.y,target.x-projectile.x);
            const diff = Math.atan2(Math.sin(wanted-current),Math.cos(wanted-current));
            const limit = Math.min(projectile.home*dt,projectile.turnLeft);
            const turn = Math.max(-limit,Math.min(limit,diff));
            const speed = Math.hypot(projectile.vx,projectile.vy);
            projectile.turnLeft -= Math.abs(turn);
            projectile.vx = Math.cos(current+turn)*speed;
            projectile.vy = Math.sin(current+turn)*speed;
        },
        traceSword(projectile,x,y) {
            if(modifiers('sword').small!=='sw_trace' || (projectile.nextTrace ?? 0)>state.time || zones.length>=18) return;
            projectile.nextTrace = state.time+0.13;
            zones.push({ x,y,until:state.time+1.2,next:state.time+0.4,damage:projectile.damage*0.18 });
            mark('sword',x,y,17,1.2);
        },
        swordHit(enemy, projectile) {
            if(modifiers('sword').small==='sw_split' && !projectile.secondary && (projectile.splits || 0)<2) {
                const target = near(enemy.x,enemy.y,320,projectile.hits);
                if(target) {
                    projectile.splits = (projectile.splits || 0)+1;
                    secondarySword(enemy,target,projectile.damage*0.55,[...projectile.hits]);
                }
            }
            if(!player.weapons.frost || !(enemy.frozenFor > 0)) return;
            enemy.frozenFor=0; enemy.chillFor=0; enemy.cold=0;
            state.trial.frostSword++;
            const angle=Math.atan2(projectile.vy,projectile.vx), cx=Math.cos(angle), cy=Math.sin(angle);
            mark('frost',enemy.x-cy*96,enemy.y+cx*96,0,0.28,{ x:enemy.x+cy*96,y:enemy.y-cx*96 });
            for(const other of enemies) {
                if(other===enemy || other.dead || other.idle) continue;
                const dx=other.x-enemy.x, dy=other.y-enemy.y;
                if(dx*dx+dy*dy>104**2 || Math.abs(dx*cx+dy*cy)>32+other.r) continue;
                if(clearSegment(enemy.x,enemy.y,dx,dy)) damage(other,projectile.damage*0.5);
            }
        },
        update(dt, damageScale, cooldownScale) {
            for(let i=effects.length-1;i>=0;i--) if((effects[i].ttl-=dt)<=0) effects.splice(i,1);
            deferredBurns = [];
            for(const enemy of enemies) {
                const burn = Math.min(dt,enemy.burn || 0);
                if(burn && !enemy.dead) {
                    damage(enemy,burn*enemy.burnDps);
                    enemy.burn -= burn;
                    if(enemy.burn<=0) enemy.burnDps=0;
                }
                enemy.frozenFor = Math.max(0,(enemy.frozenFor || 0)-dt);
                enemy.chillFor = Math.max(0,(enemy.chillFor || 0)-dt);
                if(!enemy.chillFor) enemy.cold = 0;
            }
            const ignitions = deferredBurns;
            deferredBurns = null;
            for(const [enemy,duration,dps] of ignitions) {
                if(!enemy.dead) applyBurn(enemy,duration,dps);
            }
            for(let i=zones.length-1;i>=0;i--) {
                const zone = zones[i];
                if(zone.next<=state.time+1e-9 && zone.next<=zone.until+1e-9) {
                    zone.next += 0.4;
                    around(zone.x,zone.y,17,enemy=>damage(enemy,zone.damage));
                }
                if(zone.until<=state.time+1e-9) zones.splice(i,1);
            }
            const sword = modifiers('sword');
            if(sword.big) {
                swordPulse -= dt;
                if(swordPulse<=1e-9) {
                    swordPulse += 4*(sword.dao?0.65:1);
                    for(let i=0;i<12;i++) shot(player,i*Math.PI/6,false,{ orbit:true });
                }
            }
            for(const [kind,level] of Object.entries(player.weapons)) {
                const mod = modifiers(kind);
                const power = damageScale*mod.damage;
                const st = rules.schoolStats(kind,level);
                const radius = kind==='qi' ? qiRadius(st,mod) : 0;
                const interval = (st.tick || st.cd)*cooldownScale*mod.interval;
                if(kind==='qi' && mod.dao) {
                    cooldowns.inner = Math.max(0,(cooldowns.inner || 0)-dt);
                    if(cooldowns.inner<=1e-9) {
                        const inner = radius*0.45;
                        const targets = enemies.filter(enemy => !enemy.dead && !enemy.idle && Math.hypot(enemy.x-player.x,enemy.y-player.y) < inner+enemy.r);
                        if(targets.length) {
                            cooldowns.inner = Math.max(0.05,interval*0.5);
                            mark(kind,player.x,player.y,inner,0.15);
                            for(const enemy of targets) damage(enemy,st.dmg*power*0.55);
                        }
                    }
                }
                cooldowns[kind]=Math.max(0,(cooldowns[kind] || 0)-dt);
                progress[kind]=cooldowns[kind]>0 ? cooldowns[kind]/durations[kind] : 0;
                if(cooldowns[kind]>0) continue;
                const range=kind==='qi'?radius:kind==='thunder'?st.range:kind==='frost'?st.veinLen:kind==='talisman'?430:310;
                const target=kind==='qi' ? enemies.find(enemy => !enemy.dead && !enemy.idle && Math.hypot(enemy.x-player.x,enemy.y-player.y) < range)   /* v0.92：与网页版一致，阵内判定不含敌人半径 */
                    : kind==='sword' ? swordTarget(range) : near(player.x,player.y,range,null);
                if(!target) continue;
                cooldowns[kind]=durations[kind]=interval;
                progress[kind]=1;
                switch(kind){
                    case 'sword': {
                        const angle=Math.atan2(target.y-player.y,target.x-player.x);
                        for(let i=0;i<st.count;i++) shot(player,angle+(i-(st.count-1)/2)*0.16,false);
                        break;
                    }
                    case 'talisman': {
                        const seen=[];
                        const count=Math.min(8,st.count+(mod.small==='fu_array'?2:0)+(mod.dao?2:0));
                        const blast=st.blast*(1+(mod.full?0.25:0)+(mod.dao?0.40:0));
                        for(let i=0;i<count;i++){
                            const aim=near(player.x,player.y,range,seen);
                            if(!aim) break;
                            seen.push(aim.id);
                            mark(kind,aim.x,aim.y,blast);
                            around(aim.x,aim.y,blast,enemy=>{
                                const duration=mod.full?3.5:2;
                                const dps=st.burn*power*(mod.dao?1.4:1)*(mod.big?2:1);
                                if(mod.big) applyBurn(enemy,duration,dps);
                                else { enemy.burn=duration; enemy.burnDps=dps; }
                                damage(enemy,st.dmg*power*(mod.small==='fu_burnfast'?0.92:1));
                            });
                        }
                        break;
                    }
                    case 'frost': {
                        const angle=Math.atan2(target.y-player.y,target.x-player.x);
                        const width=mod.full?34:26;
                        const threshold=mod.small==='ice_abyss'?2:3;
                        const angles=[angle,...(mod.big?[angle-0.28]:[]),...(mod.full?[angle+0.28]:[])];
                        const segments=angles.map(a=>({ x:player.x+Math.cos(a)*st.veinLen,y:player.y+Math.sin(a)*st.veinLen }));
                        for(const end of segments) mark(kind,player.x,player.y,width,0.32,end);
                        for(const enemy of enemies){
                            if(enemy.dead || !segments.some(({x,y})=>rules.segDist2(player.x,player.y,x,y,enemy.x,enemy.y)<(width+enemy.r)**2)) continue;
                            const dx=enemy.x-player.x,dy=enemy.y-player.y;
                            if(!clearSegment(player.x,player.y,dx,dy)) continue;
                            enemy.chillFor=1.8;
                            enemy.cold=(enemy.cold || 0)+(player.weapons.sword && !enemy.elder ? threshold : st.chill+(mod.small==='ice_abyss'?1:0));
                            damage(enemy,st.dmg*power);
                            if(!enemy.elder && !enemy.dead && enemy.cold>=threshold){
                                enemy.cold=0; enemy.frozenFor=0.75;
                                const impact=mod.small==='ice_knock';
                                const shock=60*(impact?1.2:1)*(mod.dao?1.5:1);
                                mark(kind,enemy.x,enemy.y,shock);
                                around(enemy.x,enemy.y,shock,e=>{
                                    damage(e,st.dmg*2.2*power*(impact?1.5:1));
                                    if(mod.big && !e.elder && !e.dead) { e.frozenFor=0.75; e.cold=0; }
                                });
                            }
                        }
                        break;
                    }
                    case 'thunder': {
                        const seen=[];
                        let from=player, aim=target, burnOrigin=null;
                        const chain=Math.max(st.chain,mod.big?30:0)+(mod.small==='th_dual'?3:0)+(mod.full?3:0)+(mod.dao?7:0);
                        for(let i=0;i<chain && aim;i++){
                            mark(kind,from.x,from.y,0,0.22,{ x:aim.x,y:aim.y });
                            if(!burnOrigin && player.weapons.talisman && aim.burn>0) burnOrigin=aim;
                            damage(aim,st.dmg*power*(mod.big?1+0.08*i:1));
                            if(mod.small==='th_fall') {
                                mark(kind,aim.x,aim.y,58);
                                around(aim.x,aim.y,58,enemy=>damage(enemy,st.dmg*power*0.6));
                            }
                            seen.push(aim.id); from=aim;
                            aim=near(from.x,from.y,230,seen);
                        }
                        if(burnOrigin){
                            const extra=near(burnOrigin.x,burnOrigin.y,230,seen);
                            if(extra){
                                state.trial.fireThunder++;
                                damage(extra,st.dmg*power);
                                mark(kind,burnOrigin.x,burnOrigin.y,0,0.32,{ x:extra.x,y:extra.y });
                            }
                        }
                        break;
                    }
                    case 'qi':
                        mark(kind,player.x,player.y,radius,0.30);
                        /* v0.92：阵内判定不含敌人半径，与网页版 d2 < R2 对齐 */
                        for(const enemy of enemies) if(!enemy.dead && Math.hypot(enemy.x-player.x,enemy.y-player.y) < radius){
                            const heavy=mod.full && ++qiHits%3===0;
                            if(heavy) mark(kind,player.x,player.y,radius*0.86,0.30);
                            damage(enemy,st.dmg*power*(heavy?2.2:1));
                        }
                        break;
                }
            }
        },
    };
}
