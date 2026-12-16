import { isValid, Layers, Node, Rect, resources, Size, Sprite, SpriteFrame, Texture2D, UITransform } from 'cc';
import { actorFrames } from './ActorFrames';
import { actorMotion } from './Shared';

type Frame = keyof typeof actorFrames;
type Entity = { x: number; y: number };
type Entry = { node: Node; sprite: Sprite; frame: Frame | null };

export class ActorSprites {
    private root: Node;
    private frames = new Map<Frame, SpriteFrame>();
    private active = new Map<Entity, Entry>();
    private spare: Entry[] = [];
    private tracker = actorMotion.createTracker();
    private seen = new Set<Entity>();

    constructor(parent: Node) {
        this.root = new Node('Actors');
        this.root.layer = Layers.Enum.UI_2D;
        parent.addChild(this.root);
        resources.load('xtzs/actors/texture', Texture2D, (error, texture) => {
            if (error || !texture || !isValid(this.root, true)) return;
            for (const key of Object.keys(actorFrames) as Frame[]) {
                const { x,y,w,h } = actorFrames[key];
                const frame = new SpriteFrame();
                frame.reset({ texture, rect: new Rect(x,y,w,h), originalSize: new Size(w,h) });
                this.frames.set(key,frame);
            }
        });
    }

    begin(): void { this.seen.clear(); }

    draw(entity: Entity, role: 'hero' | 'walker' | 'elder', x: number, y: number, time: number, facingX: number, facingY: number, tilt = 0): boolean {
        if (!this.frames.size) return false;
        this.seen.add(entity);
        const pose = this.tracker.sample(entity,time);
        const movingVertical = Math.abs(facingY) > Math.abs(facingX);
        const heroFrame = movingVertical ? (facingY < 0 ? 'back' : 'front') : (facingX ? 'side' : 'front');
        const key: Frame = role === 'hero' ? heroFrame : role === 'elder' ? 'elder' : (`walk${pose.frame}` as Frame);
        const frame = this.frames.get(key);
        if (!frame) return false;
        let entry = this.active.get(entity);
        if (!entry) {
            entry = this.spare.pop();
            if (!entry) {
                const node = new Node('Actor');
                node.layer = Layers.Enum.UI_2D;
                this.root.addChild(node);
                const ui = node.addComponent(UITransform);
                ui.setAnchorPoint(0.5,0);
                const sprite = node.addComponent(Sprite);
                sprite.sizeMode = Sprite.SizeMode.CUSTOM;
                entry = { node, sprite, frame:null };
            }
            this.active.set(entity,entry);
            entry.node.active = true;
        }
        const height = role === 'elder' ? 162 : role === 'hero' ? 80 : 56;
        if (entry.frame !== key) {
            entry.sprite.spriteFrame = frame;
            const rect = actorFrames[key];
            entry.node.getComponent(UITransform)?.setContentSize(height * rect.w / rect.h,height);
            entry.frame = key;
        }
        const flip = role === 'walker' ? pose.flip : role === 'hero' && heroFrame !== 'side' ? 1 : facingX < 0 ? -1 : 1;
        entry.node.setScale(flip,1,1);
        entry.node.setPosition(x,y + (role === 'hero' ? 7 : 0));
        entry.node.angle = tilt * flip;
        return true;
    }

    end(): void {
        for (const [entity,entry] of this.active) {
            if (this.seen.has(entity)) continue;
            entry.node.active = false;
            this.active.delete(entity);
            this.spare.push(entry);
        }
    }

    dispose(): void {
        for (const { sprite } of [...this.active.values(),...this.spare]) sprite.spriteFrame = null;
        this.root.destroy();
        for (const frame of this.frames.values()) frame.destroy();
        this.frames.clear(); this.active.clear(); this.spare.length = 0;
    }
}
