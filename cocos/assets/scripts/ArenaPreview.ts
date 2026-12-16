import { _decorator, Color, Component, EventKeyboard, EventTouch, Game, game, Graphics, Input, input, KeyCode, Label, UITransform, Vec2 } from 'cc';
import { actorMotion, gameRules } from './Shared';

const { ccclass, property } = _decorator;
const config = { TILE: 44, COLS: 80, ROWS: 62 };
const speed = 250, radius = 13;
const stone = new Color(49, 70, 76), mortar = new Color(37, 57, 65);
const wall = new Color(20, 33, 44), altar = new Color(189, 224, 188);
const robe = new Color(220, 242, 227), sword = new Color(81, 203, 190);

@ccclass('ArenaPreview')
export class ArenaPreview extends Component {
    private grid = gameRules.buildArena(config, gameRules.randomStream(42, 'map:1'));
    @property(Label)
    status: Label | null = null;

    private player = { x: 6 * config.TILE + 20, y: (config.ROWS >> 1) * config.TILE, r: radius };
    private trial = gameRules.createSwordTrial(config, this.grid, this.player);
    private clock = gameRules.createSimulationClock();
    private tracker = actorMotion.createTracker();
    private time = 0;
    private hitstop = { hitstop: 0 };
    private keys = new Set<KeyCode>();
    private touchId: number | null = null;
    private touchOrigin = new Vec2();
    private stick = new Vec2();
    private graphics: Graphics | null = null;

    onEnable(): void {
        this.graphics = this.getComponent(Graphics) || this.addComponent(Graphics);
        input.on(Input.EventType.KEY_DOWN, this.keyDown, this);
        input.on(Input.EventType.KEY_UP, this.keyUp, this);
        input.on(Input.EventType.TOUCH_START, this.touchStart, this);
        input.on(Input.EventType.TOUCH_MOVE, this.touchMove, this);
        input.on(Input.EventType.TOUCH_END, this.touchEnd, this);
        input.on(Input.EventType.TOUCH_CANCEL, this.touchEnd, this);
        game.on(Game.EVENT_HIDE, this.resetInput, this);
        game.on(Game.EVENT_SHOW, this.resetInput, this);
        this.setStatus('玄剑宗地图样板 · 可尝试两处阵眼');
    }

    onDisable(): void {
        input.off(Input.EventType.KEY_DOWN, this.keyDown, this);
        input.off(Input.EventType.KEY_UP, this.keyUp, this);
        input.off(Input.EventType.TOUCH_START, this.touchStart, this);
        input.off(Input.EventType.TOUCH_MOVE, this.touchMove, this);
        input.off(Input.EventType.TOUCH_END, this.touchEnd, this);
        input.off(Input.EventType.TOUCH_CANCEL, this.touchEnd, this);
        game.off(Game.EVENT_HIDE, this.resetInput, this);
        game.off(Game.EVENT_SHOW, this.resetInput, this);
        this.resetInput();
    }

    private resetInput(): void {
        this.keys.clear(); this.touchId = null; this.stick.set(0, 0); this.clock.reset();
    }

    private setStatus(text: string): void { if (this.status) this.status.string = text; }

    private keyDown(event: EventKeyboard): void { this.keys.add(event.keyCode); }
    private keyUp(event: EventKeyboard): void { this.keys.delete(event.keyCode); }
    private has(...codes: KeyCode[]): number { return codes.some(code => this.keys.has(code)) ? 1 : 0; }
    private touchStart(event: EventTouch): void {
        if (this.touchId !== null) return;
        this.touchId = event.getID();
        this.touchOrigin.set(event.getUILocation());
    }
    private touchMove(event: EventTouch): void {
        if (event.getID() !== this.touchId) return;
        const point = event.getUILocation();
        this.stick.set((point.x - this.touchOrigin.x) / 62, (this.touchOrigin.y - point.y) / 62);
    }
    private touchEnd(event: EventTouch): void {
        if (event.getID() !== this.touchId) return;
        this.touchId = null; this.stick.set(0, 0);
    }

    update(dt: number): void {
        const x = this.stick.x + this.has(KeyCode.KEY_D, KeyCode.ARROW_RIGHT) - this.has(KeyCode.KEY_A, KeyCode.ARROW_LEFT);
        const y = this.stick.y + this.has(KeyCode.KEY_S, KeyCode.ARROW_DOWN) - this.has(KeyCode.KEY_W, KeyCode.ARROW_UP);
        const length = Math.max(1, Math.hypot(x, y));
        this.clock.advance(dt, this.hitstop, (step) => {
            this.time += step;
            gameRules.moveEntity(config, this.grid, this.player, x / length * speed * step, y / length * speed * step, radius);
            gameRules.advanceSwordTrial(this.trial, this.player, step,
                node => this.setStatus(`${node.name}阵眼 · 停留 ${gameRules.trialChannelSeconds} 秒`),
                node => this.setStatus(`${node.name}阵眼已激活（战斗奖励尚未接入）`));
        });
        this.paint();
    }

    private paint(): void {
        const g = this.graphics, ui = this.getComponent(UITransform);
        if (!g || !ui) return;
        const { TILE: tile, COLS: cols, ROWS: rows } = config;
        const w = ui.width, h = ui.height;
        const cx = Math.max(0, Math.min(cols * tile - w, this.player.x - w / 2));
        const cy = Math.max(0, Math.min(rows * tile - h, this.player.y - h / 2));
        const projectX = (x: number) => x - cx - w / 2;
        const projectY = (y: number) => h / 2 + cy - y;
        g.clear();
        const x0 = Math.floor(cx / tile), x1 = Math.min(cols - 1, Math.floor((cx + w) / tile));
        const y0 = Math.floor(cy / tile), y1 = Math.min(rows - 1, Math.floor((cy + h) / tile));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            g.fillColor = this.grid[y * cols + x] ? ((x + y) % 2 ? stone : mortar) : wall;
            g.rect(projectX(x * tile), projectY((y + 1) * tile), tile, tile); g.fill();
        }
        g.strokeColor = altar; g.lineWidth = 2;
        g.circle(projectX(((cols >> 1) + 0.5) * tile), projectY(((rows >> 1) + 0.5) * tile), 54); g.stroke();
        for (const node of this.trial.nodes) {
            if (this.trial.chosen && node !== this.trial.chosen) continue;
            const x = projectX(node.x), y = projectY(node.y);
            g.strokeColor = Color.fromHEX(new Color(), node.color); g.lineWidth = 2;
            g.circle(x, y, 62); g.stroke();
            if (node.progress > 0) {
                g.lineWidth = 6;
                g.arc(x, y, 62, Math.PI / 2, Math.PI / 2 - Math.PI * 2 * Math.min(1, node.progress / gameRules.trialChannelSeconds), true);
                g.stroke();
            }
        }
        const pose = this.tracker.sample(this.player, this.time);
        const px = projectX(this.player.x), py = projectY(this.player.y);
        const lean = pose.flip * pose.speed * 6;
        g.fillColor = sword; g.moveTo(px - 23, py - 3); g.lineTo(px + 26, py); g.lineTo(px + 16, py + 4); g.close(); g.fill();
        g.fillColor = robe; g.moveTo(px - 10, py + 3); g.lineTo(px + lean, py + 28); g.lineTo(px + 11, py + 3); g.close(); g.fill();
        g.circle(px + lean, py + 30, 5); g.fill();
    }
}
