import { _decorator, Button, Color, Component, Label, Node, UITransform, Widget } from 'cc';
import { ArenaPreview } from './ArenaPreview';

const { ccclass } = _decorator;

@ccclass('TrialBootstrap')
export class TrialBootstrap extends Component {
    start(): void {
        const arena = this.attach('Arena');
        const fill = arena.addComponent(Widget);
        fill.isAlignLeft = fill.isAlignRight = fill.isAlignTop = fill.isAlignBottom = true;
        fill.left = fill.right = fill.top = fill.bottom = 0;
        fill.updateAlignment();
        const preview = arena.addComponent(ArenaPreview);
        const hud = this.attach('Status').addComponent(Label);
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
        this.button('试炼', -104, () => preview.startTrial(), 124);
        this.button('新战役', 0, () => preview.startCampaign(), 124);
        this.button('继续', 104, () => preview.continueCampaign(), 124);
    }

    private attach(name: string): Node {
        const node = new Node(name);
        node.addComponent(UITransform);
        this.node.addChild(node);
        return node;
    }

    private button(text: string, offset: number, click: () => void, bottom = 16): void {
        const node = this.attach(text);
        node.getComponent(UITransform)?.setContentSize(96,48);
        const labelNode = new Node('Caption');
        node.addChild(labelNode);
        const label = labelNode.addComponent(Label);
        label.string = text; label.fontSize = 20;
        label.color = new Color(178, 239, 218);
        labelNode.getComponent(UITransform)?.setContentSize(96,48);
        const position = node.addComponent(Widget);
        position.isAlignBottom = position.isAlignHorizontalCenter = true;
        position.bottom = bottom;
        position.horizontalCenter = offset;
        position.updateAlignment();
        node.addComponent(Button);
        node.on(Button.EventType.CLICK, click, this);
    }
}
