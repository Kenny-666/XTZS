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
    playNaturally(combat,300,true);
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


test('fresh campaign prologue naturally reaches both surrounds, elder dialogue, defeat, and a clean Stage 1', () => {
    const combat = createArenaCombat(42,'qi','campaign',undefined,'prologue'), s = combat.state;
    assert.deepEqual(s.player.weapons,{sword:8});
    assert.equal(s.player.hp,300);
    assert.equal(s.goal.seconds,Infinity);
    assert.equal(combat.beginCampaign('qi'),null);
    const waves = new Set();
    for(let i=0;i<60*120 && s.phase==='survive';i++) {
        step(combat,1,i<360 ? 1 : 0);
        if(s.prologue.waves) waves.add(s.notice);
    }
    assert.deepEqual([...waves],['追兵合围 · 后路已断','最后合围 · 六门弟子尽出','6 位长老降临']);
    assert.ok(s.stageKills>=1000);
    assert.equal(s.phase,'story');
    assert.deepEqual(s.enemies.map(enemy=>enemy.sect),[0,1,2,3,4,5]);
    const meetingLine = combat.storyLine(), meetingTime = s.time;
    step(combat,120,1);
    assert.deepEqual(combat.storyLine(),meetingLine);
    assert.equal(s.time,meetingTime);
    while(combat.advanceStory());
    assert.equal(s.phase,'elder');
    for(let i=0;i<60*30 && s.phase==='elder';i++) step(combat,1);
    assert.equal(s.phase,'story');
    assert.equal(s.player.hp,0);
    assert.equal(combat.checkpoint(),null);
    const aftermath = [];
    while(combat.storyLine()) {
        aftermath.push(combat.storyLine().text);
        combat.advanceStory();
    }
    assert.ok(aftermath.includes('武功尽废 · 修为归零'));
    assert.equal(s.phase,'path');
    const next = combat.beginCampaign('qi');
    assert.equal(next.state.stage,1);
    assert.equal(next.state.prologue,null);
    assert.deepEqual(next.state.player.weapons,{qi:1});
    assert.equal(next.state.player.hp,200);
    assert.equal(next.state.kills,0);
    assert.equal(next.state.pendingLevels,0);
    assert.match(next.state.subtitle,/这一次/);
    step(next,361);
    assert.equal(next.state.subtitle,null);
});

test('prologue quota progresses even when pursuers accumulate behind walls', () => {
    const combat = createArenaCombat(42, 'sword', 'campaign', undefined, 'prologue');
    step(combat, 240, 1, 0);
    step(combat, 600, 0, 1);
    step(combat, 6000);
    assert.ok(combat.state.stageKills >= 1000);
    assert.equal(combat.state.phase, 'story');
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
    const resumed=createArenaCombat(saved.seed,saved.school,'campaign',saved,'prologue');
    assert.equal(resumed.state.player.hp,160);
    assert.equal(resumed.state.prologue,null);
    assert.equal(resumed.storyLine(),null);
    assert.equal(resumed.state.subtitle,null);
    const endless=createArenaCombat(42,'qi','endless',saved,'prologue');
    assert.equal(endless.state.prologue,null);
    assert.equal(endless.storyLine(),null);
    assert.deepEqual(endless.state.player.weapons,{qi:1});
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


function startCampaignElder(stage) {
    const run=createArenaCombat(42,'sword','campaign');
    run.state.phase='clear';
    const combat=createArenaCombat(42,'sword','campaign',{ ...run.checkpoint(),stage });
    const s=combat.state;
    Object.assign(s.player,s.altar,{inv:0,weapons:{}});
    s.stageKills=s.goal.quota;
    step(combat,1);
    return { combat, s, elder:s.enemies.find(enemy=>enemy.elder) };
}

test('campaign Sword Rain unlocks strictly below 75%, then alternates with the phase-two volley', () => {
    const { combat,s,elder }=startCampaignElder(1);
    elder.hp=elder.maxHp*0.75;
    elder.cooldown=0;
    step(combat,1);
    assert.equal(elder.cast.kind,'swordLanes');
    assert.equal(elder.cast.volley.length,4);
    step(combat,40);
    s.projectiles.length=0;
    elder.hp--;
    elder.cooldown=0;
    step(combat,1);
    assert.equal(elder.cast.kind,'swordRain');
    const [center,...outer]=s.warnings;
    assert.deepEqual([center.x,center.y,center.r],[s.player.x,s.player.y,46]);
    assert.equal(outer.length,5);
    assert.ok(outer.every((area,i)=>area.delay>(i ? outer[i-1] : center).delay));
    step(combat,56);
    assert.equal(s.player.hp,s.player.maxHp);
    step(combat,2);
    assert.equal(s.player.hp,s.player.maxHp-20);
    assert.equal(s.warnings.length,5);
    elder.cooldown=0;
    step(combat,1);
    assert.equal(elder.cast.kind,'swordLanes');
    assert.equal(elder.cast.volley.length,8);
    elder.dead=true;
    step(combat,1);
    assert.equal(s.phase,'exit');
    assert.equal(s.warnings.length,0);
});

test('campaign Triple Bell telegraphs three delayed annuli with a safe center and dodge window', () => {
    const { combat,s,elder }=startCampaignElder(6);
    elder.cooldown=0;
    step(combat,1);
    assert.equal(elder.cast.kind,'bellRing');
    step(combat,70);
    elder.hp=elder.maxHp*0.74;
    elder.cooldown=0;
    step(combat,1);
    assert.equal(elder.cast.kind,'bellTriple');
    assert.deepEqual(s.warnings.map(({x,y,inner,r,delay})=>[x,y,inner,r,delay]),[
        [s.altar.x,s.altar.y,40,138,0.9],
        [s.altar.x,s.altar.y,84,182,1.26],
        [s.altar.x,s.altar.y,128,226,1.62],
    ]);
    step(combat,55);
    assert.equal(s.warnings.length,2);
    assert.equal(s.player.hp,s.player.maxHp);
    s.player.x+=110;
    step(combat,20);
    assert.equal(s.player.hp,s.player.maxHp);
    step(combat,1);
    assert.equal(s.warnings.length,1);
    assert.equal(s.player.hp,s.player.maxHp-23);
    // Dodge into the third ring's safe center; disable immunity to test the geometry.
    s.player.inv=0;
    step(combat,22);
    assert.equal(s.warnings.length,0);
    assert.equal(s.player.hp,s.player.maxHp-23);
});


test('endless waves scale pursuers and keep the reserved elder slot at the active cap', () => {
    const combat = createArenaCombat(42,'qi','endless'), s = combat.state;
    Object.assign(s.player,s.altar,{ inv:200 });
    s.player.weapons = {};
    assert.equal(s.goal.seconds,Infinity);
    step(combat,1);
    const first = s.enemies[0];
    const bases = { walker:[10,22], runner:[7,13], mage:[11,17], tank:[40,42] };
    const [hp,damage] = bases[first.type];
    assert.equal(first.damage,damage);
    assert.equal(first.maxHp,hp*(1+s.time/180*0.22)*0.85);
    step(combat,7*60+58);
    assert.ok(s.enemies.length<27);
    const beforeWave = s.enemies.length;
    step(combat,1);
    assert.ok(s.enemies.length>beforeWave,'first surround arrives at 8 seconds');
    step(combat,52*60-1);
    assert.equal(s.endless.wave,1);
    step(combat,1);
    assert.equal(s.endless.wave,2);
    assert.equal(s.endless.nextWaveAt,120);
    s.time=179.98;
    step(combat,1);
    assert.equal(s.endless.wave,3);
    assert.equal(s.enemies.some(enemy=>enemy.elder),false);
    step(combat,1);
    assert.equal(s.endless.wave,4);
    assert.equal(s.enemies.find(enemy=>enemy.elder).maxHp,3000);
    assert.ok(s.enemies.includes(first));
    step(combat,600);
    assert.equal(s.enemies.length,52);
    const [scaledHp,scaledDamage] = bases[s.enemies.at(-1).type];
    assert.equal(s.enemies.at(-1).maxHp,scaledHp*1.22*0.85*(1+3*0.28));
    assert.equal(s.enemies.at(-1).damage,scaledDamage*1.3);
});

function defeatElder(combat) {
    const s = combat.state, elder = s.enemies.find(enemy=>enemy.elder);
    s.projectiles.push({ x:elder.x,y:elder.y,vx:0,vy:0,radius:8,life:1,damage:elder.maxHp,pierce:0,hostile:false,hits:[] });
    step(combat,1);
}

test('endless elder defeats preserve active threats and schedule later encounters without extraction', () => {
    const combat = createArenaCombat(42,'sword','endless'), s = combat.state;
    s.player.weapons = {};
    Object.assign(s.player,s.altar);
    s.time = 179.99;
    step(combat,1);
    s.player.inv = 1000;
    const first = s.enemies.find(enemy=>enemy.elder);
    const pursuer = s.enemies.find(enemy=>!enemy.elder);
    assert.ok(pursuer);
    const target = { ...pursuer, id:900, x:s.altar.x+350, y:s.altar.y, hp:1 };
    s.enemies.push(target);
    const xp = s.player.xp;
    s.projectiles.push({ x:target.x,y:target.y,vx:0,vy:0,radius:8,life:1,damage:1,pierce:0,hostile:false,hits:[] });
    step(combat,1);
    assert.equal(s.player.xp,xp+target.xp,'pursuers still grant XP during an elder fight');
    assert.equal(s.score,10);
    first.hp=first.maxHp*0.74; first.lastCast='swordLanes'; first.cooldown=0;
    step(combat,1);
    assert.equal(first.cast.kind,'swordRain');
    assert.equal(s.warnings.length,6);
    const hazard = s.projectiles.find(projectile=>projectile.hostile) ?? { x:s.altar.x+300,y:s.altar.y,vx:0,vy:0,life:7,damage:16,radius:10,hostile:true };
    if(!s.projectiles.includes(hazard)) s.projectiles.push(hazard);
    defeatElder(combat);
    assert.equal(s.phase,'survive');
    assert.equal(s.endless.elders,1);
    assert.equal(s.endless.nextElder,300);
    assert.equal(s.kills,2);
    assert.equal(s.pendingLevels,1);
    assert.equal(s.score,310);
    assert.ok(s.enemies.includes(pursuer));
    assert.ok(s.projectiles.includes(hazard));
    assert.equal(s.warnings.length,6);
    step(combat,61);
    assert.equal(s.phase,'survive','standing on the altar never extracts');
    assert.equal(combat.checkpoint(),null);
    s.time=299.999;
    step(combat,1);
    const second = s.enemies.find(enemy=>enemy.elder);
    assert.equal(second.maxHp,4950);
    s.time=480;
    step(combat,1);
    assert.deepEqual(s.enemies.filter(enemy=>enemy.elder),[second]);
    defeatElder(combat);
    assert.equal(s.endless.elders,2);
    assert.equal(s.endless.nextElder,s.time+30);
});

test('endless supports mid-boss node channeling, death summary, and a fresh isolated retry', () => {
    const campaign = createArenaCombat(42,'sword','campaign');
    campaign.state.phase='clear';
    const checkpoint=campaign.checkpoint();
    const combat=createArenaCombat(77,'thunder','endless',checkpoint), s=combat.state;
    assert.equal(s.stage,1);
    assert.deepEqual(s.player.weapons,{ thunder:1,talisman:1 });
    assert.equal(combat.summary(),null);
    const node=s.trial.nodes.find(item=>item.name==='回春');
    Object.assign(s.player,{ x:node.x,y:node.y,hp:80 });
    s.time=179.99;
    step(combat,1);
    s.player.inv=30;
    step(combat,179);
    assert.equal(s.phase,'elder');
    assert.equal(s.trial.chosen,node);
    assert.ok(s.player.hp>=130);
    s.player.hp=1; s.player.inv=0;
    s.projectiles.push({ x:s.player.x,y:s.player.y,vx:0,vy:0,life:1,damage:1,radius:10,hostile:true,source:'万剑归宗' });
    step(combat,1);
    const summary=combat.summary();
    assert.deepEqual(summary,{ seed:77,school:'thunder',wave:4,elders:0,seconds:183,kills:s.kills,score:s.score,level:s.player.level,
        cause:'万剑归宗',node:'回春',frostSword:0,fireThunder:s.trial.fireThunder });
    step(combat,120,1,0);
    assert.deepEqual(combat.summary(),summary);
    assert.equal(combat.openUpgrade(),false);
    assert.equal(combat.checkpoint(),null);
    const retry=createArenaCombat(78,'frost','endless'), r=retry.state;
    assert.deepEqual(r.player.weapons,{ frost:1,sword:1 });
    assert.deepEqual(r.endless,{ wave:1,elders:0,nextWaveAt:60,nextElder:180 });
    assert.equal(r.kills+r.score+r.time+r.pendingLevels,0);
    assert.equal(r.trial.chosen,null);
    assert.equal(retry.summary(),null);
    assert.deepEqual(campaign.checkpoint(),checkpoint);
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
