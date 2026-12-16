import { _decorator, Component, Label } from 'cc';
import { gameRules, actorMotion } from './Shared';

const { ccclass, property } = _decorator;

@ccclass('RuleParity')
export class RuleParity extends Component {
    @property(Label)
    output: Label | null = null;

    start(): void {
        this.drawSample();
    }

    drawSample(): void {
        const pool = [1, 2, 3, 4, 5].map((w) => ({ id: String.fromCharCode(96 + w), w }));
        const picks = gameRules.drawWeighted(pool, 4, gameRules.randomStream(42, 'cards'));
        const actor = { x: 0, y: 0 };
        const tracker = actorMotion.createTracker();
        tracker.sample(actor, 0);
        let time = 0;
        gameRules.createSimulationClock().advance(1 / 60, { hitstop: 0 }, (dt) => {
            actor.x += dt * 720;
            time += dt;
        });
        const frame = tracker.sample(actor, time).frame;
        if (this.output) this.output.string = `种子 42：${picks.map(({ id }) => id).join(' / ')}\n步态抽样：${frame}`;
    }
}
