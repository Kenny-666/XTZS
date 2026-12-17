import rules from '../game-rules.js';

const HORDES = [
    { time:60, count:26, notice:'追兵合围' },
    { time:110, count:38, notice:'再次合围' },
    { time:155, count:50, notice:'血月将至' },
];
const clamp = (n,min,max) => Math.max(min,Math.min(max,n));
const EPS = 1e-9;

export function campaignEnemyCap(stage, progress, elder, reserved = 0) {
    return elder ? 70 : Math.min(200,24+stage*16+Math.floor(clamp(progress,0,1)*81))-reserved;
}

export function createCampaignDirector(stage, reserved, random) {
    const samples = [];
    let damage = 0, sampleTime = 0, dps = 0, target = 0, budget = 0;
    let freeze = 0, mercy = 0, clearTime = 0, clearCd = 0, pressure = 1;
    let spawnCd = 0, waveCd = 8, nextHorde = 0, hordeLeft = 0, hordeAt = 0;

    function observe(dt, difficulty, fieldHp) {
        freeze = Math.max(0,freeze-dt);
        mercy = Math.max(0,mercy-dt);
        sampleTime += dt;
        if(sampleTime >= 1-EPS) {
            const seconds = Math.floor(sampleTime+EPS);
            sampleTime -= seconds;
            samples.push(damage/seconds);
            damage = 0;
            if(samples.length > 5) samples.shift();
            const sum = samples.reduce((a,b)=>a+b,0);
            dps = samples.length >= 3 ? (sum-Math.max(...samples))/(samples.length-1) : sum/samples.length;
            const raw = Math.max(33*difficulty,dps*1.5);
            if(freeze <= EPS) target = target ? clamp(raw,target*0.88,target*1.06) : raw;
            budget = Math.min(target*3,budget+target);
        }
        clearCd -= dt;
        if(dps > 0 && clearCd <= EPS) {
            clearCd = 0.25;
            clearTime = fieldHp()/Math.max(30,dps);
        }
        pressure = dps > 0 ? clamp(1.15-clearTime*0.035,0.75,1.15) : 1;
        if(freeze > EPS || mercy > EPS) pressure = Math.min(pressure,1);
    }

    function update(dt, { time, progress, elder, count, fieldHp, spawn, announce }) {
        const p = clamp(progress,0,1);
        const t = p*180;
        const difficulty = Math.max(1+0.06*(stage-1),1+t/600+Math.max(0,t-90)/200);
        observe(dt,difficulty,fieldHp);

        const cap = campaignEnemyCap(stage,p,elder,reserved);
        let slots = cap-count;
        const ring = (reinforcement = false) => {
            if(slots <= 0) return false;
            const type = rules.drawWeighted(rules.enemyWeights(p,stage,clamp((dps-60)/260,0,1),true),1,random)[0].id;
            for(let i=0;i<30;i++) {
                const hp = spawn(random()*Math.PI*2,490+random()*190,type);
                if(!hp) continue;
                slots--;
                // v0.67 tracks the budget but gates actual spawns on occupancy, not credit.
                if(reinforcement) budget = Math.max(0,budget-hp);
                return true;
            }
            return false;
        };

        if(elder) hordeLeft = 0;
        else {
            const horde = HORDES[nextHorde];
            if(!hordeLeft && horde && time > horde.time) {
                nextHorde++;
                hordeLeft = horde.count;
                hordeAt = time+0.09;
                announce(horde.notice);
            }
            if(hordeLeft && time+EPS >= hordeAt) {
                hordeLeft--;
                hordeAt += 0.09;
                ring();
            }
        }
        spawnCd -= dt;
        if(spawnCd <= EPS && slots > 0) {
            const graceSpan = Math.max(5,16-2*(stage-1));
            const grace = time<graceSpan ? 1.9 : time<2*graceSpan ? 1.35 : 1;
            const rate = elder ? (mercy > EPS ? 0.81 : 0.54) : Math.max(0.165,Math.max(0.16,1.06-time*0.0026)*grace/(1+Math.max(0,difficulty-1.3)*0.55)/pressure);
            spawnCd = rate*(0.8+random()*0.45);
            const burst = time<6 ? 1 : Math.min(elder ? 5 : 16,Math.ceil(slots/4));
            for(let i=0;i<burst;i++) if(!ring(true)) break;
        }
        if(elder) return;
        waveCd -= dt;
        if(waveCd <= EPS && slots > 0) {
            waveCd = Math.max(7,15-time/14);
            let left = Math.min(slots,14+Math.round(time/12));
            for(let group=0;group<6 && left;group++) {
                const start = random()*Math.PI*2;
                for(let i=0;i<6 && left;i++) {
                    const radius = 400+random()*170;
                    const type = random()<0.16+p*0.15 ? 'tank' : 'walker';
                    if(spawn(start+i*Math.PI/3,radius,type)) left--;
                }
            }
        }
    }

    return {
        update,
        recordHit(hp, amount, elder) {
            if(!elder) damage += Math.max(0,Math.min(hp,amount));
        },
        recordHurt(lost, maxHp) {
            if(lost < maxHp*0.2) return;
            mercy = 15;
            target *= 0.8;
            budget = Math.min(budget,target*3);
        },
        onUpgrade() { freeze = 6; },
        snapshot: () => ({ dps,target,budget,freeze,mercy,clearTime,pressure }),
    };
}
