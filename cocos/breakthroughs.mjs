// Native subset of BREAK and applyTierFx in 仙途追杀.html. Card text describes the native effects.
const schools = {
    thunder: [
        [['th_dual','双链','连锁 +3 跳'],['th_fall','落雷','每跳附带半径 58 的 60% 伤害落雷']],
        [['th_king','雷帝真身','连锁至少 30 跳，每跳伤害递增 8%']],
        [['th_full','雷池化界','伤害 +30%、出招间隔 −15%、连锁 +3 跳']],
        [['th_dao','九霄雷狱','伤害 +45%、出招间隔 −15%、连锁 +7 跳']],
    ],
    talisman: [
        [['fu_array','符阵','符纸 +2 张'],['fu_burnfast','速燃','出招间隔 −30%、直击伤害 −8%']],
        [['fu_sun','赤阳焚天','灼烧伤害翻倍；被点燃的敌人死亡时爆炸并点燃周围']],
        [['fu_full','焚山煮海','伤害 +40%、爆炸半径 +25%、灼烧时长 +1.5 秒']],
        [['fu_dao','赤日当空','伤害 +60%、符纸 +2（最多 8 张）、爆炸半径再 +40%、灼烧倍率 ×1.4、击杀爆炸半径 +50%']],
    ],
    frost: [
        [['ice_abyss','寒渊','冰脉额外叠 1 层寒气，结冰阈值降至 2 层'],['ice_knock','冰魄','结冰冲击伤害 +50%、半径 +20%']],
        [['ice_world','万古冰封','冰脉多一道支脉，结冰冲击冻结附近的普通敌人']],
        [['ice_full','寒江锁魂','伤害 +40%、多一道支脉、宽度增至 34、每层寒气减速 28%']],
        [['ice_dao','玄冰绝域','伤害 +60%、冰脉出招间隔 −20%、结冰冲击半径 +50%']],
    ],
    qi: [
        [['qi_eight','八门','法阵半径 +18%'],['qi_fast','疾纹','结算间隔 −30%']],
        [['qi_shaz','罡煞','阵内敌人移速 −25%，自身受伤 −20%']],
        [['qi_heavy','重罡','伤害 +40%、半径加成 +35%；每第 3 次命中伤害 ×2.2']],
        [['qi_double','双环','伤害 +60%、间隔 −15%、半径加成再 +40%、受伤 −15%；45% 半径内环以半间隔结算']],
    ],
    sword: [
        [['sw_split','分光','命中分出 55% 伤害的追踪副剑，每剑最多 2 次'],['sw_trace','剑痕','飞剑留下持续伤害的剑痕']],
        [['sw_all','御剑周天','战斗中每 4 秒额外发射 12 把飞剑（剑道果后每 2.6 秒）']],
        [['sw_full','剑心通明','伤害 +25%，追踪距离 600、转向速度 +60%，取消转向总额度']],
        [['sw_dao','万剑朝宗','伤害 +45%、出招间隔 −15%、穿透 +2；击杀时从尸体发出追踪飞剑']],
    ],
};
const tiers = [[5,'小成'],[8,'大成'],[11,'圆满'],[14,'道果']];

export function pendingBreakthrough(weapons, claimed) {
    for(const [index,[level,tier]] of tiers.entries()) {
        for(const [school,value] of Object.entries(weapons)) {
            if(value < level || claimed[school]?.[level]) continue;
            return schools[school]?.[index].map(([id,name,description]) => ({
                id, school, level, title:`${tier} · ${name}`, description,
            }));
        }
    }
    return null;
}

export function readBreakthroughs(value, weapons) {
    if(!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const result = {};
    for(const [school,claimed] of Object.entries(value)) {
        if(!Object.hasOwn(schools,school) || !Object.hasOwn(weapons,school) || !claimed || typeof claimed !== 'object' || Array.isArray(claimed)) return null;
        const entries = Object.entries(claimed);
        for(const [index,[level,id]] of entries.entries()) {
            if(!tiers[index] || +level !== tiers[index][0] || level !== String(tiers[index][0]) || +level > weapons[school] || !schools[school][index].some(([branch])=>branch===id)) return null;
        }
        result[school] = {...claimed};
    }
    return result;
}

export function schoolModifiers(claimed, school) {
    const {5:small,8:big,11:full,14:dao} = claimed[school] || {};
    switch(school) {
        case 'sword': return { small,big,full,dao, damage:(full?1.25:1)*(dao?1.45:1), interval:dao?0.85:1 };
        case 'talisman': return { small,big,full,dao, damage:(full?1.4:1)*(dao?1.6:1), interval:small==='fu_burnfast'?0.7:1 };
        case 'frost': return { small,big,full,dao, damage:(full?1.4:1)*(dao?1.6:1), interval:dao?0.8:1 };
        case 'thunder': return { small,big,full,dao, damage:(full?1.3:1)*(dao?1.45:1), interval:0.85**(Number(!!full)+Number(!!dao)) };
        case 'qi': return { small,big,full,dao, damage:(full?1.4:1)*(dao?1.6:1), interval:(small==='qi_fast'?0.7:1)*(dao?0.85:1) };
    }
}
