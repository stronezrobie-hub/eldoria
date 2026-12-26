import Phaser from "phaser";

export class Player extends Phaser.GameObjects.Container {
  private readonly speed = 180;
  private readonly bodyShape: Phaser.GameObjects.Ellipse;

  constructor(scene: Phaser.Scene, x: number, y: number) {
    super(scene, x, y);
    const shadow = scene.add.ellipse(0, 9, 25, 11, 0x071012, 0.45);
    this.bodyShape = scene.add.ellipse(0, -5, 20, 25, 0xe7c27a);
    const head = scene.add.circle(0, -19, 8, 0xf0d4ad);
    const cloak = scene.add.triangle(0, -2, -11, 4, 11, 4, 0, -18, 0x477b72);
    this.add([shadow, cloak, this.bodyShape, head]);
    scene.add.existing(this);
  }

  moveToPoint(x: number, y: number) {
    this.scene.tweens.killTweensOf(this);
    const distance = Phaser.Math.Distance.Between(this.x, this.y, x, y);
    this.scene.tweens.add({
      targets: this,
      x,
      y,
      duration: Math.max(1, distance / this.speed * 1000),
      ease: "Linear"
    });
  }
}