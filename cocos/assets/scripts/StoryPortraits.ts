import { Color, Graphics, isValid, Node, Rect, resources, Size, Sprite, SpriteFrame, Texture2D, UITransform } from 'cc';
import { actorFrames } from './ActorFrames';

const elders = ['剑冢长老', '赤霄真人', '冰魄仙子', '白骨尊者', '毒叟', '天音长老'];

export class StoryPortraits {
    private readonly root = new Node('Prologue portraits');
    private readonly backdrop: Graphics;
    private readonly portraits: Sprite[];
    private readonly frames: SpriteFrame[] = [];
    private requested = false;

    constructor(parent: Node) {
        this.root.layer = parent.layer;
        parent.addChild(this.root);
        this.root.addComponent(UITransform);
        this.backdrop = this.root.addComponent(Graphics);
        this.portraits = [...elders, '无名剑修'].map(name => {
            const node = new Node(name);
            node.layer = this.root.layer;
            this.root.addChild(node);
            const ui = node.addComponent(UITransform);
            ui.setAnchorPoint(0.5, 0);
            const sprite = node.addComponent(Sprite);
            sprite.sizeMode = Sprite.SizeMode.CUSTOM;
            return sprite;
        });
        this.root.active = false;
    }

    private load(): void {
        this.requested = true;
        resources.load('xtzs/actors/texture', Texture2D, (error, texture) => {
            if (error || !texture || !isValid(this.root, true)) return;
            this.setFrame(0, texture, actorFrames.elder);
            this.setFrame(6, texture, actorFrames.front);
        });
        for (let i = 1; i < elders.length; i++) {
            resources.load(`xtzs/story-elder-${i}/texture`, Texture2D, (error, texture) => {
                if (!error && texture && isValid(this.root, true)) {
                    this.setFrame(i, texture, { x: 0, y: 0, w: texture.width, h: texture.height });
                }
            });
        }
    }

    private setFrame(index: number, texture: Texture2D, { x, y, w, h }: { x: number; y: number; w: number; h: number }): void {
        const frame = new SpriteFrame();
        frame.reset({ texture, rect: new Rect(x, y, w, h), originalSize: new Size(w, h) });
        this.frames.push(frame);
        this.portraits[index].spriteFrame = frame;
    }

    show(speaker: string | null, width: number, height: number): void {
        this.root.active = speaker !== null;
        if (speaker === null) return;
        if (!this.requested) this.load();
        const g = this.backdrop;
        g.clear();
        g.fillColor = new Color(4, 10, 16, 228);
        g.rect(-width / 2, -height / 2, width, height);
        g.fill();
        const spacing = width * 0.105;
        this.portraits.forEach((sprite, i) => {
            const rect = sprite.spriteFrame?.rect;
            if (!rect) return;
            const active = i === 6 ? speaker === '你' || speaker === sprite.node.name : sprite.node.name === speaker;
            const h = Math.min(height * (i === 6 ? 0.44 : 0.36), spacing * 1.3 * rect.height / rect.width) * (active ? 1.07 : 1);
            sprite.node.setPosition(i === 6 ? width * 0.36 : spacing * (i - 3.5), -height * 0.09);
            sprite.node.getComponent(UITransform)?.setContentSize(h * rect.width / rect.height, h);
            sprite.color = new Color(255, 255, 255, active || !speaker ? 255 : 125);
        });
    }

    dispose(): void {
        this.root.destroy();
        for (const frame of this.frames) frame.destroy();
    }
}
