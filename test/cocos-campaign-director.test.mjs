import assert from 'node:assert/strict';
import test from 'node:test';
import { campaignEnemyCap, createCampaignDirector } from '../cocos/campaign-director.mjs';

function simulate(stage = 1, reserved = 1, random = () => 0.5) {
    const director = createCampaignDirector(stage,reserved,random);
    const spawns = [], notices = [];
    const field = {
        time:0, progress:0, elder:false, count:0, hp:0,
        fieldHp: () => field.hp,
        spawn(angle,radius,type) { spawns.push({ time:field.time,angle,radius,type }); return 10; },
        announce(notice) { notices.push(notice); },
    };
    function advance(seconds) {
        for(let i=0;i<Math.round(seconds*60);i++) {
            field.time += 1/60;
            director.update(1/60,field);
        }
    }
    return { director, field, advance, spawns, notices };
}

test('director trims burst DPS, excludes elder and overkill damage, and expires old samples', () => {
    const { director, field, advance } = simulate();
    field.count = 100;
    field.hp = 800;
    director.recordHit(100,999,false);
    director.recordHit(1000,1000,true);
    advance(1);
    assert.equal(director.snapshot().dps,100);
    assert.equal(director.snapshot().clearTime,8);
    assert.ok(Math.abs(director.snapshot().pressure-0.87)<1e-9);
    director.recordHit(1000,1000,false);
    advance(1);
    assert.equal(director.snapshot().dps,550);
    assert.equal(director.snapshot().target,159);
    director.recordHit(100,100,false);
    advance(1);
    assert.equal(director.snapshot().dps,100);
    advance(5);
    assert.equal(director.snapshot().dps,0);
    assert.equal(director.snapshot().pressure,1);
});

test('clear time changes actual reinforcement cadence; upgrades and heavy hits suppress acceleration', () => {
    const fast = simulate(7), slow = simulate(7);
    slow.field.hp = 4000;
    for(let second=0;second<7;second++) {
        for(const sim of [fast,slow]) {
            sim.director.recordHit(100,100,false);
            sim.advance(1);
        }
    }
    assert.equal(fast.director.snapshot().pressure,1.15);
    assert.equal(slow.director.snapshot().pressure,0.75);
    assert.ok(fast.spawns.length>slow.spawns.length);
    const { director, advance } = fast;
    const { target } = director.snapshot();
    director.recordHurt(39,200);
    assert.equal(director.snapshot().target,target);
    director.recordHurt(40,200);
    director.onUpgrade();
    director.recordHit(800,800,false);
    advance(1);
    assert.equal(director.snapshot().target,target*0.8);
    assert.equal(director.snapshot().pressure,1);
    assert.ok(director.snapshot().budget<=director.snapshot().target*3);
    advance(5);
    assert.ok(director.snapshot().freeze<1e-9);
    assert.ok(director.snapshot().mercy>8);
    director.recordHit(800,800,false);
    advance(9);
    assert.ok(director.snapshot().mercy<1e-9);
});

test('heavy hits temporarily slow reinforcement cadence during an elder encounter', () => {
    const normal = simulate(), mercy = simulate();
    normal.field.elder = mercy.field.elder = true;
    mercy.director.recordHurt(60,200);
    normal.advance(5);
    mercy.advance(5);
    assert.ok(mercy.spawns.length < normal.spawns.length);
    mercy.advance(11);
    assert.equal(mercy.director.snapshot().mercy,0);
});

test('measured heat can shift the seeded enemy draw toward tanks after enough quota progress', () => {
    const cold = simulate(1,1,()=>0.2), hot = simulate(1,1,()=>0.2);
    for(const sim of [cold,hot]) {
        sim.field.count = 200;
        sim.field.progress = 0.5;
    }
    hot.director.recordHit(320,320,false);
    for(const sim of [cold,hot]) {
        sim.advance(1);
        sim.field.count = 0;
        sim.advance(1/60);
    }
    assert.equal(cold.spawns[0].type,'runner');
    assert.equal(hot.spawns[0].type,'tank');
});

test('opening, waves and timed surrounds respect caps, bounded attempts and elder transition', () => {
    const { field, spawns, notices, advance } = simulate();
    field.count = campaignEnemyCap(1,0,false,1)-2;
    advance(1/60);
    assert.equal(spawns.length,1);
    assert.ok(spawns[0].radius>=490);
    field.count += 1;
    advance(8);
    assert.ok(spawns.slice(1).some(spawn=>spawn.radius<490));
    field.count++;
    const before = spawns.length;
    advance(52);
    assert.deepEqual(notices,['追兵合围']);
    assert.equal(spawns.length,before);
    field.elder = true;
    field.count = 69;
    advance(1/60);
    assert.equal(spawns.length,before+1);
    field.count++;
    advance(100);
    assert.deepEqual(notices,['追兵合围']);
    assert.equal(spawns.length,before+1);

    const blocked = simulate();
    let attempts = 0;
    blocked.field.spawn = () => { attempts++; return false; };
    blocked.director.update(1/60,blocked.field);
    assert.equal(attempts,30);
});

test('surrounds trickle in once at each threshold and stop immediately when elders arrive', () => {
    const { field, advance, notices, spawns } = simulate();
    // Leave one slot open and distinguish the regular cadence from the 90ms surround.
    field.count = campaignEnemyCap(1,0,false,1)-1;
    advance(59);
    assert.deepEqual(notices,[]);
    advance(2);
    assert.deepEqual(notices,['追兵合围']);
    assert.ok(spawns.filter(spawn=>spawn.time>60 && spawn.radius>=490).length>=10);
    advance(50);
    assert.deepEqual(notices,['追兵合围','再次合围']);
    advance(45);
    assert.deepEqual(notices,['追兵合围','再次合围','血月将至']);
    field.elder = true;
    field.count = 69;
    const cutoff = spawns.length;
    advance(0.5);
    assert.ok(spawns.length-cutoff<=2);
});
