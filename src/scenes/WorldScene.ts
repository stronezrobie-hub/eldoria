import Phaser from "phaser";
import { Player } from "../entities/Player";
import { toScreen, toGrid, TILE_W, TILE_H } from "../core/Iso";

export class WorldScene extends Phaser.Scene {
  private player!: Player;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private destination: Phaser.GameObjects.Graphics | null = null;
  private moveTarget: Phaser.Math.Vector2 | null = null;
  private hud!: Phaser.GameObjects.Text;
  private readonly mapSize = 22;
  private readonly origin = { x: 0, y: 0 };

  constructor() {
    super("World");
  }

  create() {
    this.cameras.main.setBackgroundColor("#172526");
    this.drawWorld();
    const start = toScreen(10, 10, this.origin.x, this.origin.y);
    this.player = new Player(this, start.x, start.y);
    this.cameras.main.startFollow(this.player, true, 0.08, 0.08);
    this.cameras.main.setZoom(1.15);

    this.cursors = this.input.keyboard!.createCursorKeys();
    this.keys = this.input.keyboard!.addKeys("W,A,S,D") as Record<string, Phaser.Input.Keyboard.Key>;

    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
      const grid = toGrid(world.x, world.y, this.origin.x, this.origin.y);
      grid.x = Phaser.Math.Clamp(grid.x, 0, this.mapSize - 1);
      grid.y = Phaser.Math.Clamp(grid.y, 0, this.mapSize - 1);
      const point = toScreen(grid.x, grid.y, this.origin.x, this.origin.y);
      this.moveTarget = new Phaser.Math.Vector2(point.x, point.y);
      this.player.moveToPoint(point.x, point.y);
      this.drawDestination(point.x, point.y);
    });

    this.hud = this.add.text(18, 18, "ELDORIA  |  ZIELONE DOLINY\nPoziom 1   •   HP 100/100   •   EXP 0/100\nWASD / strzałki — ruch   |   Kliknij teren — idź", {
      fontFamily: "monospace",
      fontSize: "13px",
      color: "#f0e5c7",
      backgroundColor: "#101a1cdd",
      padding: { x: 12, y: 10 },
      lineSpacing: 7
    }).setScrollFactor(0).setDepth(10000);
    this.scale.on("resize", () => this.hud.setPosition(18, 18));
  }

  private drawWorld() {
    const graphics = this.add.graphics();
    for (let y = 0; y < this.mapSize; y++) {
      for (let x = 0; x < this.mapSize; x++) {
        const p = toScreen(x, y, this.origin.x, this.origin.y);
        const variation = (x * 17 + y * 31) % 5;
        const color = variation === 0 ? 0x527b55 : variation === 1 ? 0x5d8659 : 0x648d5f;
        graphics.fillStyle(color, 1);
        graphics.fillPoints([
          new Phaser.Math.Vector2(p.x, p.y - TILE_H / 2),
          new Phaser.Math.Vector2(p.x + TILE_W / 2, p.y),
          new Phaser.Math.Vector2(p.x, p.y + TILE_H / 2),
          new Phaser.Math.Vector2(p.x - TILE_W / 2, p.y)
        ], true);
        graphics.lineStyle(1, 0x304f3b, 0.55);
        graphics.strokePoints([
          new Phaser.Math.Vector2(p.x, p.y - TILE_H / 2),
          new Phaser.Math.Vector2(p.x + TILE_W / 2, p.y),
          new Phaser.Math.Vector2(p.x, p.y + TILE_H / 2),
          new Phaser.Math.Vector2(p.x - TILE_W / 2, p.y)
        ], true);
        if ((x * 13 + y * 7) % 29 === 0) this.drawTree(p.x, p.y - 7);
        if ((x * 5 + y * 11) % 47 === 0) {
          graphics.fillStyle(0xd2c58a, 0.8);
          graphics.fillCircle(p.x + 7, p.y - 3, 2);
        }
      }
    }
    graphics.setDepth(-100);
  }

  private drawTree(x: number, y: number) {
    const tree = this.add.graphics();
    tree.fillStyle(0x493c2d, 1);
    tree.fillRect(x - 3, y - 2, 6, 15);
    tree.fillStyle(0x244b3b, 1);
    tree.fillTriangle(x, y - 38, x - 15, y - 5, x + 15, y - 5);
    tree.fillStyle(0x32634a, 1);
    tree.fillTriangle(x, y - 29, x - 12, y + 1, x + 12, y + 1);
    tree.setDepth(y + 5);
  }

  private drawDestination(x: number, y: number) {
    this.destination?.destroy();
    this.destination = this.add.graphics().setDepth(5000);
    this.destination.lineStyle(2, 0xf1d28a, 0.9);
    this.destination.strokeEllipse(x, y + 3, 25, 10);
  }

  update(_time: number, delta: number) {
    const direction = new Phaser.Math.Vector2(
      Number(this.keys.D.isDown || this.cursors.right.isDown) - Number(this.keys.A.isDown || this.cursors.left.isDown),
      Number(this.keys.S.isDown || this.cursors.down.isDown) - Number(this.keys.W.isDown || this.cursors.up.isDown)
    );
    if (direction.lengthSq() > 0) {
      direction.normalize();
      const nextX = this.player.x + direction.x * 150 * delta / 1000;
      const nextY = this.player.y + direction.y * 150 * delta / 1000;
      this.player.setPosition(nextX, nextY);
      this.player.setDepth(nextY);
      this.destination?.destroy();
      this.destination = null;
    }
    this.player.setDepth(this.player.y + 10);
  }
}