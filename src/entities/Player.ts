import Phaser from "phaser";

export class Player extends Phaser.GameObjects.Container {
  private target: Phaser.Math.Vector2 | null = null;
  private readonly speed = 180;
  private readonly bodyShape: Phaser.GameObjects.Ellipse;

  constructor(scene: Phaser.Scene, x: number, y: number) {
    super(scene, x, y);
    const shadow = scene.add.ellipse(0, 9, 25, 11, 0x071012, 0.45);
    this.bodyShape = scene.add.ellipse(0, -5, 20, 25, 0xe7c27a);
    const head = scene.add.circle(0, -19, 8, 0xf0d4ad);
    const cloak = scene.add.triangle(0, -2, -11, 4, 11, 4, 0, -18, 0x477b72);
    this.add([shadow, cloak, this.bodyShape, head]);
    this.setDepth(y);
    scene.add.existing(this);
  }

  moveTo(x: number, y: number) {
    this.target = new Phaser.Math.Vector2(x, y);
  }

  updateMovement(delta: number) {
    if (!this.target) return;
    const distance = Phaser.Math.Distance.Between(this.x, this.y, this.target.x, this.target.y);
    if (distance < 3) {
      this.setPosition(this.target.x, this.target.y);
      this.target = null;
      return;
    }
    const step = Math.min(distance, this.speed * delta / 1000);
    this.scene.physics?.moveToObject?.(this, this.target, this.speed);
    this.scene.tweens.killTweensOf(this);
    this.scene.tweens.add({
      targets: this,
      x: this.target.x,
      y: this.target.y,
      duration: Math.max(1, distance / this.speed * 1000),
      ease: "Linear"
    });
    this.target = null;
  }
}