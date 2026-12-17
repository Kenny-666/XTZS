import rules from '../game-rules.js';

export const schoolNames = { sword:'飞剑', talisman:'赤阳符', frost:'玄冰诀', thunder:'紫雷诀', qi:'罡气阵' };

export function createTrialSpells(state, damage, shot) {
    const cooldowns = {};
    const durations = {};
    const progress = state.spellCooldowns = {};
    const { player, enemies, effects, config, grid } = state;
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
    return {
        swordHit(enemy, projectile) {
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
            for(const enemy of enemies) {
                const burn = Math.min(dt,enemy.burn || 0);
                if(burn) { enemy.burn -= burn; damage(enemy,burn*enemy.burnDps); }
                enemy.frozenFor = Math.max(0,(enemy.frozenFor || 0)-dt);
                enemy.chillFor = Math.max(0,(enemy.chillFor || 0)-dt);
                if(!enemy.chillFor) enemy.cold = 0;
            }
            for(const [kind,level] of Object.entries(player.weapons)) {
                cooldowns[kind]=Math.max(0,(cooldowns[kind] || 0)-dt);
                progress[kind]=cooldowns[kind]>0 ? cooldowns[kind]/durations[kind] : 0;
                if(cooldowns[kind]>0) continue;
                const st=rules.schoolStats(kind,level);
                const range=kind==='qi'?st.radius:kind==='thunder'?st.range:kind==='frost'?st.veinLen:kind==='talisman'?430:310;
                const target=kind==='qi' ? enemies.find(enemy => !enemy.dead && !enemy.idle && Math.hypot(enemy.x-player.x,enemy.y-player.y) < range+enemy.r)
                    : kind==='sword' ? swordTarget(range) : near(player.x,player.y,range,null);
                if(!target) continue;
                cooldowns[kind]=durations[kind]=(st.tick || st.cd)*cooldownScale;
                progress[kind]=1;
                switch(kind){
                    case 'sword': {
                        const angle=Math.atan2(target.y-player.y,target.x-player.x);
                        for(let i=0;i<st.count;i++) shot(player,angle+(i-(st.count-1)/2)*0.16,false);
                        break;
                    }
                    case 'talisman': {
                        const seen=[];
                        for(let i=0;i<st.count;i++){
                            const aim=near(player.x,player.y,range,seen);
                            if(!aim) break;
                            seen.push(aim.id);
                            mark(kind,aim.x,aim.y,st.blast);
                            around(aim.x,aim.y,st.blast,enemy=>{
                                enemy.burn=2;
                                enemy.burnDps=st.burn*damageScale;
                                damage(enemy,st.dmg*damageScale);
                            });
                        }
                        break;
                    }
                    case 'frost': {
                        const angle=Math.atan2(target.y-player.y,target.x-player.x);
                        const x=player.x+Math.cos(angle)*st.veinLen, y=player.y+Math.sin(angle)*st.veinLen;
                        mark(kind,player.x,player.y,26,0.32,{x,y});
                        for(const enemy of enemies){
                            if(enemy.dead || rules.segDist2(player.x,player.y,x,y,enemy.x,enemy.y) >= (26+enemy.r)**2) continue;
                            const dx=enemy.x-player.x,dy=enemy.y-player.y;
                            if(!clearSegment(player.x,player.y,dx,dy)) continue;
                            enemy.chillFor=1.8;
                            enemy.cold=(enemy.cold || 0)+(player.weapons.sword && !enemy.elder ? 3 : st.chill);
                            damage(enemy,st.dmg*damageScale);
                            if(!enemy.elder && !enemy.dead && enemy.cold>=3){
                                enemy.cold=0; enemy.frozenFor=0.75;
                                mark(kind,enemy.x,enemy.y,60);
                                around(enemy.x,enemy.y,60,e=>damage(e,st.dmg*2.2*damageScale));
                            }
                        }
                        break;
                    }
                    case 'thunder': {
                        const seen=[];
                        let from=player, aim=target, burnOrigin=null;
                        for(let i=0;i<st.chain && aim;i++){
                            mark(kind,from.x,from.y,0,0.22,{ x:aim.x,y:aim.y });
                            if(!burnOrigin && player.weapons.talisman && aim.burn>0) burnOrigin=aim;
                            damage(aim,st.dmg*damageScale);
                            seen.push(aim.id); from=aim;
                            aim=near(from.x,from.y,230,seen);
                        }
                        if(burnOrigin){
                            const extra=near(burnOrigin.x,burnOrigin.y,230,seen);
                            if(extra){
                                state.trial.fireThunder++;
                                damage(extra,st.dmg*damageScale);
                                mark(kind,burnOrigin.x,burnOrigin.y,0,0.32,{ x:extra.x,y:extra.y });
                            }
                        }
                        break;
                    }
                    case 'qi':
                        mark(kind,player.x,player.y,st.radius,0.30);
                        around(player.x,player.y,st.radius,enemy=>damage(enemy,st.dmg*damageScale));
                        break;
                }
            }
        },
    };
}
