import rules from './shared.generated';

interface Weighted {
    id: string;
    w: number;
}
interface WorldPoint { x: number; y: number }
interface MotionPose { frame: number; flip: number; speed: number; moving: boolean }

export const gameRules = rules.gameRules as {
    randomStream(seed: string | number, purpose: string): () => number;
    drawWeighted<T extends Weighted>(pool: T[], count: number, random: () => number): T[];
    createSimulationClock(): { reset(): void; advance(seconds: number, state: { hitstop: number }, update: (dt: number) => void): void };
};
export const actorMotion = rules.actorMotion as {
    createTracker(): { sample(actor: WorldPoint, time: number, stopped?: boolean): MotionPose };
};
