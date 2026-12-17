import { _decorator, Button, Color, Component, Label, Node, SafeArea, UITransform, Widget } from 'cc';
import { ArenaPreview } from './ArenaPreview';

const { ccclass } = _decorator;

@ccclass('TrialBootstrap')
export class TrialBootstrap extends Component {
    private hudRoot: Node | null = null;

    start(): void {
        const arena = this.attach('Arena');
        const fill = arena.addComponent(Widget);
        fill.isAlignLeft = fill.isAlignRight = fill.isAlignTop = fill.isAlignBottom = true;
        fill.left = fill.right = fill.top = fill.bottom = 0;
        fill.updateAlignment();
        const preview = arena.addComponent(ArenaPreview);
        const safeHud = this.attach('Safe HUD');
        const safeArea = safeHud.addComponent(SafeArea);
        safeArea.symmetric = false;
        safeArea.updateArea();
        this.hudRoot = safeHud;
        const hud = this.attach('Status', safeHud).addComponent(Label);
        hud.fontSize = 19;
        hud.lineHeight = 24;
        hud.color = new Color(238, 249, 244);
        hud.node.getComponent(UITransform)?.setContentSize(900,130);
        const position = hud.node.addComponent(Widget);
        position.isAlignTop = position.isAlignHorizontalCenter = true;
        position.top = 14;
        position.updateAlignment();
        preview.status = hud;
        this.button('升级', -192, () => preview.openUpgrade());
        this.button('选 1', -96, () => preview.selectFirst());
        this.button('选 2', 0, () => preview.selectSecond());
        this.button('选 3', 96, () => preview.selectThird());
        this.button('重开', 192, () => preview.restart());
        this.button('剑', -192, () => preview.selectSchool('sword'), 70);
        this.button('火', -96, () => preview.selectSchool('talisman'), 70);
        this.button('冰', 0, () => preview.selectSchool('frost'), 70);
        this.button('雷', 96, () => preview.selectSchool('thunder'), 70);
        this.button('罡', 192, () => preview.selectSchool('qi'), 70);
        this.button('无尽试炼', -174, () => preview.startEndless(), 124, 112);
        this.button('新战役', -58, () => preview.startCampaign(), 124, 112);
        this.button('继续战役', 58, () => preview.continueCampaign(), 124, 112);
        this.button('暂停／继续', 174, () => preview.togglePause(), 124, 112);
        preview.storyButton = this.button('继续对白', 0, () => preview.advanceStory(), 184, 130);
        preview.storyButton.active = false;
    }

    private attach(name: string, parent = this.node): Node {
        const node = new Node(name);
        node.layer = parent.layer;
        node.addComponent(UITransform);
        parent.addChild(node);
        return node;
    }

    private button(text: string, offset: number, click: () => void, bottom = 16, width = 96): Node {
        const node = this.attach(text, this.hudRoot ?? this.node);
        node.getComponent(UITransform)?.setContentSize(width,48);
        const labelNode = new Node('Caption');
        labelNode.layer = node.layer;
        node.addChild(labelNode);
        const label = labelNode.addComponent(Label);
        label.string = text; label.fontSize = 20;
        label.color = new Color(178, 239, 218);
        labelNode.getComponent(UITransform)?.setContentSize(width,48);
        const position = node.addComponent(Widget);
        position.isAlignBottom = position.isAlignHorizontalCenter = true;
        position.bottom = bottom;
        position.horizontalCenter = offset;
        position.updateAlignment();
        node.addComponent(Button);
        node.on(Button.EventType.CLICK, click, this);
        return node;
    }
}
