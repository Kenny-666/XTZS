import assert from 'node:assert/strict';
import test from 'node:test';
import rules from '../game-rules.js';
import { createArenaCombat, readArenaCheckpoint } from '../cocos/combat.mjs';
import motion from '../actor-motion.js';

function step(combat, count, x = 0, y = 0) {
    for(let i=0;i<count;i++) combat.advance(1/60,x,y);
}

test('Cocos slice fires automatically and a piercing shot only hits each pursuer once', () => {
    const combat = createArenaCombat();
    const state = combat.state;
    Object.assign(state.player,state.altar);
    const a = { id:888,x:state.player.x+100,y:state.player.y,r:14,hp:30,cooldown:0 };
    const b = { ...a,id:889,x:a.x+35 };
    state.enemies.push(a,b);
    step(combat,15);
    const expected = 30-rules.swordStats(1).dmg*0.88;
    assert.equal(a.hp,expected);
    assert.equal(b.hp,expected);
    step(combat,40);
    assert.ok(state.kills>=2);
});

test('Cocos slice widens the elder volley once, clears threats, and requires a stay in the altar', () => {
    const combat = createArenaCombat();
    const state = combat.state;
    const [node] = state.trial.nodes;
    Object.assign(state.player,{ x:node.x,y:node.y,inv:20 });
    step(combat,180);
    assert.equal(state.trial.chosen,node);
    Object.assign(state.player,{ x:state.altar.x+250,y:state.altar.y,inv:20 });
    state.time=179.99;
    step(combat,1);
    assert.equal(state.phase,'elder');
    const elder = state.enemies.find(e=>e.elder);
    elder.cooldown=0;
    step(combat,1);
    assert.equal(elder.cast.volley.length,2);
    step(combat,50);
    assert.ok(state.projectiles.some(projectile=>projectile.hostile));
    assert.ok(motion.elderPose(elder.cast,elder.releasedAt,state.time).recovery > 0);
    elder.cooldown=0;
    step(combat,1);
    assert.equal(elder.cast.volley.length,4);
    elder.hp=1;
    step(combat,150);
    assert.equal(state.phase,'exit');
    assert.equal(state.enemies.length,0);
    assert.equal(state.projectiles.length,0);
    Object.assign(state.player,state.altar);
    step(combat,40);
    assert.equal(state.phase,'exit');
    step(combat,10);
    assert.equal(state.phase,'clear');
});


function playNaturally(combat,limit,useUpgrades){
    const s = combat.state;
    for(let i=0;i<60*limit && !['clear','dead'].includes(s.phase);i++) {
        if(useUpgrades && combat.openUpgrade()){
            const sword=s.offer.findIndex(card=>card.id==='sword');
            const damage=s.offer.findIndex(card=>card.id==='dmg');
            combat.chooseUpgrade(sword>=0 ? sword : Math.max(0,damage));
        }
        const p=s.player, boss=s.enemies.find(e=>e.elder), target=boss || s.altar;
        let x=target.x-p.x, y=target.y-p.y;
        const distance=Math.hypot(x,y) || 1;
        if(s.phase !== 'exit') {
            const radial=(distance-(boss ? 255 : 300))/90;
            const dx=x/distance, dy=y/distance;
            x=dx*radial-dy; y=dy*radial+dx;
            for(const enemy of s.enemies) {
                const ex=p.x-enemy.x, ey=p.y-enemy.y, gap=Math.hypot(ex,ey) || 1;
                if(gap<145){ x+=ex/gap*(145-gap)/55; y+=ey/gap*(145-gap)/55; }
            }
        }
        const length=Math.hypot(x,y) || 1;
        combat.advance(1/60,x/length,y/length);
    }
}

test('seed 42 naturally survives, defeats the elder and extracts in the Cocos combat slice', () => {
    const combat = createArenaCombat(), s = combat.state;
    playNaturally(combat,300,false);
    assert.equal(s.phase,'clear');
    assert.ok(s.time>=180 && s.time<300);
    assert.ok(s.kills>0);
});


test('Cocos upgrade offers are seeded, pause combat and consume exactly one earned choice', () => {
    const offers = [];
    for(let i=0;i<2;i++) {
        const combat = createArenaCombat(42), s = combat.state;
        assert.equal(combat.openUpgrade(),false);
        Object.assign(s.player,s.altar);
        for(let j=0;j<2;j++) s.enemies.push({ id:888+j,x:s.player.x+100+j*35,y:s.player.y,r:14,hp:10,cooldown:0 });
        step(combat,15);
        assert.equal(s.player.level,2);
        assert.equal(s.player.xpNeed,rules.xpNeedOf(2));
        assert.equal(s.pendingLevels,1);
        assert.equal(combat.openUpgrade(),true);
        assert.equal(combat.openUpgrade(),false);
        assert.equal(s.offer.length,3);
        offers.push(s.offer.map(c=>c.id));
        const time = s.time;
        step(combat,120,1,0);
        assert.equal(s.time,time);
        assert.equal(combat.chooseUpgrade(9),false);
        const sword = s.offer.findIndex(card=>card.id==='sword');
        assert.ok(sword>=0);
        assert.equal(combat.chooseUpgrade(sword),true);
        assert.equal(combat.chooseUpgrade(sword),false);
        assert.equal(s.player.swordLevel,2);
        assert.equal(s.pendingLevels,0);
        s.enemies.push({ id:890,x:s.player.x+100,y:s.player.y,r:14,hp:100,cooldown:0 });
        step(combat,42);
        assert.ok(s.projectiles.some(p=>p.damage===rules.swordStats(2).dmg*0.88));
        assert.ok(s.time>time);
    }
    assert.deepEqual(offers[0],offers[1]);
});


test('each starting school performs its distinct base attack without requiring upgrades', () => {
    assert.throws(()=>createArenaCombat(42,'missing'),RangeError);
    for(const school of ['talisman','frost','thunder','qi']) {
        const combat=createArenaCombat(42,school), s=combat.state;
        assert.deepEqual(s.player.weapons,{ [school]:1 });
        Object.assign(s.player,s.altar);
        const targets=[55,80,125].map((dx,i)=>({ id:1000+i,x:s.player.x+dx,y:s.player.y,r:14,hp:10000,cooldown:0 }));
        s.enemies.push(...targets);
        step(combat,1);
        assert.ok(s.effects.some(fx=>fx.kind===school));
        assert.ok(targets[0].hp<10000);
        assert.equal(s.projectiles.some(shot=>!shot.hostile),false);
        if(school==='talisman') {
            assert.equal(targets[0].burn,2);
            const hp=targets[0].hp;
            step(combat,15);
            assert.ok(targets[0].hp<hp);
        }
        if(school==='thunder') assert.equal(targets[2].hp,10000-rules.schoolStats('thunder',1).dmg);
        if(school==='frost') {
            assert.equal(targets[0].cold,1);
            step(combat,110);
            assert.ok(targets[0].frozenFor>0);
        }
        if(school==='qi') assert.equal(targets[2].hp,10000);
    }
});


test('Cocos frost sword shatters once and fire thunder hits only one extra target', () => {
    const frost=createArenaCombat(42), fs=frost.state;
    Object.assign(fs.player,fs.altar);
    fs.player.weapons.frost=1;
    const shell={id:1000,x:fs.altar.x+120,y:fs.altar.y,r:14,hp:1000,cooldown:0,frozenFor:1};
    const side={...shell,id:1001,y:shell.y+75,frozenFor:0};
    fs.enemies.push(shell,side);
    step(frost,11);
    assert.equal(fs.trial.frostSword,1);
    assert.equal(shell.frozenFor,0);
    assert.ok(side.hp<1000);
    const thunder=createArenaCombat(42,'thunder'), ts=thunder.state;
    Object.assign(ts.player,ts.altar);
    ts.player.weapons.talisman=1;
    const enemies=[55,85,115,145,175].map((dx,i)=>({id:2000+i,x:ts.altar.x+dx,y:ts.altar.y,r:14,hp:1000,cooldown:0,burn:1,burnDps:0}));
    ts.enemies.push(...enemies);
    step(thunder,1);
    assert.equal(ts.trial.fireThunder,1);
    assert.equal(ts.effects.filter(fx=>fx.kind==='thunder').length,4);
});


test('campaign checkpoints isolate trial saves and preserve upgrades into the next seeded arena', () => {
    const combat = createArenaCombat(42,'sword','campaign'), s = combat.state;
    assert.equal(s.stage,1);
    assert.equal(s.goal.quota,1000);
    assert.equal(s.trial.nodes.length,0);
    assert.equal(combat.checkpoint(),null);
    s.pendingLevels=1; assert.equal(combat.openUpgrade(),true);
    assert.equal(combat.chooseUpgrade(0),true);
    s.phase='clear'; s.player.hp=80;
    const saved=readArenaCheckpoint(JSON.stringify(combat.checkpoint()));
    assert.ok(saved);
    assert.equal(saved.stage,2);
    const resumed=createArenaCombat(saved.seed,saved.school,'campaign',saved);
    assert.equal(resumed.state.player.hp,160);
    assert.deepEqual(resumed.state.player.weapons,s.player.weapons);
    assert.deepEqual(resumed.state.grid,rules.buildArena(s.config,rules.randomStream(42,'map:2')));
    assert.equal(readArenaCheckpoint(JSON.stringify({...saved,stage:64})),null);
    assert.equal(readArenaCheckpoint(JSON.stringify({...saved,player:{...saved.player,weapons:{sword:0}}})),null);
    const trial=createArenaCombat(); trial.state.phase='clear'; assert.equal(trial.checkpoint(),null);
});

test('campaign stage 63 spawns all six distinct elder casts and only the last defeat opens the altar', () => {
    const run=createArenaCombat(42,'sword','campaign'); run.state.phase='clear';
    const saved={ ...run.checkpoint(),stage:63 };
    const combat=createArenaCombat(42,'sword','campaign',saved), s=combat.state;
    s.time=s.goal.seconds-0.01;
    Object.assign(s.player,s.altar);
    step(combat,1);
    const elders=s.enemies.filter(enemy=>enemy.elder);
    assert.equal(elders.length,6);
    for(const elder of elders) elder.cooldown=0;
    step(combat,1);
    assert.deepEqual(elders.map(e=>e.cast.kind),['swordLanes','fireLine','frostFan','summon','poisonPool','bellRing']);
    for(const elder of elders.slice(0,-1)) elder.dead=true;
    step(combat,1); assert.equal(s.phase,'elder');
    elders.at(-1).dead=true;
    step(combat,1); assert.equal(s.phase,'exit');
    step(combat,50); assert.equal(s.phase,'clear');
    assert.equal(combat.checkpoint(),null);
});


test('seed 42 clears the Cocos 63-stage sample with serialized checkpoints', () => {
    let checkpoint;
    for(let stage=1;stage<=63;stage++) {
        const combat=createArenaCombat(42,'sword','campaign',checkpoint);
        assert.equal(combat.state.stage,stage);
        playNaturally(combat,540,true);
        assert.equal(combat.state.phase,'clear',`stage ${stage} at ${combat.state.time}s`);
        const next=combat.checkpoint();
        if(stage<63){
            checkpoint=readArenaCheckpoint(JSON.stringify(next));
            assert.equal(checkpoint?.stage,stage+1);
        } else assert.equal(next,null);
    }
});
