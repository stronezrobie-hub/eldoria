import Phaser from "phaser";

export class Player extends Phaser.GameObjects.Container {
  private readonly speed = 180;
  private readonly bodyShape: Phaser.GameObjects.Image;

  constructor(scene: Phaser.Scene, x: number, y: number) {
    super(scene, x, y);

    // Hand-built pixel-art adventurer texture: no external assets required.
    if (!scene.textures.exists("eldoria-hero")) {
      const art = scene.make.graphics({ x: 0, y: 0, add: false });
      const px = (x: number, y: number, w: number, h: number, color: number) => {
        art.fillStyle(color, 1);
        art.fillRect(x, y, w, h);
      };

      // Hair and face
      px(11, 2, 10, 4, 0x392b24);
      px(9, 5, 14, 8, 0x392b24);
      px(10, 8, 12, 9, 0xe9bd91);
      px(9, 10, 2, 5, 0x392b24);
      px(21, 10, 2, 5, 0x392b24);
      px(13, 11, 2, 2, 0x30231f);
      px(19, 11, 2, 2, 0x30231f);
      px(15, 15, 4, 1, 0xb86f62);

      // Hood, tunic and leather belt
      px(7, 17, 18, 5, 0x294b43);
      px(5, 21, 22, 12, 0x477d68);
      px(8, 22, 16, 10, 0x5b987b);
      px(7, 29, 18, 4, 0x6d4930);
      px(14, 29, 4, 3, 0xe0b75f);
      px(9, 32, 6, 5, 0x47352c);
      px(17, 32, 6, 5, 0x47352c);
      px(8, 36, 8, 3, 0x241f1d);
      px(16, 36, 8, 3, 0x241f1d);

      // Shoulder cape and highlights
      px(4, 21, 4, 11, 0x294b43);
      px(24, 21, 4, 11, 0x294b43);
      px(6, 23, 2, 6, 0x77a789);
      px(24, 23, 2, 6, 0x77a789);
      px(12, 19, 8, 2, 0xb9a06a);

      art.generateTexture("eldoria-hero", 32, 40);
      art.destroy();
    }

    const shadow = scene.add.ellipse(0, 1, 29, 11, 0x101b17, 0.42);
    this.bodyShape = scene.add.image(0, -20, "eldoria-hero").setOrigin(0.5, 0.5);
    this.add([shadow, this.bodyShape]);
    scene.add.existing(this);
    this.setSize(28, 38);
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
