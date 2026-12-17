import rules from './shared.generated.js';

interface Weighted {
    id: string;
    w: number;
}
interface WorldPoint { x: number; y: number }
interface ArenaConfig { TILE: number; COLS: number; ROWS: number }
interface TrialNode extends WorldPoint {
    name: string;
    reward: string;
    color: string;
    progress: number;
}
interface TrialState { nodes: TrialNode[]; chosen: TrialNode | null; frostSword: number; fireThunder: number }
interface MotionPose { frame: number; flip: number; speed: number; moving: boolean }
interface ElderCast { kind: string; remaining: number }
type HazardType = 'fire' | 'poison';
type SpecialWarning = 'fireNova' | 'frostPrison' | 'boneSpikes' | 'poisonRain';
interface ArenaState {
    config: ArenaConfig;
    grid: Uint8Array;
    player: WorldPoint & { hp: number; maxHp: number; level: number; xp: number; xpNeed: number; weapons: Partial<Record<School, number>> };
    pendingLevels: number;
    spellCooldowns: Partial<Record<School, number>>;
    stage: number;
    stageKills: number;
    mode: ArenaMode;
    goal: { quota: number | null; seconds: number };
    offer: { title: string; description: string }[];
    trial: TrialState;
    time: number;
    kills: number;
    phase: 'survive' | 'elder' | 'exit' | 'clear' | 'dead' | 'story' | 'path';
    prologue: { waves: number } | null;
    subtitle: string | null;
    notice: string;
    enemies: (WorldPoint & { r: number; hp: number; maxHp: number; elder: boolean; type?: 'walker' | 'runner' | 'tank' | 'mage'; releasedAt?: number; cast: (ElderCast & { volley: number[]; areas: (WorldPoint & { r: number; inner?: number })[]; rush?: { dx: number; dy: number; range: number } }) | null })[];
    projectiles: (WorldPoint & { radius: number; hostile: boolean })[];
    effects: (WorldPoint & { kind: School; radius: number; ttl: number; to?: WorldPoint })[];
    endless: { wave: number; elders: number; nextWaveAt: number; nextElder: number } | null;
    warnings: (WorldPoint & { r: number; inner?: number; delay: number; kind?: SpecialWarning })[];
    hazards: (WorldPoint & { radius: number; type: HazardType })[];
}

export type School = 'sword' | 'talisman' | 'frost' | 'thunder' | 'qi';
export type ArenaMode = 'trial' | 'campaign' | 'endless';
interface EndlessSummary {
    seed: number; school: School; wave: number; elders: number; seconds: number; kills: number;
    score: number; level: number; cause: string | null; node: string | null; frostSword: number; fireThunder: number;
}
type Breakthroughs = Partial<Record<School, Partial<Record<5 | 8 | 11 | 14, string>>>>;
interface Checkpoint {
    version: 2; seed: number; school: School; stage: number;
    player: Pick<ArenaState['player'], 'hp' | 'maxHp' | 'level' | 'xp' | 'xpNeed' | 'weapons'> & { swordLevel: number; breakthroughs: Breakthroughs };
    taken: { dmg: number; cd: number; armor: number };
    pendingLevels: number; score: number; kills: number; cardDraws: number;
}
export const readArenaCheckpoint = rules.readArenaCheckpoint as (raw: string | null) => Checkpoint | null;
interface ArenaCombat {
    state: ArenaState;
    advance(seconds: number, x: number, y: number): void;
    resetClock(): void;
    hasPendingBreakthrough(): boolean;
    openUpgrade(): boolean;
    chooseUpgrade(index: number): boolean;
    summary(): EndlessSummary | null;
    checkpoint(): Checkpoint | null;
    storyLine(): { speaker: string; text: string } | null;
    advanceStory(): boolean;
    beginCampaign(school: School): ArenaCombat | null;
}
export const createArenaCombat = rules.createArenaCombat as (seed?: number, school?: School, mode?: ArenaMode, checkpoint?: Checkpoint, entry?: 'prologue') => ArenaCombat;

export const gameRules = rules.gameRules as {
    randomStream(seed: string | number, purpose: string): () => number;
    drawWeighted<T extends Weighted>(pool: T[], count: number, random: () => number): T[];
    buildArena(config: ArenaConfig, random: () => number): Uint8Array;
    moveEntity(config: ArenaConfig, grid: Uint8Array, entity: WorldPoint, dx: number, dy: number, radius: number): void;
    createSwordTrial(config: ArenaConfig, grid: Uint8Array, entity: WorldPoint & { r: number }): TrialState;
    advanceSwordTrial(trial: TrialState, player: WorldPoint, dt: number, onEnter: (node: TrialNode) => void, onComplete: (node: TrialNode) => void): void;
    trialChannelSeconds: number;
    createSimulationClock(): { reset(): void; advance(seconds: number, state: { hitstop: number }, update: (dt: number) => void): void };
};
export const actorMotion = rules.actorMotion as {
    createTracker(): { sample(actor: WorldPoint, time: number, stopped?: boolean): MotionPose };
    elderPose(cast: ElderCast | null, releasedAt: number | undefined, time: number): { windup: number; recovery: number };
};
