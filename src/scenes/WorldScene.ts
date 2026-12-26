import Phaser from "phaser";
import { Player } from "../entities/Player";
import { toScreen, toGrid, TILE_W, TILE_H } from "../core/Iso";
import { supabase } from "../lib/supabase";

type CharacterData = { id: string; name: string; class: string; level: number; experience: number; health: number; max_health: number; mana: number; max_mana: number };
type SaveData = { position_x: number; position_y: number; current_region: string; world_state: Record<string, unknown> };
type GameSettings = { zoom: number; highDetails: boolean; showMinimap: boolean; smoothCamera: boolean };
type ResourceKind = "wood" | "stone" | "herb" | "ore" | "potion";
type ResourceNode = { id: string; kind: Exclude<ResourceKind, "potion">; x: number; y: number; amount: number; visual: Phaser.GameObjects.Container };
type EnemyData = { id: string; visual: Phaser.GameObjects.Container; bar: Phaser.GameObjects.Graphics; hp: number; maxHp: number; cooldown: number; active: boolean };
const SETTINGS_KEY = "eldoria-game-settings";
const DEFAULT_SETTINGS: GameSettings = { zoom: 1.12, highDetails: true, showMinimap: true, smoothCamera: true };

export class WorldScene extends Phaser.Scene {
  private player!: Player;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private destination: Phaser.GameObjects.Graphics | null = null;
  private hud!: Phaser.GameObjects.Container;
  private hudText!: Phaser.GameObjects.Text;
  private healthBar!: Phaser.GameObjects.Graphics;
  private manaBar!: Phaser.GameObjects.Graphics;
  private minimap!: Phaser.GameObjects.Container;
  private minimapMarker: Phaser.GameObjects.Arc | null = null;
  private readonly mapSize = 36;
  private readonly origin = { x: 0, y: 0 };
  private character!: CharacterData;
  private initialSave: SaveData | null = null;
  private saveElapsed = 0;
  private isSaving = false;
  private settings: GameSettings = this.loadSettings();
  private settingsPanel: Phaser.GameObjects.Container | null = null;
  private waterEffects: Phaser.GameObjects.Graphics[] = [];
  private ambientMotes: Phaser.GameObjects.Arc[] = [];
  private campfireGlow: Phaser.GameObjects.Arc | null = null;
  private worldClock = 0;
  private dayTint!: Phaser.GameObjects.Rectangle;
  private isNight = false;
  private inventory: Record<ResourceKind, number> = { wood: 0, stone: 0, herb: 0, ore: 0, potion: 0 };
  private depletedNodes: string[] = [];
  private defeatedEnemies: string[] = [];
  private resourceNodes: ResourceNode[] = [];
  private enemies: EnemyData[] = [];
  private inventoryPanel: Phaser.GameObjects.Container | null = null;
  private inventoryDetails: Phaser.GameObjects.Text | null = null;
  private hotbar!: Phaser.GameObjects.Container;
  private hotbarSlots: Phaser.GameObjects.Text[] = [];
  private actionHint!: Phaser.GameObjects.Text;
  private toastText!: Phaser.GameObjects.Text;
  private selectedSlot = 0;
  private attackCooldown = 0;

  constructor() { super("World"); }

  init(data: { character: CharacterData; save: SaveData | null }) {
    this.character = data.character;
    this.initialSave = data.save;
    const saved = data.save?.world_state?.settings;
    if (saved && typeof saved === "object") this.settings = { ...(saved as Partial<GameSettings>), ...this.loadSettings() };
    this.isNight = Boolean(data.save?.world_state?.isNight);
    const world = data.save?.world_state || {};
    const savedInventory = world.inventory;
    if (savedInventory && typeof savedInventory === "object") this.inventory = { ...this.inventory, ...(savedInventory as Partial<Record<ResourceKind, number>>) };
    this.depletedNodes = Array.isArray(world.depletedNodes) ? world.depletedNodes.filter((v): v is string => typeof v === "string") : [];
    this.defeatedEnemies = Array.isArray(world.defeatedEnemies) ? world.defeatedEnemies.filter((v): v is string => typeof v === "string") : [];
    if (typeof world.health === "number") this.character.health = Phaser.Math.Clamp(world.health, 1, this.character.max_health);
    if (typeof world.experience === "number") this.character.experience = Math.max(0, world.experience);
    if (typeof world.mana === "number") this.character.mana = Phaser.Math.Clamp(world.mana, 0, this.character.max_mana);
  }

  private loadSettings(): GameSettings {
    try {
      const raw = window.localStorage.getItem(SETTINGS_KEY);
      return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) as Partial<GameSettings> } : { ...DEFAULT_SETTINGS };
    } catch { return { ...DEFAULT_SETTINGS }; }
  }

  private persistSettings() {
    try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings)); } catch { /* storage unavailable */ }
  }

  create() {
    this.cameras.main.setBackgroundColor("#172526");
    this.drawWorld();
    const start = this.initialSave
      ? { x: this.initialSave.position_x, y: this.initialSave.position_y }
      : toScreen(18, 18, this.origin.x, this.origin.y);
    this.player = new Player(this, start.x, start.y);
    this.player.setDepth(start.y + 30);
    this.createResourceNodes();
    this.createEnemies();
    this.cameras.main.startFollow(this.player, this.settings.smoothCamera, 0.08, 0.08);
    this.cameras.main.setZoom(this.settings.zoom);
    this.cursors = this.input.keyboard!.createCursorKeys();
    this.keys = this.input.keyboard!.addKeys("W,A,S,D,ESC,M,I,E,F,ONE,TWO,THREE,FOUR,FIVE,SPACE") as Record<string, Phaser.Input.Keyboard.Key>;

    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      if (this.settingsPanel || this.inventoryPanel || pointer.button !== 0) return;
      const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
      const grid = toGrid(world.x, world.y, this.origin.x, this.origin.y);
      grid.x = Phaser.Math.Clamp(grid.x, 0, this.mapSize - 1);
      grid.y = Phaser.Math.Clamp(grid.y, 0, this.mapSize - 1);
      const point = toScreen(grid.x, grid.y, this.origin.x, this.origin.y);
      this.player.moveToPoint(point.x, point.y);
      this.drawDestination(point.x, point.y);
    });

    this.createHUD();
    this.createMinimap();
    this.createActionOverlay();
    this.dayTint = this.add.rectangle(this.scale.width / 2, this.scale.height / 2, this.scale.width + 10, this.scale.height + 10, 0x0b1930, this.isNight ? 0.22 : 0)
      .setScrollFactor(0).setDepth(7000);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => { void this.saveProgress(); });
    this.scale.on("resize", () => this.layoutHUD());
  }

  private drawWorld() {
    const ground = this.add.graphics().setDepth(-100);
    for (let y = 0; y < this.mapSize; y++) for (let x = 0; x < this.mapSize; x++) {
      const p = toScreen(x, y, this.origin.x, this.origin.y);
      const seed = this.hash(x, y);
      const water = this.isWaterTile(x, y) || this.isRiverTile(x, y);
      const path = !water && this.isPathTile(x, y);
      const shore = !water && this.isShoreTile(x, y);
      const meadow = [0x527b50, 0x5d8656, 0x648d5e, 0x598253, 0x4e764d];
      const deepGrove = [0x405f43, 0x496b48, 0x4b7049, 0x3e6042];
      const sunlitGrass = [0x718653, 0x788d58, 0x66804f, 0x82915b];
      const biome = x > 29 && y < 15 ? deepGrove : x < 13 && y > 20 ? sunlitGrass : meadow;
      const color = water ? (seed % 2 ? 0x386d74 : 0x315f68) : path ? (seed % 2 ? 0xa18a60 : 0x927c55) : shore ? 0x78885a : biome[seed % biome.length];
      const points = [
        new Phaser.Math.Vector2(p.x, p.y - TILE_H / 2),
        new Phaser.Math.Vector2(p.x + TILE_W / 2, p.y),
        new Phaser.Math.Vector2(p.x, p.y + TILE_H / 2),
        new Phaser.Math.Vector2(p.x - TILE_W / 2, p.y)
      ];
      ground.fillStyle(color, 1);
      ground.fillPoints(points, true);
      ground.lineStyle(1, water ? 0x244d55 : path ? 0x766443 : 0x385d3e, 0.52);
      ground.strokePoints(points, true);

      if (water && this.settings.highDetails && seed % 8 === 0) {
        const ripple = this.add.graphics().setDepth(p.y + 1);
        ripple.lineStyle(1, 0xa5d2c0, 0.48);
        ripple.lineBetween(p.x - 9, p.y - 2, p.x + 8, p.y - 2);
        ripple.setAlpha(0.35);
        this.waterEffects.push(ripple);
      }
      if (water || path) continue;
      if (!this.settings.highDetails && seed % 3 !== 0) continue;
      if (this.isTreePosition(x, y, seed)) this.drawTree(p.x, p.y, seed);
      else if (seed % 47 === 0) this.drawRock(p.x, p.y, seed);
      else if (seed % 31 === 0) this.drawFlowers(p.x, p.y, seed);
      else if (seed % 13 === 0) this.drawGrass(p.x, p.y, seed);
      else if (this.settings.highDetails && seed % 71 === 0) this.drawMushroom(p.x, p.y, seed);
      else if (this.settings.highDetails && seed % 83 === 0) this.drawLog(p.x, p.y, seed);
    }
    this.drawRiverBridge();
    this.drawPondDetails();
    this.drawWaystone();
    this.drawRuins();
    this.drawCamp();
    this.createWorldAtmosphere();
  }

  private hash(x: number, y: number) {
    let n = (x * 374761393 + y * 668265263) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return (n ^ (n >>> 16)) >>> 0;
  }

  private isWaterTile(x: number, y: number) {
    const dx = (x - 9.5) / 3.2;
    const dy = (y - 8) / 2.2;
    return dx * dx + dy * dy < 1;
  }

  private isRiverTile(x: number, y: number) {
    const riverX = 28 + Math.sin(y * 0.27) * 2.2 + Math.sin(y * 0.61) * 0.65;
    return Math.abs(x - riverX) < 1.05;
  }

  private isShoreTile(x: number, y: number) {
    return [[1,0],[-1,0],[0,1],[0,-1]].some(([dx,dy]) =>
      this.isWaterTile(x + dx, y + dy) || this.isRiverTile(x + dx, y + dy));
  }

  private isPathTile(x: number, y: number) {
    return Math.abs(y - (19 + Math.round(Math.sin(x * 0.23) * 2))) <= 1 ||
      (x > 4 && x < 15 && Math.abs(y - (15 - Math.round(Math.sin(x * 0.4) * 2))) === 0);
  }

  private isTreePosition(x: number, y: number, seed: number) {
    if (x > 14 && x < 22 && y > 13 && y < 24) return seed % 19 === 0;
    if (x > 4 && x < 15 && y > 4 && y < 13) return seed % 12 === 0;
    if (x > 29 && y > 4 && y < 31) return seed % 9 === 0;
    return seed % 23 === 0;
  }

  private drawTree(x: number, y: number, seed: number) {
    const g = this.add.graphics();
    const s = seed % 3 === 0 ? 1.16 : seed % 3 === 1 ? 0.92 : 1;
    g.fillStyle(0x17271d, 0.32); g.fillEllipse(x + 7, y + 4, 48 * s, 18 * s);
    g.fillStyle(0x503b2b, 1); g.fillRect(x - 5*s, y - 18*s, 10*s, 30*s);
    g.fillStyle(0x775136, 1); g.fillRect(x - 2*s, y - 16*s, 3*s, 24*s);
    g.fillStyle(0x193e2d, 1);
    g.fillRect(x - 22*s, y - 49*s, 44*s, 24*s);
    g.fillRect(x - 16*s, y - 62*s, 32*s, 19*s);
    g.fillRect(x - 9*s, y - 72*s, 18*s, 17*s);
    g.fillStyle(seed % 2 ? 0x28583b : 0x315f3d, 1);
    g.fillRect(x - 18*s, y - 52*s, 36*s, 20*s);
    g.fillRect(x - 12*s, y - 65*s, 24*s, 18*s);
    g.fillRect(x - 6*s, y - 73*s, 12*s, 12*s);
    g.fillStyle(0x58864c, 1); g.fillRect(x - 11*s, y - 62*s, 8*s, 6*s); g.fillRect(x + 5*s, y - 49*s, 8*s, 5*s);
    g.fillStyle(0x91aa5b, 0.85); g.fillRect(x - 8*s, y - 68*s, 4*s, 3*s);
    g.fillStyle(0x9ab56a, 0.42); g.fillRect(x + 9*s, y - 60*s, 5*s, 3*s); g.fillRect(x - 16*s, y - 47*s, 4*s, 3*s);
    g.setDepth(y + 22);
  }

  private drawFlowers(x: number, y: number, seed: number) {
    const g = this.add.graphics();
    const colors = [0xf0d18a, 0xdba0a0, 0xc7b5e5, 0xe7e5cb];
    g.lineStyle(2, 0x31583a, 1); g.lineBetween(x - 4, y, x - 4, y - 8); g.lineBetween(x + 5, y, x + 5, y - 6);
    g.fillStyle(colors[seed % colors.length], 1); g.fillRect(x - 7, y - 11, 6, 5); g.fillRect(x + 3, y - 9, 5, 5);
    g.fillStyle(0xf8e8b8, 1); g.fillRect(x - 5, y - 9, 2, 2); g.setDepth(y + 2);
  }

  private drawGrass(x: number, y: number, seed: number) {
    const g = this.add.graphics(); g.lineStyle(2, seed % 2 ? 0x3d7045 : 0x315e3d, 1);
    g.beginPath(); g.moveTo(x - 5, y); g.lineTo(x - 7, y - 8); g.moveTo(x, y); g.lineTo(x + 1, y - 10);
    g.moveTo(x + 4, y); g.lineTo(x + 8, y - 7); g.strokePath(); g.setDepth(y + 1);
  }

  private drawRock(x: number, y: number, seed: number) {
    const g = this.add.graphics(); g.fillStyle(0x28362e, 0.3); g.fillEllipse(x + 3, y + 3, 26, 10);
    g.fillStyle(seed % 2 ? 0x777d70 : 0x626c66, 1);
    g.fillPoints([new Phaser.Math.Vector2(x-12,y),new Phaser.Math.Vector2(x-8,y-10),new Phaser.Math.Vector2(x+1,y-15),new Phaser.Math.Vector2(x+12,y-5),new Phaser.Math.Vector2(x+9,y+2)], true);
    g.fillStyle(0xa6a58d, 0.75); g.fillRect(x - 5, y - 10, 5, 4); g.setDepth(y + 4);
  }

  private drawMushroom(x: number, y: number, seed: number) {
    const g = this.add.graphics(); g.fillStyle(0xe4d6b7, 1); g.fillRect(x - 2, y - 8, 4, 8);
    g.fillStyle(seed % 2 ? 0xb44f43 : 0xd1a65d, 1); g.fillRect(x - 7, y - 11, 14, 5);
    g.fillStyle(0xf1dfb8, 1); g.fillRect(x - 3, y - 10, 2, 2); g.setDepth(y + 3);
  }

  private drawLog(x: number, y: number, seed: number) {
    const g = this.add.graphics(); g.fillStyle(0x493326, 1); g.fillRect(x - 13, y - 5, 27, 8);
    g.fillStyle(0x9a7046, 1); g.fillRect(x - 10, y - 4, 20, 3);
    g.fillStyle(0xc5a06a, 1); g.fillCircle(seed % 2 ? x - 12 : x + 12, y - 1, 4); g.setDepth(y + 5);
  }

  private drawPondDetails() {
    const p = toScreen(9.5, 8, this.origin.x, this.origin.y);
    const g = this.add.graphics(); g.fillStyle(0x1e454d, 0.32); g.fillEllipse(p.x, p.y + 10, 185, 68);
    g.lineStyle(2, 0x8db8a2, 0.6); g.strokeEllipse(p.x - 8, p.y - 4, 75, 12); g.strokeEllipse(p.x + 28, p.y + 14, 48, 8);
    g.lineStyle(1, 0xc3d6b1, 0.5); g.lineBetween(p.x - 20, p.y - 2, p.x + 8, p.y - 2); g.lineBetween(p.x + 20, p.y + 12, p.x + 42, p.y + 12);
    g.setDepth(p.y + 1);
  }

  private drawRiverBridge() {
    const riverX = 28 + Math.sin(19 * 0.27) * 2.2 + Math.sin(19 * 0.61) * 0.65;
    const p = toScreen(riverX, 19, this.origin.x, this.origin.y); const g = this.add.graphics();
    g.fillStyle(0x493725, 1); g.fillRect(p.x - 13, p.y - 27, 26, 54);
    g.fillStyle(0x9b754a, 1); for (let i = -2; i <= 2; i++) g.fillRect(p.x - 12, p.y + i*8 - 2, 24, 4);
    g.lineStyle(2, 0x4c3828, 1); g.lineBetween(p.x - 15, p.y - 25, p.x - 15, p.y + 25); g.lineBetween(p.x + 15, p.y - 25, p.x + 15, p.y + 25);
    g.setDepth(p.y + 20);
  }

  private drawWaystone() {
    const p = toScreen(5, 12, this.origin.x, this.origin.y); const g = this.add.graphics();
    g.fillStyle(0x1c2924, 0.3); g.fillEllipse(p.x + 3, p.y + 4, 43, 15);
    g.fillStyle(0x626e64, 1); g.fillPoints([new Phaser.Math.Vector2(p.x-14,p.y),new Phaser.Math.Vector2(p.x-11,p.y-38),new Phaser.Math.Vector2(p.x+9,p.y-42),new Phaser.Math.Vector2(p.x+14,p.y-2)], true);
    g.fillStyle(0x8d9982, 1); g.fillRect(p.x - 6, p.y - 34, 3, 24);
    g.fillStyle(0xc9b879, 0.9); g.fillRect(p.x + 1, p.y - 24, 5, 5); g.setDepth(p.y + 12);
  }

  private drawRuins() {
    const p = toScreen(23, 8, this.origin.x, this.origin.y); const g = this.add.graphics();
    g.fillStyle(0x18251e, 0.3); g.fillEllipse(p.x + 4, p.y + 8, 125, 35);
    g.fillStyle(0x555f54, 1); g.fillRect(p.x-43,p.y-28,12,31); g.fillRect(p.x+30,p.y-20,12,25);
    g.fillRect(p.x-43,p.y-31,27,8); g.fillRect(p.x+22,p.y-24,27,8);
    g.fillStyle(0x737b68, 1); g.fillRect(p.x-39,p.y-28,4,24); g.fillRect(p.x+34,p.y-20,4,19);
    g.fillStyle(0x3c493d, 1); g.fillRect(p.x-30,p.y-7,60,9); g.setDepth(p.y + 18);
  }

  private drawCamp() {
    const p = toScreen(17, 25, this.origin.x, this.origin.y); const g = this.add.graphics();
    g.fillStyle(0x17231b, 0.35); g.fillEllipse(p.x, p.y + 3, 52, 18);
    g.fillStyle(0x64452e, 1); g.fillRect(p.x-13,p.y-3,27,5); g.fillRect(p.x-8,p.y-8,18,5);
    g.fillStyle(0xd07837, 1); g.fillTriangle(p.x,p.y-22,p.x-9,p.y-1,p.x+9,p.y-1);
    g.fillStyle(0xf0c56c, 1); g.fillTriangle(p.x,p.y-16,p.x-4,p.y-2,p.x+4,p.y-2); g.setDepth(p.y + 16);
  }

  private createWorldAtmosphere() {
    // Delikatne świetliki nadają dolinom życia, bez ciężkich efektów cząsteczkowych.
    for (let i = 0; i < 26; i++) {
      const seed = this.hash(i * 17 + 3, i * 29 + 11);
      const gx = 2 + (seed % (this.mapSize - 4));
      const gy = 3 + ((seed >>> 8) % (this.mapSize - 6));
      if (this.isWaterTile(gx, gy) || this.isRiverTile(gx, gy)) continue;
      const p = toScreen(gx, gy, this.origin.x, this.origin.y);
      const mote = this.add.circle(p.x + (seed % 19) - 9, p.y - 12 - (seed % 24), 1.5 + (seed % 3) * 0.35, 0xf3d98c, 0.12)
        .setDepth(4500 + p.y);
      this.ambientMotes.push(mote);
      this.tweens.add({ targets: mote, alpha: { from: 0.08, to: 0.78 }, scale: { from: 0.7, to: 1.45 }, y: mote.y - 7 - (seed % 8), duration: 1300 + (seed % 1700), yoyo: true, repeat: -1, delay: seed % 1200, ease: "Sine.easeInOut" });
    }
    const camp = toScreen(17, 25, this.origin.x, this.origin.y);
    this.campfireGlow = this.add.circle(camp.x, camp.y - 9, 34, 0xff9b43, 0.08).setDepth(camp.y + 14);
    this.tweens.add({ targets: this.campfireGlow, alpha: { from: 0.06, to: 0.2 }, scale: { from: 0.85, to: 1.18 }, duration: 620, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
  }

  private createResourceNodes() {
    const specs: Array<{ id: string; kind: Exclude<ResourceKind, "potion">; gx: number; gy: number; amount: number }> = [
      { id: "fallen_oak", kind: "wood", gx: 13, gy: 25, amount: 4 },
      { id: "granite_vein", kind: "stone", gx: 24, gy: 13, amount: 3 },
      { id: "moon_herbs", kind: "herb", gx: 7, gy: 20, amount: 4 },
      { id: "blue_ore", kind: "ore", gx: 20, gy: 28, amount: 3 },
      { id: "old_roots", kind: "wood", gx: 11, gy: 27, amount: 3 },
      { id: "wild_herbs", kind: "herb", gx: 4, gy: 23, amount: 3 }
    ];
    for (const spec of specs) {
      if (this.depletedNodes.includes(spec.id)) continue;
      const p = toScreen(spec.gx, spec.gy, this.origin.x, this.origin.y);
      const visual = this.add.container(p.x, p.y);
      const g = this.add.graphics();
      g.fillStyle(0x142019, 0.35); g.fillEllipse(2, 4, 34, 12);
      if (spec.kind === "wood") {
        g.fillStyle(0x563a28, 1); g.fillRoundedRect(-15, -7, 30, 9, 3);
        g.fillStyle(0xb18a5a, 1); g.fillCircle(-12, -2, 5); g.fillCircle(12, -2, 5);
        g.lineStyle(2, 0x6e4b31, 1); g.lineBetween(-6, -6, 8, -1);
      } else if (spec.kind === "stone") {
        g.fillStyle(0x68746d, 1); g.fillPoints([new Phaser.Math.Vector2(-15, 2), new Phaser.Math.Vector2(-12, -12), new Phaser.Math.Vector2(-2, -18), new Phaser.Math.Vector2(12, -12), new Phaser.Math.Vector2(16, 1)], true);
        g.fillStyle(0xb6b9a2, 0.8); g.fillRect(-6, -12, 6, 4);
      } else if (spec.kind === "herb") {
        g.lineStyle(3, 0x4f8a50, 1); g.lineBetween(0, 2, -4, -15); g.lineBetween(0, 2, 8, -17); g.lineBetween(0, 2, 1, -21);
        g.fillStyle(0x9bc66b, 1); g.fillEllipse(-7, -13, 11, 5); g.fillEllipse(10, -15, 12, 5); g.fillEllipse(1, -21, 7, 5);
      } else {
        g.fillStyle(0x263e50, 1); g.fillPoints([new Phaser.Math.Vector2(-12, 2), new Phaser.Math.Vector2(-8, -14), new Phaser.Math.Vector2(-2, -24), new Phaser.Math.Vector2(5, -12), new Phaser.Math.Vector2(13, 2)], true);
        g.fillStyle(0x6cb9d0, 1); g.fillPoints([new Phaser.Math.Vector2(-5, 0), new Phaser.Math.Vector2(-2, -15), new Phaser.Math.Vector2(2, -20), new Phaser.Math.Vector2(6, -5)], true);
        g.fillStyle(0xd0f4e7, 0.8); g.fillRect(-1, -17, 3, 5);
      }
      visual.add(g); visual.setDepth(p.y + 14);
      this.tweens.add({ targets: visual, y: p.y - 2, duration: 1500 + (spec.gx * 71) % 700, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
      this.resourceNodes.push({ id: spec.id, kind: spec.kind, x: p.x, y: p.y, amount: spec.amount, visual });
    }
  }

  private createEnemies() {
    const specs = [
      { id: "ruins_wraith", gx: 23, gy: 8, hp: 55, color: 0x6f9c82 },
      { id: "grove_beast", gx: 32, gy: 27, hp: 75, color: 0x8c6651 },
      { id: "marsh_slime", gx: 5, gy: 29, hp: 42, color: 0x79a6a0 }
    ];
    for (const spec of specs) {
      if (this.defeatedEnemies.includes(spec.id)) continue;
      const p = toScreen(spec.gx, spec.gy, this.origin.x, this.origin.y);
      const visual = this.add.container(p.x, p.y);
      const art = this.add.graphics();
      art.fillStyle(0x101a15, 0.4); art.fillEllipse(0, 4, 34, 11);
      art.fillStyle(spec.color, 1); art.fillRoundedRect(-11, -25, 22, 23, 5);
      art.fillStyle(Phaser.Display.Color.IntegerToColor(spec.color).darken(22).color, 1); art.fillRoundedRect(-9, -34, 18, 14, 4);
      art.fillStyle(0xf4d99a, 1); art.fillRect(-6, -29, 3, 3); art.fillRect(3, -29, 3, 3);
      art.fillStyle(0x302b25, 1); art.fillRect(-8, -4, 6, 8); art.fillRect(2, -4, 6, 8);
      const bar = this.add.graphics();
      bar.fillStyle(0x202820, 0.95); bar.fillRect(-14, -40, 28, 5);
      bar.fillStyle(0x9b443b, 1); bar.fillRect(-13, -39, 26, 3);
      visual.add([art, bar]); visual.setDepth(p.y + 22);
      this.tweens.add({ targets: visual, scaleX: { from: 0.96, to: 1.04 }, duration: 720 + spec.gx * 11, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
      this.enemies.push({ id: spec.id, visual, bar, hp: spec.hp, maxHp: spec.hp, cooldown: 500, active: true });
    }
  }

  private createActionOverlay() {
    this.actionHint = this.add.text(this.scale.width / 2, this.scale.height - 92, "", {
      fontFamily: "monospace", fontSize: "11px", color: "#f2dfad", backgroundColor: "#0b1512dd", padding: { x: 12, y: 8 }
    }).setOrigin(0.5).setScrollFactor(0).setDepth(12000);
    this.toastText = this.add.text(this.scale.width / 2, 148, "", {
      fontFamily: "Georgia, serif", fontSize: "15px", color: "#f2dfad", backgroundColor: "#111b16ee", padding: { x: 16, y: 10 }, align: "center"
    }).setOrigin(0.5).setScrollFactor(0).setDepth(13000).setAlpha(0);
  }

  private showToast(message: string) {
    this.toastText.setText(message).setAlpha(1);
    this.tweens.killTweensOf(this.toastText);
    this.tweens.add({ targets: this.toastText, alpha: 0, delay: 1500, duration: 500 });
  }

  private gatherNearestResource() {
    const node = this.resourceNodes
      .filter(item => item.visual.active)
      .sort((a, b) => Phaser.Math.Distance.Between(this.player.x, this.player.y, a.x, a.y) - Phaser.Math.Distance.Between(this.player.x, this.player.y, b.x, b.y))[0];
    if (!node || Phaser.Math.Distance.Between(this.player.x, this.player.y, node.x, node.y) > 76) {
      this.showToast("Podejdź bliżej zasobu, aby go zebrać.");
      return;
    }
    const amount = Math.min(node.amount, 2 + (this.hash(Math.floor(node.x), Math.floor(node.y)) % 2));
    this.inventory[node.kind] += amount;
    this.depletedNodes.push(node.id);
    node.visual.destroy();
    this.resourceNodes = this.resourceNodes.filter(item => item.id !== node.id);
    this.gainExperience(2);
    this.refreshHUD(); this.updateHotbar(); this.refreshInventoryPanel();
    const names: Record<Exclude<ResourceKind, "potion">, string> = { wood: "drewna", stone: "kamienia", herb: "ziół", ore: "rudy" };
    this.showToast("Zebrano: +" + amount + " " + names[node.kind] + "  ·  +2 EXP");
    void this.saveProgress();
  }

  private attackNearestEnemy() {
    if (this.attackCooldown > 0) return;
    const enemy = this.enemies.filter(item => item.active)
      .sort((a, b) => Phaser.Math.Distance.Between(this.player.x, this.player.y, a.visual.x, a.visual.y) - Phaser.Math.Distance.Between(this.player.x, this.player.y, b.visual.x, b.visual.y))[0];
    if (!enemy || Phaser.Math.Distance.Between(this.player.x, this.player.y, enemy.visual.x, enemy.visual.y) > 100) {
      this.showToast("Nie ma przeciwnika w zasięgu ataku.");
      return;
    }
    const magic = this.character.class === "mage";
    if (magic && this.character.mana < 6) { this.showToast("Za mało many."); return; }
    if (magic) this.character.mana -= 6;
    const damage = this.character.class === "warrior" ? 24 : magic ? 30 : this.character.class === "rogue" ? 21 : 19;
    enemy.hp = Math.max(0, enemy.hp - damage);
    enemy.bar.clear();
    enemy.bar.fillStyle(0x202820, 0.95); enemy.bar.fillRect(-14, -40, 28, 5);
    enemy.bar.fillStyle(0x9b443b, 1); enemy.bar.fillRect(-13, -39, 26 * (enemy.hp / enemy.maxHp), 3);
    this.attackCooldown = 420;
    this.tweens.add({ targets: enemy.visual, alpha: 0.35, yoyo: true, duration: 80, repeat: 1 });
    this.showToast("Cios za " + damage + " obrażeń.");
    if (enemy.hp <= 0) {
      enemy.active = false; enemy.visual.destroy();
      this.defeatedEnemies.push(enemy.id);
      this.inventory.ore += 1;
      this.gainExperience(15);
      this.showToast("Pokonano przeciwnika! +15 EXP · +1 ruda");
      this.updateHotbar(); void this.saveProgress();
    }
    this.refreshHUD(); this.refreshInventoryPanel();
  }

  private updateEnemies(delta: number) {
    for (const enemy of this.enemies) {
      if (!enemy.active || !enemy.visual.active) continue;
      const dx = this.player.x - enemy.visual.x;
      const dy = this.player.y - enemy.visual.y;
      const distance = Math.hypot(dx, dy);
      enemy.cooldown -= delta;
      if (distance < 190 && distance > 29) {
        const step = Math.min(34 * delta / 1000, distance - 28);
        enemy.visual.x += dx / distance * step;
        enemy.visual.y += dy / distance * step;
      } else if (distance <= 29 && enemy.cooldown <= 0) {
        enemy.cooldown = 1250;
        this.character.health = Math.max(0, this.character.health - 7);
        this.refreshHUD();
        this.showToast("Otrzymujesz 7 obrażeń!");
        if (this.character.health <= 0) this.respawnAtCamp();
      }
      enemy.visual.setDepth(enemy.visual.y + 22);
    }
  }

  private gainExperience(amount: number) {
    this.character.experience += amount;
    let levelled = false;
    while (this.character.experience >= this.character.level * 50) {
      this.character.experience -= this.character.level * 50;
      this.character.level += 1;
      this.character.max_health += 12;
      this.character.max_mana += 8;
      this.character.health = this.character.max_health;
      this.character.mana = this.character.max_mana;
      levelled = true;
    }
    if (levelled) this.showToast("AWANS! Osiągasz poziom " + this.character.level + ".");
  }

  private respawnAtCamp() {
    const camp = toScreen(17, 25, this.origin.x, this.origin.y);
    this.player.setPosition(camp.x, camp.y);
    this.character.health = this.character.max_health;
    this.showToast("Pokonano Cię. Ognisko przywróciło Ci siły.");
    this.refreshHUD();
    void this.saveProgress();
  }

  private createHotbar() {
    this.hotbar = this.add.container(0, 0).setScrollFactor(0).setDepth(11000);
    const labels = ["DREWNO", "KAMIEŃ", "ZIOŁA", "RUDA", "MIKSTURA"];
    for (let i = 0; i < 5; i++) {
      const slot = this.add.text(0, 0, "", {
        fontFamily: "monospace", fontSize: "10px", color: "#eee4ca", backgroundColor: "#15221ddd",
        padding: { x: 8, y: 9 }, align: "center", fixedWidth: 92, fixedHeight: 40
      }).setOrigin(0.5).setInteractive({ useHandCursor: true });
      slot.on("pointerdown", () => { this.selectedSlot = i; this.updateHotbar(); });
      this.hotbar.add(slot); this.hotbarSlots.push(slot);
      slot.setData("label", labels[i]);
    }
    this.updateHotbar();
  }

  private updateHotbar() {
    if (!this.hotbarSlots.length) return;
    const keys: ResourceKind[] = ["wood", "stone", "herb", "ore", "potion"];
    this.hotbarSlots.forEach((slot, i) => {
      const label = slot.getData("label") as string;
      slot.setText((i + 1) + "  " + label + "\n" + this.inventory[keys[i]]);
      slot.setStyle({ backgroundColor: i === this.selectedSlot ? "#80683ddd" : "#15221ddd", color: i === this.selectedSlot ? "#fff0c8" : "#c9c7b5" });
    });
    this.layoutHotbar();
  }

  private layoutHotbar() {
    if (!this.hotbar) return;
    this.hotbar.setPosition(this.scale.width / 2, this.scale.height - 34);
    const compact = this.scale.width < 600;
    const slotWidth = compact ? 66 : 92;
    const spacing = compact ? 70 : 100;
    this.hotbarSlots.forEach((slot, i) => {
      slot.setFixedSize(slotWidth, 40);
      slot.setFontSize(compact ? "8px" : "10px");
      slot.setPosition((i - 2) * spacing, 0);
    });
    if (this.actionHint) this.actionHint.setPosition(this.scale.width / 2, this.scale.height - 78);
  }

  private toggleInventory() {
    if (this.inventoryPanel) { this.inventoryPanel.destroy(true); this.inventoryPanel = null; return; }
    const panel = this.add.container(this.scale.width / 2, this.scale.height / 2).setScrollFactor(0).setDepth(21000);
    this.inventoryPanel = panel;
    panel.setScale(Math.min(1, (this.scale.width - 24) / 470, (this.scale.height - 24) / 380));
    const bg = this.add.graphics(); bg.fillStyle(0x09120f, 0.97); bg.lineStyle(2, 0xb99c62, 0.9);
    bg.fillRoundedRect(-225, -180, 450, 360, 12); bg.strokeRoundedRect(-225, -180, 450, 360, 12);
    panel.add(bg);
    panel.add(this.add.text(0, -148, "PLECAK WĘDROWCA", { fontFamily: "Georgia, serif", fontSize: "22px", color: "#ead7ad", fontStyle: "bold" }).setOrigin(0.5));
    this.inventoryDetails = this.add.text(-175, -105, "", { fontFamily: "monospace", fontSize: "13px", color: "#e5dfcb", lineSpacing: 12 });
    panel.add(this.inventoryDetails);
    panel.add(this.add.text(-175, 28, "RZEMIOSŁO  /  PROSTA ALCHEMIA", { fontFamily: "Georgia, serif", fontSize: "13px", color: "#cdb47c" }));
    panel.add(this.add.text(-175, 55, "Mikstura leczenia: 3 zioła + 1 drewno", { fontFamily: "monospace", fontSize: "11px", color: "#aeb7a7" }));
    const craft = this.add.text(0, 91, "WYTWÓRZ MIKSTURĘ", { fontFamily: "monospace", fontSize: "12px", color: "#172018", backgroundColor: "#c4a66a", padding: { x: 18, y: 11 } })
      .setOrigin(0.5).setInteractive({ useHandCursor: true });
    craft.on("pointerdown", () => {
      if (this.inventory.herb < 3 || this.inventory.wood < 1) { this.showToast("Brakuje składników do mikstury."); return; }
      this.inventory.herb -= 3; this.inventory.wood -= 1; this.inventory.potion += 1;
      this.updateHotbar(); this.refreshInventoryPanel(); this.showToast("Wytworzono miksturę leczenia.");
      void this.saveProgress();
    });
    panel.add(craft);
    const close = this.add.text(0, 145, "ZAMKNIJ  [I]", { fontFamily: "monospace", fontSize: "11px", color: "#d8c18d" }).setOrigin(0.5).setInteractive({ useHandCursor: true });
    close.on("pointerdown", () => this.toggleInventory()); panel.add(close);
    this.refreshInventoryPanel();
  }

  private refreshInventoryPanel() {
    if (!this.inventoryDetails) return;
    this.inventoryDetails.setText(
      "Drewno        " + this.inventory.wood + "\nKamień        " + this.inventory.stone +
      "\nZioła         " + this.inventory.herb + "\nRuda          " + this.inventory.ore +
      "\nMikstury      " + this.inventory.potion
    );
  }

  private useSelectedItem() {
    if (this.selectedSlot !== 4 || this.inventory.potion < 1) {
      this.showToast("Wybierz miksturę w pasku szybkiego dostępu.");
      return;
    }
    if (this.character.health >= this.character.max_health) { this.showToast("Masz pełne zdrowie."); return; }
    this.inventory.potion -= 1;
    this.character.health = Math.min(this.character.max_health, this.character.health + 45);
    this.refreshHUD(); this.updateHotbar(); this.refreshInventoryPanel();
    this.showToast("Mikstura przywróciła 45 HP.");
    void this.saveProgress();
  }

  private createHUD() {
    this.hud = this.add.container(0, 0).setScrollFactor(0).setDepth(10000);
    const panel = this.add.graphics(); panel.fillStyle(0x0c1713, 0.9); panel.lineStyle(1, 0xc3a66d, 0.72);
    panel.fillRoundedRect(16, 16, 340, 112, 8); panel.strokeRoundedRect(16, 16, 340, 112, 8);
    const title = this.add.text(30, 25, "ELDORIA  /  ZIELONE DOLINY", { fontFamily: "Georgia, serif", fontSize: "13px", color: "#e8d5a9", fontStyle: "bold", letterSpacing: 1 });
    this.hudText = this.add.text(30, 48, "", { fontFamily: "monospace", fontSize: "11px", color: "#e9e3ce", lineSpacing: 5 });
    this.healthBar = this.add.graphics(); this.manaBar = this.add.graphics();
    const settings = this.add.text(0, 0, "USTAWIENIA  [ESC]", { fontFamily: "monospace", fontSize: "11px", color: "#f0dfb5", backgroundColor: "#0c1713dd", padding: { x: 12, y: 10 } })
      .setScrollFactor(0).setDepth(10001).setInteractive({ useHandCursor: true });
    settings.on("pointerdown", () => this.toggleSettings());
    settings.on("pointerover", () => settings.setStyle({ color: "#ffffff", backgroundColor: "#394a36" }));
    settings.on("pointerout", () => settings.setStyle({ color: "#f0dfb5", backgroundColor: "#0c1713dd" }));
    this.hud.add([panel, title, this.hudText, this.healthBar, this.manaBar, settings]);
    this.createHotbar();
    this.refreshHUD(); this.layoutHUD();
  }

  private refreshHUD() {
    this.hudText.setText(this.character.name + "  ·  " + this.character.class.toUpperCase() + "  ·  POZIOM " + this.character.level +
      "\n♥  " + this.character.health + "/" + this.character.max_health + " HP       ✦  " + this.character.mana + "/" + this.character.max_mana + " MP" +
      "\nEXP  " + this.character.experience + "       WASD / STRZAŁKI — RUCH");
    this.healthBar.clear(); this.healthBar.fillStyle(0x321f1d, 1); this.healthBar.fillRect(30, 101, 144, 5);
    this.healthBar.fillStyle(0xb94f46, 1); this.healthBar.fillRect(30, 101, 144 * Phaser.Math.Clamp(this.character.health / this.character.max_health, 0, 1), 5);
    this.manaBar.clear(); this.manaBar.fillStyle(0x1d2c3a, 1); this.manaBar.fillRect(185, 101, 144, 5);
    this.manaBar.fillStyle(0x4d91c5, 1); this.manaBar.fillRect(185, 101, 144 * Phaser.Math.Clamp(this.character.mana / this.character.max_mana, 0, 1), 5);
  }

  private createMinimap() {
    this.minimap = this.add.container(0, 0).setScrollFactor(0).setDepth(10000);
    const panel = this.add.graphics(); panel.fillStyle(0x0b1511, 0.9); panel.lineStyle(1, 0xb99c62, 0.8);
    panel.fillRoundedRect(0, 0, 158, 158, 6); panel.strokeRoundedRect(0, 0, 158, 158, 6);
    const map = this.add.graphics(); const cell = 3.45;
    for (let y = 0; y < this.mapSize; y++) for (let x = 0; x < this.mapSize; x++) {
      const water = this.isWaterTile(x,y) || this.isRiverTile(x,y);
      map.fillStyle(water ? 0x39727a : this.isPathTile(x,y) ? 0xa28b61 : 0x537a4d, 1);
      map.fillRect(7 + x*cell, 7 + y*cell, cell + 0.3, cell + 0.3);
    }
    const label = this.add.text(8, 137, "MAPA  •  M", { fontFamily: "monospace", fontSize: "9px", color: "#d8c18d" });
    this.minimap.add([panel, map, label]); this.minimap.setVisible(this.settings.showMinimap);
    this.layoutHUD();
  }

  private updateMinimapMarker() {
    if (!this.minimap || !this.player) return;
    let marker = this.minimapMarker;
    const grid = toGrid(this.player.x, this.player.y, this.origin.x, this.origin.y);
    const x = 7 + Phaser.Math.Clamp(grid.x, 0, this.mapSize - 1) * 3.45 + 1.7;
    const y = 7 + Phaser.Math.Clamp(grid.y, 0, this.mapSize - 1) * 3.45 + 1.7;
    if (marker) marker.setPosition(x, y);
    else { marker = this.add.circle(x, y, 3.2, 0xffe6a1, 1).setStrokeStyle(1, 0x30291a); this.minimapMarker = marker; this.minimap.add(marker); }
  }

  private layoutHUD() {
    if (!this.hud) return;
    const settings = this.hud.getAt(5) as Phaser.GameObjects.Text;
    settings.setPosition(this.scale.width - settings.width - 18, 18);
    if (this.minimap) this.minimap.setPosition(this.scale.width - 174, 76);
    this.layoutHotbar();
    if (this.toastText) this.toastText.setPosition(this.scale.width / 2, 148);
    if (this.dayTint) this.dayTint.setSize(this.scale.width + 10, this.scale.height + 10).setPosition(this.scale.width / 2, this.scale.height / 2);
  }

  private drawDestination(x: number, y: number) {
    this.destination?.destroy(); this.destination = this.add.graphics().setDepth(5000);
    this.destination.lineStyle(2, 0xf5d58b, 0.95); this.destination.strokeEllipse(x, y + 3, 27, 11);
    this.destination.fillStyle(0xf5d58b, 0.18); this.destination.fillEllipse(x, y + 3, 27, 11);
  }

  private toggleSettings() {
    if (this.settingsPanel) { this.settingsPanel.destroy(true); this.settingsPanel = null; return; }
    const panel = this.add.container(this.scale.width / 2, this.scale.height / 2).setScrollFactor(0).setDepth(20000);
    this.settingsPanel = panel;
    panel.setScale(Math.min(1, (this.scale.width - 24) / 430, (this.scale.height - 24) / 400));
    const bg = this.add.graphics(); bg.fillStyle(0x080f0c, 0.97); bg.lineStyle(2, 0xb99a5c, 0.9);
    bg.fillRoundedRect(-205, -190, 410, 380, 12); bg.strokeRoundedRect(-205, -190, 410, 380, 12);
    const heading = this.add.text(0, -160, "USTAWIENIA ELDORII", { fontFamily: "Georgia, serif", fontSize: "21px", color: "#ead7ad", fontStyle: "bold" }).setOrigin(0.5);
    panel.add([bg, heading]);
    const addRow = (y: number, label: string, value: string, action: () => void) => {
      const text = this.add.text(-165, y, label, { fontFamily: "monospace", fontSize: "12px", color: "#d8d1bd" });
      const button = this.add.text(165, y - 3, value, { fontFamily: "monospace", fontSize: "11px", color: "#f1d89d", backgroundColor: "#354537", padding: { x: 10, y: 7 } })
        .setOrigin(1, 0).setInteractive({ useHandCursor: true });
      button.on("pointerover", () => button.setStyle({ color: "#ffffff", backgroundColor: "#536c4d" }));
      button.on("pointerout", () => button.setStyle({ color: "#f1d89d", backgroundColor: "#354537" }));
      button.on("pointerdown", () => {
        action(); this.persistSettings();
        if (this.settingsPanel) { this.settingsPanel.destroy(true); this.settingsPanel = null; }
      });
      panel.add([text, button]);
    };
    addRow(-112, "Powiększenie świata", this.settings.zoom.toFixed(2) + "x  +", () => {
      this.settings.zoom = this.settings.zoom >= 1.8 ? 0.8 : Math.round((this.settings.zoom + 0.1) * 100) / 100;
      this.cameras.main.setZoom(this.settings.zoom);
    });
    addRow(-65, "Szczegóły grafiki", this.settings.highDetails ? "WYSOKIE" : "NISKIE", () => {
      this.settings.highDetails = !this.settings.highDetails;
      this.scene.restart({ character: this.character, save: this.initialSave });
    });
    addRow(-18, "Minimapa", this.settings.showMinimap ? "WŁĄCZONA" : "WYŁĄCZONA", () => {
      this.settings.showMinimap = !this.settings.showMinimap; this.minimap.setVisible(this.settings.showMinimap);
    });
    addRow(29, "Płynność kamery", this.settings.smoothCamera ? "WŁĄCZONA" : "WYŁĄCZONA", () => {
      this.settings.smoothCamera = !this.settings.smoothCamera;
      this.cameras.main.setLerp(this.settings.smoothCamera ? 0.08 : 1, this.settings.smoothCamera ? 0.08 : 1);
    });
    addRow(76, "Tryb pełnoekranowy", this.scale.isFullscreen ? "WYŁĄCZ" : "WŁĄCZ", () => {
      if (this.scale.isFullscreen) this.scale.stopFullscreen(); else this.scale.startFullscreen();
    });
    const close = this.add.text(0, 137, "WRÓĆ DO GRY", { fontFamily: "Georgia, serif", fontSize: "14px", color: "#171b14", backgroundColor: "#c5a66b", padding: { x: 24, y: 10 }, fontStyle: "bold" })
      .setOrigin(0.5).setInteractive({ useHandCursor: true });
    close.on("pointerdown", () => this.toggleSettings()); panel.add(close);
    panel.add(this.add.text(0, 169, "ESC — zamknij menu   •   M — minimapa", { fontFamily: "monospace", fontSize: "9px", color: "#879486" }).setOrigin(0.5));
  }

  update(_time: number, delta: number) {
    if (!this.player) return;
    if (Phaser.Input.Keyboard.JustDown(this.keys.ESC)) this.toggleSettings();
    if (Phaser.Input.Keyboard.JustDown(this.keys.M)) {
      this.settings.showMinimap = !this.settings.showMinimap;
      this.minimap.setVisible(this.settings.showMinimap); this.persistSettings();
    }
    if (Phaser.Input.Keyboard.JustDown(this.keys.I)) this.toggleInventory();
    if (Phaser.Input.Keyboard.JustDown(this.keys.E)) this.gatherNearestResource();
    if (Phaser.Input.Keyboard.JustDown(this.keys.F)) this.attackNearestEnemy();
    if (Phaser.Input.Keyboard.JustDown(this.keys.SPACE)) this.useSelectedItem();
    if (Phaser.Input.Keyboard.JustDown(this.keys.ONE)) { this.selectedSlot = 0; this.updateHotbar(); }
    if (Phaser.Input.Keyboard.JustDown(this.keys.TWO)) { this.selectedSlot = 1; this.updateHotbar(); }
    if (Phaser.Input.Keyboard.JustDown(this.keys.THREE)) { this.selectedSlot = 2; this.updateHotbar(); }
    if (Phaser.Input.Keyboard.JustDown(this.keys.FOUR)) { this.selectedSlot = 3; this.updateHotbar(); }
    if (Phaser.Input.Keyboard.JustDown(this.keys.FIVE)) { this.selectedSlot = 4; this.updateHotbar(); }
    if (this.settingsPanel || this.inventoryPanel) return;
    this.saveElapsed += delta; this.worldClock += delta;
    this.attackCooldown = Math.max(0, this.attackCooldown - delta);
    this.updateEnemies(delta);
    if (this.saveElapsed >= 12000) { this.saveElapsed = 0; void this.saveProgress(); }
    if (this.worldClock >= 45000) {
      this.worldClock = 0; this.isNight = !this.isNight;
      this.tweens.add({ targets: this.dayTint, alpha: this.isNight ? 0.22 : 0, duration: 3500 });
    }
    for (const effect of this.waterEffects) effect.setAlpha(0.25 + Math.sin(this.time.now / 700 + effect.x) * 0.16);
    const direction = new Phaser.Math.Vector2(
      Number(this.keys.D.isDown || this.cursors.right.isDown) - Number(this.keys.A.isDown || this.cursors.left.isDown),
      Number(this.keys.S.isDown || this.cursors.down.isDown) - Number(this.keys.W.isDown || this.cursors.up.isDown)
    );
    if (direction.lengthSq() > 0) {
      direction.normalize(); this.tweens.killTweensOf(this.player);
      this.player.setPosition(this.player.x + direction.x * 150 * delta / 1000, this.player.y + direction.y * 150 * delta / 1000);
      this.destination?.destroy(); this.destination = null;
    }
    this.player.setDepth(this.player.y + 30); this.updateMinimapMarker();
    const nearbyNode = this.resourceNodes.find(node => Phaser.Math.Distance.Between(this.player.x, this.player.y, node.x, node.y) < 76);
    const nearbyEnemy = this.enemies.some(enemy => enemy.active && Phaser.Math.Distance.Between(this.player.x, this.player.y, enemy.visual.x, enemy.visual.y) < 100);
    this.actionHint.setText(nearbyEnemy ? "[F] ATAKUJ PRZECIWNIKA" : nearbyNode ? "[E] ZBIERZ SUROWIEC" : "[I] PLECAK   [F] ATAK   [E] ZBIERANIE");
  }

  private async saveProgress() {
    if (!supabase || !this.character || this.isSaving || !this.player) return;
    this.isSaving = true;
    try {
      const { error } = await supabase.from("game_saves").upsert({
        character_id: this.character.id, position_x: this.player.x, position_y: this.player.y,
        current_region: "green_valleys",
        world_state: {
          cameraZoom: this.cameras.main.zoom, settings: this.settings, isNight: this.isNight,
          inventory: this.inventory, depletedNodes: this.depletedNodes, defeatedEnemies: this.defeatedEnemies,
          health: this.character.health, mana: this.character.mana, experience: this.character.experience
        }
      }, { onConflict: "character_id" });
      if (error) console.warn("Eldoria: nie udało się zapisać postępu", error.message);
      const { error: characterError } = await supabase.from("characters").update({
        level: this.character.level, experience: this.character.experience,
        health: this.character.health, max_health: this.character.max_health,
        mana: this.character.mana, max_mana: this.character.max_mana
      }).eq("id", this.character.id);
      if (characterError) console.warn("Eldoria: nie udało się zapisać statystyk postaci", characterError.message);
    } finally { this.isSaving = false; }
  }
}
