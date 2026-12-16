import rules from '../game-rules.js';

export const schoolNames = { sword:'飞剑', talisman:'赤阳符', frost:'玄冰诀', thunder:'紫雷诀', qi:'罡气阵' };

export function createTrialSpells(state, damage, shot) {
    const cooldowns = {};
    const { player, enemies, effects, config, grid } = state;
    function mark(kind, x, y, radius, ttl = 0.25, to) {
        if(effects.length < 80) effects.push({ kind,x,y,radius,ttl,to });
    }
    function near(x,y,r,ignore) {
        return rules.nearestEnemy(enemies,x,y,r,ignore);
    }
    function around(x,y,r,fn) {
        for(const target of enemies) if(!target.dead && Math.hypot(target.x-x,target.y-y) < r+target.r) fn(target);
    }
    return {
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
                cooldowns[kind]=(cooldowns[kind] || 0)-dt;
                if(cooldowns[kind]>0) continue;
                const st=rules.schoolStats(kind,level);
                const range=kind==='qi'?st.radius:kind==='thunder'?st.range:kind==='frost'?st.veinLen:kind==='talisman'?430:310;
                const target=kind==='qi' ? enemies.find(enemy => !enemy.dead && !enemy.idle && Math.hypot(enemy.x-player.x,enemy.y-player.y) < range+enemy.r)
                    : near(player.x,player.y,range,null);
                if(!target){ cooldowns[kind]=0; continue; }
                cooldowns[kind]=(st.tick || st.cd)*cooldownScale;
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
                            const steps=Math.ceil(Math.hypot(dx,dy)/(config.TILE/3));
                            let blocked=false;
                            for(let j=1;j<steps;j++) if(rules.isWallTile(config,grid,Math.floor((player.x+dx*j/steps)/config.TILE),Math.floor((player.y+dy*j/steps)/config.TILE))){blocked=true;break;}
                            if(blocked) continue;
                            enemy.chillFor=1.8;
                            enemy.cold=(enemy.cold || 0)+st.chill;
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
                        let from=player, aim=target;
                        for(let i=0;i<st.chain && aim;i++){
                            mark(kind,from.x,from.y,0,0.22,{ x:aim.x,y:aim.y });
                            damage(aim,st.dmg*damageScale);
                            seen.push(aim.id); from=aim;
                            aim=near(from.x,from.y,230,seen);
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
