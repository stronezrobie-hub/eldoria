import Phaser from "phaser";
import { Player } from "../entities/Player";
import { toScreen, toGrid, TILE_W, TILE_H } from "../core/Iso";
import { supabase } from "../lib/supabase";

type CharacterData = { id: string; name: string; class: string; level: number; experience: number; health: number; max_health: number; mana: number; max_mana: number };
type SaveData = { position_x: number; position_y: number; current_region: string; world_state: Record<string, unknown> };

export class WorldScene extends Phaser.Scene {
  private player!: Player;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private destination: Phaser.GameObjects.Graphics | null = null;
  private hud!: Phaser.GameObjects.Text;
  private readonly mapSize = 22;
  private readonly origin = { x: 0, y: 0 };
  private character!: CharacterData;
  private initialSave: SaveData | null = null;
  private saveElapsed = 0;
  private isSaving = false;

  init(data: { character: CharacterData; save: SaveData | null }) {
    this.character = data.character;
    this.initialSave = data.save;
  }

  constructor() {
    super("World");
  }

  create() {
    this.cameras.main.setBackgroundColor("#172526");
    this.drawWorld();

    const fallbackStart = toScreen(10, 10, this.origin.x, this.origin.y);
    const start = this.initialSave
      ? { x: this.initialSave.position_x, y: this.initialSave.position_y }
      : fallbackStart;
    this.player = new Player(this, start.x, start.y);
    this.player.setDepth(start.y + 30);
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
      this.player.moveToPoint(point.x, point.y);
      this.drawDestination(point.x, point.y);
    });

    this.hud = this.add.text(18, 18,
      `ELDORIA  /  KRONIKI UPADŁEGO KRÓLESTWA\nZIELONE DOLINY  •  REGION STARTOWY\n\n${this.character.name} · ${this.character.class.toUpperCase()}\nPOZIOM ${this.character.level}     ♥ ${this.character.health}/${this.character.max_health}     EXP ${this.character.experience}\nWASD / STRZAŁKI — RUCH   •   KLIKNIJ TEREN — IDŹ`,
      {
        fontFamily: "monospace",
        fontSize: "12px",
        color: "#f4e8c9",
        backgroundColor: "#111d1bdd",
        padding: { x: 14, y: 12 },
        lineSpacing: 6,
        stroke: "#101713",
        strokeThickness: 2,
        shadow: { offsetX: 2, offsetY: 3, color: "#000000", blur: 4, fill: true }
      }
    ).setScrollFactor(0).setDepth(10000);

    this.add.text(18, 126, "✦  ODKRYWAJ • WALCZ • ZDOBYWAJ", {
      fontFamily: "monospace",
      fontSize: "10px",
      color: "#d7c28c",
      backgroundColor: "#111d1bcc",
      padding: { x: 9, y: 6 }
    }).setScrollFactor(0).setDepth(10000);

    this.scale.on("resize", () => {
      this.hud.setPosition(18, 18);
    });
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => { void this.saveProgress(); });
  }

  private drawWorld() {
    const ground = this.add.graphics();
    for (let y = 0; y < this.mapSize; y++) {
      for (let x = 0; x < this.mapSize; x++) {
        const p = toScreen(x, y, this.origin.x, this.origin.y);
        const seed = this.hash(x, y);
        const water = this.isWaterTile(x, y);
        const path = !water && this.isPathTile(x, y);

        const grass = [0x527b50, 0x5d8656, 0x648d5e, 0x598253][seed % 4];
        const color = water
          ? (seed % 2 === 0 ? 0x315f65 : 0x386c70)
          : path
            ? (seed % 2 === 0 ? 0x927c55 : 0xa18a60)
            : grass;

        ground.fillStyle(color, 1);
        ground.fillPoints([
          new Phaser.Math.Vector2(p.x, p.y - TILE_H / 2),
          new Phaser.Math.Vector2(p.x + TILE_W / 2, p.y),
          new Phaser.Math.Vector2(p.x, p.y + TILE_H / 2),
          new Phaser.Math.Vector2(p.x - TILE_W / 2, p.y)
        ], true);

        ground.lineStyle(1, water ? 0x244d55 : path ? 0x766443 : 0x385d3e, 0.55);
        ground.strokePoints([
          new Phaser.Math.Vector2(p.x, p.y - TILE_H / 2),
          new Phaser.Math.Vector2(p.x + TILE_W / 2, p.y),
          new Phaser.Math.Vector2(p.x, p.y + TILE_H / 2),
          new Phaser.Math.Vector2(p.x - TILE_W / 2, p.y)
        ], true);

        if (!water && !path) {
          if (seed % 41 === 0 && !(x >= 8 && x <= 11 && y >= 8 && y <= 11)) {
            this.drawTree(p.x, p.y);
          } else if (seed % 17 === 0) {
            this.drawFlowers(p.x, p.y, seed);
          } else if (seed % 9 === 0) {
            this.drawGrass(p.x, p.y, seed);
          } else if (seed % 53 === 0) {
            this.drawRock(p.x, p.y, seed);
          }
        }
      }
    }
    ground.setDepth(-100);

    this.drawPondDetails();
    this.drawOldWaystone();
  }

  private hash(x: number, y: number) {
    return Math.abs((x * 73856093) ^ (y * 19349663));
  }

  private isWaterTile(x: number, y: number) {
    const dx = (x - 15.5) / 2.4;
    const dy = (y - 6) / 1.65;
    return dx * dx + dy * dy < 1;
  }

  private isPathTile(x: number, y: number) {
    if (x < 4 || x > 14) return false;
    const pathY = 11 + Math.round(Math.sin(x * 0.55) * 1.2);
    return Math.abs(y - pathY) <= 1;
  }

  private drawTree(x: number, y: number) {
    const tree = this.add.graphics();
    tree.fillStyle(0x17271d, 0.25);
    tree.fillEllipse(x + 4, y + 3, 43, 17);
    tree.fillStyle(0x60452e, 1);
    tree.fillRect(x - 4, y - 10, 8, 24);
    tree.fillStyle(0x3c3025, 1);
    tree.fillRect(x - 2, y - 7, 3, 19);

    tree.fillStyle(0x1d4935, 1);
    tree.fillCircle(x, y - 35, 18);
    tree.fillCircle(x - 12, y - 27, 14);
    tree.fillCircle(x + 12, y - 27, 14);
    tree.fillStyle(0x2d6847, 1);
    tree.fillCircle(x - 5, y - 39, 13);
    tree.fillCircle(x + 8, y - 32, 12);
    tree.fillStyle(0x4a8957, 1);
    tree.fillCircle(x - 7, y - 43, 6);
    tree.fillCircle(x + 5, y - 35, 5);
    tree.fillStyle(0x82a85d, 0.85);
    tree.fillCircle(x - 10, y - 45, 3);
    tree.setDepth(y + 20);
  }

  private drawFlowers(x: number, y: number, seed: number) {
    const g = this.add.graphics();
    const flower = seed % 2 === 0 ? 0xf0d18a : 0xdba0a0;
    g.fillStyle(0x31583a, 1);
    g.fillRect(x - 5, y - 8, 2, 8);
    g.fillRect(x + 4, y - 6, 2, 6);
    g.fillStyle(flower, 1);
    g.fillCircle(x - 4, y - 9, 3);
    g.fillCircle(x + 5, y - 7, 2);
    g.fillStyle(0xf7e7b5, 1);
    g.fillCircle(x - 4, y - 9, 1);
    g.setDepth(y + 2);
  }

  private drawGrass(x: number, y: number, seed: number) {
    const g = this.add.graphics();
    g.lineStyle(2, seed % 2 === 0 ? 0x315e3d : 0x3d7045, 1);
    g.beginPath();
    g.moveTo(x - 5, y);
    g.lineTo(x - 7, y - 8);
    g.moveTo(x, y);
    g.lineTo(x + 1, y - 10);
    g.moveTo(x + 4, y);
    g.lineTo(x + 8, y - 7);
    g.strokePath();
    g.setDepth(y + 1);
  }

  private drawRock(x: number, y: number, seed: number) {
    const g = this.add.graphics();
    g.fillStyle(0x28362e, 0.25);
    g.fillEllipse(x + 2, y + 2, 23, 9);
    g.fillStyle(seed % 2 === 0 ? 0x777d70 : 0x666f68, 1);
    g.fillPoints([
      new Phaser.Math.Vector2(x - 10, y),
      new Phaser.Math.Vector2(x - 6, y - 9),
      new Phaser.Math.Vector2(x + 3, y - 12),
      new Phaser.Math.Vector2(x + 11, y - 4),
      new Phaser.Math.Vector2(x + 8, y + 2)
    ], true);
    g.fillStyle(0xa6a58d, 0.7);
    g.fillTriangle(x - 5, y - 7, x + 2, y - 10, x + 3, y - 4);
    g.setDepth(y + 4);
  }

  private drawPondDetails() {
    const p = toScreen(15.5, 6, this.origin.x, this.origin.y);
    const water = this.add.graphics();
    water.fillStyle(0x1e454d, 0.3);
    water.fillEllipse(p.x, p.y + 9, 128, 45);
    water.lineStyle(2, 0x8db8a2, 0.55);
    water.strokeEllipse(p.x - 3, p.y - 2, 48, 9);
    water.strokeEllipse(p.x + 18, p.y + 13, 30, 6);
    water.lineStyle(1, 0xc3d6b1, 0.45);
    water.lineBetween(p.x - 14, p.y - 1, p.x + 4, p.y - 1);
    water.lineBetween(p.x + 18, p.y + 12, p.x + 30, p.y + 12);
    water.setDepth(p.y + 1);
  }

  private drawOldWaystone() {
    const p = toScreen(5, 7, this.origin.x, this.origin.y);
    const stone = this.add.graphics();
    stone.fillStyle(0x1c2924, 0.3);
    stone.fillEllipse(p.x + 3, p.y + 4, 35, 13);
    stone.fillStyle(0x626e64, 1);
    stone.fillPoints([
      new Phaser.Math.Vector2(p.x - 12, p.y),
      new Phaser.Math.Vector2(p.x - 9, p.y - 31),
      new Phaser.Math.Vector2(p.x + 8, p.y - 36),
      new Phaser.Math.Vector2(p.x + 13, p.y - 2)
    ], true);
    stone.fillStyle(0x8d9982, 1);
    stone.fillRect(p.x - 6, p.y - 29, 3, 20);
    stone.fillStyle(0xc9b879, 0.9);
    stone.fillCircle(p.x + 2, p.y - 17, 3);
    stone.setDepth(p.y + 12);
  }

  private drawDestination(x: number, y: number) {
    this.destination?.destroy();
    this.destination = this.add.graphics().setDepth(5000);
    this.destination.lineStyle(2, 0xf5d58b, 0.95);
    this.destination.strokeEllipse(x, y + 3, 27, 11);
    this.destination.fillStyle(0xf5d58b, 0.18);
    this.destination.fillEllipse(x, y + 3, 27, 11);
  }

  update(_time: number, delta: number) {
    this.saveElapsed += delta;
    if (this.saveElapsed >= 8000) {
      this.saveElapsed = 0;
      void this.saveProgress();
    }

    const direction = new Phaser.Math.Vector2(
      Number(this.keys.D.isDown || this.cursors.right.isDown) - Number(this.keys.A.isDown || this.cursors.left.isDown),
      Number(this.keys.S.isDown || this.cursors.down.isDown) - Number(this.keys.W.isDown || this.cursors.up.isDown)
    );

    if (direction.lengthSq() > 0) {
      direction.normalize();
      this.tweens.killTweensOf(this.player);
      const nextX = this.player.x + direction.x * 150 * delta / 1000;
      const nextY = this.player.y + direction.y * 150 * delta / 1000;
      this.player.setPosition(nextX, nextY);
      this.destination?.destroy();
      this.destination = null;
    }
    this.player.setDepth(this.player.y + 30);
  }

  private async saveProgress() {
    if (!supabase || !this.character || this.isSaving || !this.player) return;
    this.isSaving = true;
    try {
      const { error } = await supabase.from("game_saves").upsert({
        character_id: this.character.id,
        position_x: this.player.x,
        position_y: this.player.y,
        current_region: "green_valleys",
        world_state: { cameraZoom: this.cameras.main.zoom }
      }, { onConflict: "character_id" });
      if (error) console.warn("Eldoria: nie udało się zapisać postępu", error.message);
    } finally {
      this.isSaving = false;
    }
  }
}
