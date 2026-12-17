import { _decorator, Color, Component, EventKeyboard, EventTouch, Game, game, Graphics, Input, input, KeyCode, Label, Node, sys, UITransform, Vec2 } from 'cc';
import { actorMotion, createArenaCombat, gameRules, readArenaCheckpoint, type ArenaMode, type School } from './Shared';

const SAVE_KEY = 'xtzs-cocos-campaign-v1';

const schoolColors: Record<School, Color> = {
    sword:new Color(183,245,255), talisman:new Color(255,154,77), frost:new Color(143,216,255),
    thunder:new Color(196,181,253), qi:new Color(240,166,255),
};
import { ActorSprites } from './ActorSprites';
import { StoryPortraits } from './StoryPortraits';

const { ccclass, property } = _decorator;
const hostile = new Color(255, 170, 105), enemyColor = new Color(103, 179, 148);
const warningColors = {
    fireNova: new Color(255, 154, 77), frostPrison: new Color(191, 233, 255),
    boneSpikes: new Color(242, 236, 221), poisonRain: new Color(167, 224, 122),
};
const hazardColors = { fire: new Color(255, 120, 62, 78), poison: new Color(138, 194, 79, 78) };
const stone = new Color(49, 70, 76), mortar = new Color(37, 57, 65);
const wall = new Color(20, 33, 44), altar = new Color(189, 224, 188);
const cooldownInactive = new Color(69, 91, 98);
const schoolLabels: Record<School, string> = { sword: '剑', talisman: '火', frost: '冰', thunder: '雷', qi: '罡' };
const schoolOrder = Object.keys(schoolLabels) as School[];
const robe = new Color(220, 242, 227), sword = new Color(81, 203, 190);

@ccclass('ArenaPreview')
export class ArenaPreview extends Component {
    private combat = createArenaCombat(Math.floor(Math.random()*0x100000000),'sword','endless');
    @property(Label)
    status: Label | null = null;
    storyButton: Node | null = null;
    private portraits: StoryPortraits | null = null;
    private storyText = '';
    private storyElapsed = 0;
    private storyRevealed = false;

    private tracker = actorMotion.createTracker();
    private lastStatus = '';
    private lastSavedStage = 0;
    private keys = new Set<KeyCode>();
    private touchId: number | null = null;
    private paused = false;
    private hidden = false;
    private touchOrigin = new Vec2();
    private stick = new Vec2();
    private graphics: Graphics | null = null;
    private actors: ActorSprites | null = null;
    private skillLabels: Label[] = [];
    private facingX = 0;
    private facingY = 1;

    onDestroy(): void { this.actors?.dispose(); this.portraits?.dispose(); }

    onEnable(): void {
        this.graphics = this.getComponent(Graphics) || this.addComponent(Graphics);
        this.actors ??= new ActorSprites(this.node);
        if (!this.skillLabels.length) {
            for (const school of schoolOrder) {
                const node = new Node(`Skill-${school}`);
                node.layer = this.node.layer;
                this.node.addChild(node);
                const label = node.addComponent(Label);
                label.fontSize = 16;
                label.lineHeight = 23;
                label.string = schoolLabels[school];
                this.skillLabels.push(label);
            }
        }
        input.on(Input.EventType.KEY_DOWN, this.keyDown, this);
        input.on(Input.EventType.KEY_UP, this.keyUp, this);
        input.on(Input.EventType.TOUCH_START, this.touchStart, this);
        input.on(Input.EventType.TOUCH_MOVE, this.touchMove, this);
        input.on(Input.EventType.TOUCH_END, this.touchEnd, this);
        input.on(Input.EventType.TOUCH_CANCEL, this.touchEnd, this);
        game.on(Game.EVENT_HIDE, this.onHide, this);
        game.on(Game.EVENT_SHOW, this.onShow, this);

    }

    onDisable(): void {
        input.off(Input.EventType.KEY_DOWN, this.keyDown, this);
        input.off(Input.EventType.KEY_UP, this.keyUp, this);
        input.off(Input.EventType.TOUCH_START, this.touchStart, this);
        input.off(Input.EventType.TOUCH_MOVE, this.touchMove, this);
        input.off(Input.EventType.TOUCH_END, this.touchEnd, this);
        input.off(Input.EventType.TOUCH_CANCEL, this.touchEnd, this);
        game.off(Game.EVENT_HIDE, this.onHide, this);
        game.off(Game.EVENT_SHOW, this.onShow, this);
        this.hidden = false;
        this.resetInput();
    }

    private onHide(): void {
        this.hidden = true;
        this.paused = true;
        this.resetInput();
    }

    private onShow(): void {
        this.hidden = false;
        this.resetInput();
    }

    togglePause(): void {
        if (this.hidden) return;
        this.paused = !this.paused;
        this.resetInput();
    }

    private resetInput(): void {
        this.keys.clear(); this.touchId = null; this.stick.set(0, 0); this.combat.resetClock();
        if (this.combat.state.phase !== 'clear') this.lastSavedStage = 0;
    }

    private setStatus(text: string): void {
        if (this.status && text !== this.lastStatus) { this.status.string = text; this.lastStatus = text; }
    }

    openUpgrade(): void { if (!this.paused && this.combat.openUpgrade()) this.resetInput(); }
    selectFirst(): void { if (!this.paused) this.combat.chooseUpgrade(0); }
    selectSecond(): void { if (!this.paused) this.combat.chooseUpgrade(1); }
    selectThird(): void { if (!this.paused) this.combat.chooseUpgrade(2); }

    private startingSchool: School = 'sword';

    advanceStory(): void {
        const line = this.combat.storyLine();
        if (this.paused || !line) return;
        if (!this.storyRevealed && this.storyElapsed * 30 < line.text.length) {
            this.storyRevealed = true;
            return;
        }
        if (this.combat.advanceStory()) {
            this.storyText = '';
            this.resetInput();
        }
    }

    selectSchool(school: School): void {
        if (this.paused) return;
        if (this.combat.state.prologue) {
            const campaign = this.combat.beginCampaign(school);
            if (!campaign) return;
            this.combat = campaign;
            this.startingSchool = school;
            this.resetInput();
            return;
        }
        this.startingSchool = school;
        this.restart();
    }
    restart(): void {
        if (this.paused) return;
        if (this.combat.state.mode === 'endless') { this.startEndless(); return; }
        if (this.combat.state.prologue) { this.startCampaign(); return; }
        this.combat = createArenaCombat(42,this.startingSchool,this.combat.state.mode);
        this.resetInput();
    }

    startCampaign(): void {
        if (this.paused) return;
        this.combat = createArenaCombat(42,'sword','campaign',undefined,'prologue');
        this.resetInput();
    }

    startEndless(): void {
        if (this.paused) return;
        this.combat = createArenaCombat(Math.floor(Math.random()*0x100000000),this.startingSchool,'endless');
        this.resetInput();
    }

    continueCampaign(): void {
        if (this.paused) return;
        let saved = this.combat.checkpoint();
        try {
            if (saved) sys.localStorage.setItem(SAVE_KEY,JSON.stringify(saved));
            else if (this.combat.state.mode !== 'campaign' || this.combat.state.prologue || this.combat.state.phase === 'dead') saved = readArenaCheckpoint(sys.localStorage.getItem(SAVE_KEY));
        } catch { /* Continue with an in-memory checkpoint if storage is unavailable. */ }
        if (!saved) return;
        this.startingSchool = saved.school;
        this.combat = createArenaCombat(saved.seed,saved.school,'campaign',saved);
        this.resetInput();
    }

    private keyDown(event: EventKeyboard): void {
        if (event.keyCode === KeyCode.ESCAPE || event.keyCode === KeyCode.KEY_P) {
            if (!this.keys.has(event.keyCode)) {
                this.togglePause();
                this.keys.add(event.keyCode);
            }
            return;
        }
        if (this.paused) return;
        if (this.combat.state.phase === 'story' && event.keyCode === KeyCode.ENTER) { this.advanceStory(); return; }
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
        if (this.paused || this.touchId !== null || this.combat.state.phase === 'story' || this.combat.state.phase === 'path') return;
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
        if (!this.paused) this.combat.advance(dt,x,y);
        const state = this.combat.state;
        const dx = state.player.x - beforeX, dy = state.player.y - beforeY;
        if (Math.hypot(dx,dy) > 0.01) { this.facingX = dx; this.facingY = dy; }
        const { endless, prologue } = state;
        const story = this.combat.storyLine();
        if (this.storyButton) this.storyButton.active = !!story && !this.paused;
        const context = prologue ? '战役 · 序章' : endless ? '玄剑宗无尽试炼' : state.mode === 'campaign' ? `战役样板 · 第 ${state.stage} 关` : '玄剑宗试炼';
        const remaining = Math.max(0,Math.ceil(state.goal.seconds-state.time));
        const elder = endless && state.enemies.find(enemy => enemy.elder);
        const goal = endless ? `第 ${endless.wave} 波 · 下一波 ${Math.max(0,Math.ceil(endless.nextWaveAt-state.time-1e-9))} 秒 · 已击败长老 ${endless.elders}${elder ? ` · 长老气血 ${Math.ceil(elder.hp)}/${elder.maxHp}` : ` · 长老降临 ${Math.max(0,Math.ceil(endless.nextElder-state.time-1e-9))} 秒`}`
            : prologue ? `斩杀 ${Math.min(state.stageKills,state.goal.quota ?? 0)}/${state.goal.quota}`
            : state.goal.quota === null ? `守关 ${remaining} 秒` : `斩杀 ${state.stageKills}/${state.goal.quota} 或守关 ${remaining} 秒`;
        const text = state.phase === 'clear' ? (state.mode === 'campaign' && state.stage < 63 ? '过关 · 继续战役' : '已完成 · R 重开') : state.phase === 'dead' ? '失败 · R 重开'
            : endless || state.phase === 'survive' ? [goal,state.notice].filter(Boolean).join(' · ') : state.notice;
        const progress = `气血 ${Math.ceil(state.player.hp)}/${state.player.maxHp} · 修为 ${state.player.level} 级 ${Math.floor(state.player.xp)}/${state.player.xpNeed} · 斩杀 ${state.kills}`;
        const cards = state.offer.map((card, i) => `${i + 1}. ${card.title}（${card.description}）`).join('\n');
        const hasBreakthrough = this.combat.hasPendingBreakthrough();
        const upgrade = hasBreakthrough ? ` · E 突破 · 免费${state.pendingLevels ? `（升级 ×${state.pendingLevels}）` : ''}`
            : !prologue && state.pendingLevels && (state.phase === 'survive' || state.phase === 'elder') ? ` · E 选卡 ×${state.pendingLevels}` : '';
        const synergy = state.trial.frostSword || state.trial.fireThunder ? ` · 霜剑 ${state.trial.frostSword} / 焚雷 ${state.trial.fireThunder}` : '';
        const summary = this.combat.summary();
        if (summary) {
            const result = `第 ${summary.wave} 波 · 生存 ${summary.seconds} 秒 · 长老 ${summary.elders} 位 · 斩杀 ${summary.kills} · 积分 ${summary.score}`;
            const report = `修为 ${summary.level} 级 · 致命来源：${summary.cause ?? '未知'} · 阵眼 ${summary.node ?? '未激活'} · 霜剑 ${summary.frostSword} / 焚雷 ${summary.fireThunder}`;
            this.setStatus(`${context} · 试炼结束\n${result}\n${report}\n种子 ${summary.seed.toString(36)} · 选功法或按 R 重开`);
        } else if (this.paused) {
            this.setStatus(`${context} · 已暂停，点「暂停／继续」返回游戏`);
        } else if (story) {
            if (this.storyText !== story.text) {
                this.storyText = story.text;
                this.storyElapsed = 0;
                this.storyRevealed = false;
            }
            this.storyElapsed += Math.min(dt, 0.1);
            const dialogue = this.storyRevealed ? story.text : story.text.slice(0, Math.floor(this.storyElapsed * 30));
            this.setStatus(`${context}${story.speaker ? ` · ${story.speaker}` : ''}\n${dialogue}`);
        } else if (state.phase === 'path') {
            this.setStatus(`${context} · 武功尽废，重新择道\n点下方「剑／火／冰／雷／罡」进入第一关`);
        } else if (cards) {
            this.setStatus(`${context} · ${progress}\n${cards}`);
        } else if (state.subtitle) {
            this.setStatus(state.subtitle);
        } else {
            this.setStatus(`${context} · ${text}\n${progress}${upgrade}${synergy}`);
        }
        if (state.mode === 'campaign' && !prologue && state.phase === 'clear' && this.lastSavedStage !== state.stage) {
            this.lastSavedStage = state.stage;
            try {
                const save = this.combat.checkpoint();
                if (save) sys.localStorage.setItem(SAVE_KEY,JSON.stringify(save));
                else sys.localStorage.removeItem(SAVE_KEY);
            } catch { /* Storage may be unavailable; the current play session remains usable. */ }
        }
        this.paint();
        const ui = this.getComponent(UITransform);
        if (story && ui && !this.portraits) this.portraits = new StoryPortraits(this.node);
        if (ui) this.portraits?.show(story?.speaker ?? null, ui.width, ui.height);
        if (!story) this.storyText = '';
    }

    private paint(): void {
        const g = this.graphics, ui = this.getComponent(UITransform);
        if (!g || !ui) return;
        const { config, grid, player, trial, time, enemies, projectiles, effects, warnings, hazards, endless } = this.combat.state;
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
        if (!endless || this.combat.state.phase === 'elder') {
            g.strokeColor = altar; g.lineWidth = 2;
            g.circle(projectX(((cols >> 1) + 0.5) * tile), projectY(((rows >> 1) + 0.5) * tile), 54); g.stroke();
        }
        for (const node of trial.nodes) {
            if (trial.chosen && (endless || node !== trial.chosen)) continue;
            const x = projectX(node.x), y = projectY(node.y);
            g.strokeColor = Color.fromHEX(new Color(), node.color); g.lineWidth = 2;
            g.circle(x, y, 62); g.stroke();
            if (node.progress > 0) {
                g.lineWidth = 6;
                g.arc(x, y, 62, Math.PI / 2, Math.PI / 2 - Math.PI * 2 * Math.min(1, node.progress / gameRules.trialChannelSeconds), true);
                g.stroke();
            }
        }
        for (const area of hazards) {
            g.fillColor = hazardColors[area.type];
            g.circle(projectX(area.x),projectY(area.y),area.radius); g.fill();
        }
        for (const enemy of enemies) {
            const rush = enemy.cast?.rush;
            if (!rush) continue;
            g.strokeColor = warningColors.boneSpikes; g.lineWidth = 3;
            g.moveTo(projectX(enemy.x),projectY(enemy.y));
            g.lineTo(projectX(enemy.x + rush.dx*rush.range),projectY(enemy.y + rush.dy*rush.range)); g.stroke();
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
        for (const area of warnings) {
            const x = projectX(area.x), y = projectY(area.y);
            g.strokeColor = area.kind ? warningColors[area.kind] : hostile; g.lineWidth = 2;
            g.circle(x,y,area.r); g.stroke();
            if (area.inner) { g.circle(x,y,area.inner); g.stroke(); }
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
        this.paintCooldowns(g, w, h);
    }

    private paintCooldowns(g: Graphics, width: number, height: number): void {
        const { player, spellCooldowns } = this.combat.state;
        const radius = 14, spacing = 34;
        const y = -height / 2 + 42;
        for (let i = 0; i < schoolOrder.length; i++) {
            const school = schoolOrder[i];
            const x = -width / 2 + 25 + i * spacing;
            const active = !!player.weapons[school];
            const remaining = spellCooldowns[school] ?? 0;
            this.skillLabels[i].node.setPosition(x, y);
            this.skillLabels[i].color = active ? schoolColors[school] : cooldownInactive;
            g.lineWidth = 2;
            g.strokeColor = cooldownInactive;
            g.circle(x, y, radius);
            g.stroke();
            if (!active) continue;
            g.strokeColor = schoolColors[school];
            if (remaining === 0) g.circle(x, y, radius);
            else if (remaining < 1) g.arc(x, y, radius, Math.PI / 2, Math.PI / 2 - (1 - remaining) * Math.PI * 2, true);
            else continue;
            g.stroke();
        }
    }
}
