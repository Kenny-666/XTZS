import assert from 'node:assert/strict';
import test from 'node:test';
import { createArenaCombat } from '../cocos/combat.mjs';

test('skill cooldown only starts on a real cast and does not tick during a card offer', () => {
    const battle = createArenaCombat(42, 'sword');
    const { state } = battle;
    const step = () => battle.advance(1 / 60, 0, 0);
    step();
    assert.equal(state.spellCooldowns.sword, 0);
    assert.equal(state.spellCooldowns.frost, undefined);

    state.enemies.push({ id: -1, x: state.player.x + 8, y: state.player.y, r: 2, hp: 10000, cooldown: 10 });
    step();
    assert.equal(state.spellCooldowns.sword, 1);
    state.enemies.length = 0;
    step();
    const remaining = state.spellCooldowns.sword;
    assert.ok(remaining > 0 && remaining < 1);

    state.pendingLevels = 1;
    assert.ok(battle.openUpgrade());
    step();
    assert.equal(state.spellCooldowns.sword, remaining);
    assert.ok(battle.chooseUpgrade(0));
    step();
    assert.ok(state.spellCooldowns.sword < remaining);
});

function arena(school, level) {
    const battle = createArenaCombat(42, school), { state } = battle;
    state.grid.fill(1);
    state.player.weapons[school] = level;
    const enemy = (dx, dy, hp = 10000) => {
        const target = { id: -state.enemies.length-1, x:state.player.x+dx, y:state.player.y+dy, r:2, hp, cooldown:10, speed:0 };
        state.enemies.push(target);
        return target;
    };
    const claim = (tiers, branch = 0) => {
        for(let i=0;i<tiers;i++) {
            assert.ok(battle.openUpgrade());
            assert.ok(battle.chooseUpgrade(i===0 ? branch : 0));
        }
    };
    const step = (frames = 1) => { for(let i=0;i<frames;i++) battle.advance(1/60,0,0); };
    return { state, enemy, claim, step };
}

const approx = (actual, expected) => assert.ok(Math.abs(actual-expected)<1e-6, `${actual} ≠ ${expected}`);

test('thunder branches distinguish splash from extra jumps and late tiers stack power and haste', () => {
    const fall = arena('thunder',5);
    fall.claim(1,1);
    const target = fall.enemy(25,0);
    fall.step();
    approx(10000-target.hp,64*1.6);   /* v0.92：雷法 16+8/级 → 22+10.5/级 */

    const dual = arena('thunder',5);
    dual.claim(1);
    const targets = Array.from({length:11},(_,i)=>dual.enemy(25+15*i,0));
    dual.step();
    assert.deepEqual(targets.map(e=>e.hp),[...Array(10).fill(9936),10000]);

    const king = arena('thunder',14);
    king.claim(4);
    const chain = Array.from({length:44},(_,i)=>king.enemy(25+9*i,0));
    king.step();
    const power = 158.5*1.3*1.45;
    approx(10000-chain[1].hp,power*1.08);
    approx(10000-chain[42].hp,power*(1+42*0.08));
    assert.equal(chain[43].hp,10000);
    king.step();
    approx(king.state.spellCooldowns.thunder,1-1/60/(0.6*0.85**2));
});

test('talisman breakthrough reacts to a burning kill and applies Dao blast and burn modifiers', () => {
    const a = arena('talisman',14);
    a.claim(4,1);
    const sacrifice = a.enemy(10,0,1), neighbor = a.enemy(174,0);
    a.step();
    assert.equal(sacrifice.dead,true);
    assert.ok(a.state.effects.some(effect=>effect.kind==='talisman' && effect.radius===165));
    const power = 1.4*1.6, burn = 21.25*power*1.4*2, direct = (16+2.2*13)*power*0.92;  /* v0.92 */
    approx(10000-neighbor.hp,2*burn+direct);
    approx(neighbor.burn,3.5);
    approx(neighbor.burnDps,burn);
});

test('a burn newly spread during an update starts ticking on the next step', () => {
    const simulate = reverse => {
        const a = arena('talisman', 8);
        a.claim(2);
        const source = a.enemy(600, 0, 0.1);
        const target = a.enemy(620, 0);
        Object.assign(source, { burn: 1, burnDps: 30 });
        if (reverse) a.state.enemies.reverse();
        a.step();
        assert.equal(target.burn, 2);
        const hp = target.hp;
        a.step();
        assert.ok(target.hp < hp);
        return hp;
    };
    assert.equal(simulate(false), simulate(true));
});

test('frost branches change freeze buildup or impact and late branches freeze bystanders', () => {
    const abyss = arena('frost',5);
    abyss.claim(1);
    const frozen=abyss.enemy(60,0);
    abyss.step();
    assert.ok(frozen.frozenFor>0);

    const ice = arena('frost',14);
    ice.claim(4,1);
    ice.enemy(70,0);
    const side=ice.enemy(70,85);
    ice.step(30);
    assert.ok(side.frozenFor>0);
    approx(10000-side.hp,(6.8+1.05*13)*2.2*1.4*1.6*1.5);   /* v0.92 */
});

test('qi breakthroughs add a damaging inner ring, stronger third hit, and defensive scaling', () => {
    const a = arena('qi',14);
    a.claim(4,1);
    const target=a.enemy(4,0);
    target.cooldown=0;
    const power=(36+11.5*13)*1.4*1.6;   /* v0.92 */
    a.step();
    approx(10000-target.hp,power*1.55);
    approx(a.state.player.hp,200-8*0.8*0.85);
    a.step(6);
    assert.ok(10000-target.hp>power*2);
    a.step(18);
    assert.ok(10000-target.hp>power*5.2);

    const edge = arena('qi',14);
    edge.claim(4,1);
    const overlap = edge.enemy(96,0);
    overlap.r = 14;
    edge.step();
    approx(10000-overlap.hp,power*1.55);
});

test('sword breakthroughs split on impact and give learned sword casts damage, pierce and homing', () => {
    const split = arena('sword',5);
    split.claim(1);
    split.enemy(7,0);
    split.enemy(40,32);
    split.step();
    const fragment=split.state.projectiles.find(b=>b.secondary);
    const main=split.state.projectiles.find(b=>!b.secondary);
    assert.ok(fragment?.home>0);
    approx(fragment.damage,main.damage*0.55);

    const dao = arena('sword',14);
    dao.claim(4);
    dao.enemy(120,0);
    dao.step();
    const homing=dao.state.projectiles.filter(b=>b.home===8.8);
    assert.ok(dao.state.projectiles.length>=13);
    assert.ok(homing.length>0);
    assert.equal(homing[0].lockRange,600);
    assert.equal(homing[0].pierce,9);
    const before=homing[0].vy;
    dao.step();
    assert.notEqual(homing[0].vy,before);
});

test('sword traces hurt an enemy that walks into a fading trail', () => {
    const a = arena('sword',5);
    a.claim(1,1);
    a.enemy(120,0);
    a.step();
    const trail = a.state.effects.find(effect=>effect.kind==='sword');
    assert.ok(trail);
    const late = a.enemy(0,50);
    late.x=trail.x; late.y=trail.y;
    a.step(24);
    assert.ok(late.hp<10000);
});
