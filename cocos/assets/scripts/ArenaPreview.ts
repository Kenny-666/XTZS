import { _decorator, Color, Component, EventKeyboard, EventTouch, Game, game, Graphics, Input, input, KeyCode, Label, sys, UITransform, Vec2 } from 'cc';
import { actorMotion, createArenaCombat, gameRules, readArenaCheckpoint, type ArenaMode, type School } from './Shared';

const SAVE_KEY = 'xtzs-cocos-campaign-v1';

const schoolColors: Record<School, Color> = {
    sword:new Color(183,245,255), talisman:new Color(255,154,77), frost:new Color(143,216,255),
    thunder:new Color(196,181,253), qi:new Color(240,166,255),
};
import { ActorSprites } from './ActorSprites';

const { ccclass, property } = _decorator;
const hostile = new Color(255, 170, 105), enemyColor = new Color(103, 179, 148);
const stone = new Color(49, 70, 76), mortar = new Color(37, 57, 65);
const wall = new Color(20, 33, 44), altar = new Color(189, 224, 188);
const robe = new Color(220, 242, 227), sword = new Color(81, 203, 190);

@ccclass('ArenaPreview')
export class ArenaPreview extends Component {
    private combat = createArenaCombat();
    @property(Label)
    status: Label | null = null;

    private tracker = actorMotion.createTracker();
    private lastStatus = '';
    private lastSavedStage = 0;
    private keys = new Set<KeyCode>();
    private touchId: number | null = null;
    private touchOrigin = new Vec2();
    private stick = new Vec2();
    private graphics: Graphics | null = null;
    private actors: ActorSprites | null = null;
    private facingX = 0;
    private facingY = 1;

    onDestroy(): void { this.actors?.dispose(); }

    onEnable(): void {
        this.graphics = this.getComponent(Graphics) || this.addComponent(Graphics);
        this.actors ??= new ActorSprites(this.node);
        input.on(Input.EventType.KEY_DOWN, this.keyDown, this);
        input.on(Input.EventType.KEY_UP, this.keyUp, this);
        input.on(Input.EventType.TOUCH_START, this.touchStart, this);
        input.on(Input.EventType.TOUCH_MOVE, this.touchMove, this);
        input.on(Input.EventType.TOUCH_END, this.touchEnd, this);
        input.on(Input.EventType.TOUCH_CANCEL, this.touchEnd, this);
        game.on(Game.EVENT_HIDE, this.resetInput, this);
        game.on(Game.EVENT_SHOW, this.resetInput, this);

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
        this.keys.clear(); this.touchId = null; this.stick.set(0, 0); this.combat.resetClock();
        if (this.combat.state.phase !== 'clear') this.lastSavedStage = 0;
    }

    private setStatus(text: string): void {
        if (this.status && text !== this.lastStatus) { this.status.string = text; this.lastStatus = text; }
    }

    openUpgrade(): void { if (this.combat.openUpgrade()) this.resetInput(); }
    selectFirst(): void { this.combat.chooseUpgrade(0); }
    selectSecond(): void { this.combat.chooseUpgrade(1); }
    selectThird(): void { this.combat.chooseUpgrade(2); }

    private startingSchool: School = 'sword';

    selectSchool(school: School): void { this.startingSchool = school; this.restart(); }
    restart(): void { this.combat = createArenaCombat(42,this.startingSchool,this.combat.state.mode); this.resetInput(); }

    startCampaign(): void {
        this.combat = createArenaCombat(42,this.startingSchool,'campaign');
        this.resetInput();
    }

    startTrial(): void {
        this.combat = createArenaCombat(42,this.startingSchool);
        this.resetInput();
    }

    continueCampaign(): void {
        let saved = this.combat.checkpoint();
        try {
            if (saved) sys.localStorage.setItem(SAVE_KEY,JSON.stringify(saved));
            else if (this.combat.state.mode !== 'campaign' || this.combat.state.phase === 'dead') saved = readArenaCheckpoint(sys.localStorage.getItem(SAVE_KEY));
        } catch { /* Continue with an in-memory checkpoint if storage is unavailable. */ }
        if (!saved) return;
        this.startingSchool = saved.school;
        this.combat = createArenaCombat(saved.seed,saved.school,'campaign',saved);
        this.resetInput();
    }

    private keyDown(event: EventKeyboard): void {
        if (event.keyCode === KeyCode.KEY_R) { this.restart(); return; }
        if (event.keyCode === KeyCode.KEY_E) { this.openUpgrade(); return; }
        if (this.combat.state.offer.length) {
            const index = [KeyCode.DIGIT_1, KeyCode.DIGIT_2, KeyCode.DIGIT_3].indexOf(event.keyCode);
            if (index >= 0) this.combat.chooseUpgrade(index);
            return;
        }
        this.keys.add(event.keyCode);
    }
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
        const { x: beforeX, y: beforeY } = this.combat.state.player;
        this.combat.advance(dt,x,y);
        const state = this.combat.state;
        const dx = state.player.x - beforeX, dy = state.player.y - beforeY;
        if (Math.hypot(dx,dy) > 0.01) { this.facingX = dx; this.facingY = dy; }
        const context = state.mode === 'campaign' ? `战役样板 · 第 ${state.stage} 关` : '玄剑宗试炼';
        const remaining = Math.max(0,Math.ceil(state.goal.seconds-state.time));
        const goal = state.goal.quota === null ? `守关 ${remaining} 秒` : `斩杀 ${state.stageKills}/${state.goal.quota} 或守关 ${remaining} 秒`;
        const text = state.phase === 'clear' ? (state.mode === 'campaign' && state.stage < 63 ? '过关 · 继续战役' : '已完成 · R 重开') : state.phase === 'dead' ? '失败 · R 重开'
            : state.phase === 'survive' ? [goal,state.notice].filter(Boolean).join(' · ') : state.notice;
        const progress = `气血 ${Math.ceil(state.player.hp)}/${state.player.maxHp} · 修为 ${state.player.level} 级 ${state.player.xp}/${state.player.xpNeed} · 斩杀 ${state.kills}`;
        const cards = state.offer.map((card, i) => `${i + 1}. ${card.title}（${card.description}）`).join('\n');
        const upgrade = state.pendingLevels && (state.phase === 'survive' || state.phase === 'elder') ? ` · E 选卡 ×${state.pendingLevels}` : '';
        const synergy = state.trial.frostSword || state.trial.fireThunder ? ` · 霜剑 ${state.trial.frostSword} / 焚雷 ${state.trial.fireThunder}` : '';
        this.setStatus(cards ? `${context} · ${progress}\n${cards}` : `${context} · ${text} · ${progress}${upgrade}${synergy}`);
        if (state.mode === 'campaign' && state.phase === 'clear' && this.lastSavedStage !== state.stage) {
            this.lastSavedStage = state.stage;
            try {
                const save = this.combat.checkpoint();
                if (save) sys.localStorage.setItem(SAVE_KEY,JSON.stringify(save));
                else sys.localStorage.removeItem(SAVE_KEY);
            } catch { /* Storage may be unavailable; the current play session remains usable. */ }
        }
        this.paint();
    }

    private paint(): void {
        const g = this.graphics, ui = this.getComponent(UITransform);
        if (!g || !ui) return;
        const { config, grid, player, trial, time, enemies, projectiles, effects } = this.combat.state;
        const { TILE: tile, COLS: cols, ROWS: rows } = config;
        const w = ui.width, h = ui.height;
        const cx = Math.max(0, Math.min(cols * tile - w, player.x - w / 2));
        const cy = Math.max(0, Math.min(rows * tile - h, player.y - h / 2));
        const projectX = (x: number) => x - cx - w / 2;
        const projectY = (y: number) => h / 2 + cy - y;
        g.clear();
        const x0 = Math.floor(cx / tile), x1 = Math.min(cols - 1, Math.floor((cx + w) / tile));
        const y0 = Math.floor(cy / tile), y1 = Math.min(rows - 1, Math.floor((cy + h) / tile));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            g.fillColor = grid[y * cols + x] ? ((x + y) % 2 ? stone : mortar) : wall;
            g.rect(projectX(x * tile), projectY((y + 1) * tile), tile, tile); g.fill();
        }
        g.strokeColor = altar; g.lineWidth = 2;
        g.circle(projectX(((cols >> 1) + 0.5) * tile), projectY(((rows >> 1) + 0.5) * tile), 54); g.stroke();
        for (const node of trial.nodes) {
            if (trial.chosen && node !== trial.chosen) continue;
            const x = projectX(node.x), y = projectY(node.y);
            g.strokeColor = Color.fromHEX(new Color(), node.color); g.lineWidth = 2;
            g.circle(x, y, 62); g.stroke();
            if (node.progress > 0) {
                g.lineWidth = 6;
                g.arc(x, y, 62, Math.PI / 2, Math.PI / 2 - Math.PI * 2 * Math.min(1, node.progress / gameRules.trialChannelSeconds), true);
                g.stroke();
            }
        }
        this.actors?.begin();
        for (const enemy of enemies) {
            const x = projectX(enemy.x), y = projectY(enemy.y);
            if (x < -w / 2 - 80 || x > w / 2 + 80 || y < -h / 2 - 80 || y > h / 2 + 80) continue;
            const pose = enemy.elder ? actorMotion.elderPose(enemy.cast,enemy.releasedAt,time) : null;
            const tilt = pose ? pose.windup * 12 - pose.recovery * 8 : 0;
            if (!this.actors?.draw(enemy,enemy.elder ? 'elder' : 'walker',x,y,time,player.x-enemy.x,0,tilt)) {
                g.fillColor = enemy.elder ? hostile : enemyColor;
                g.circle(x,y,enemy.r); g.fill();
            }
            if (enemy.cast) {
                g.strokeColor = hostile; g.lineWidth = 2;
                for (const area of enemy.cast.areas) {
                    const ax = projectX(area.x), ay = projectY(area.y);
                    g.circle(ax,ay,area.r); g.stroke();
                    if (area.inner) { g.circle(ax,ay,area.inner); g.stroke(); }
                }
                for (const angle of enemy.cast.volley) {
                    g.moveTo(x,y); g.lineTo(x + Math.cos(angle)*330,y - Math.sin(angle)*330); g.stroke();
                }
            }
        }
        for (const effect of effects) {
            const fromX = projectX(effect.x), fromY = projectY(effect.y);
            g.strokeColor = schoolColors[effect.kind]; g.lineWidth = effect.kind === 'frost' ? 5 : 2;
            if (effect.to) { g.moveTo(fromX,fromY); g.lineTo(projectX(effect.to.x),projectY(effect.to.y)); }
            else g.circle(fromX,fromY,effect.radius);
            g.stroke();
        }
        for (const bolt of projectiles) {
            g.fillColor = bolt.hostile ? hostile : sword;
            g.circle(projectX(bolt.x),projectY(bolt.y),bolt.radius); g.fill();
        }
        const pose = this.tracker.sample(player, time);
        const px = projectX(player.x), py = projectY(player.y);
        const lean = pose.flip * pose.speed * 6;
        g.fillColor = sword; g.moveTo(px - 23, py - 3); g.lineTo(px + 26, py); g.lineTo(px + 16, py + 4); g.close(); g.fill();
        if (!this.actors?.draw(player,'hero',px,py,time,this.facingX,this.facingY,-pose.speed*7)) {
            g.fillColor = robe; g.moveTo(px - 10, py + 3); g.lineTo(px + lean, py + 28); g.lineTo(px + 11, py + 3); g.close(); g.fill();
            g.circle(px + lean, py + 30, 5); g.fill();
        }
        this.actors?.end();
    }
}
