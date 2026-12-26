import Phaser from "phaser";
import { WorldScene } from "./scenes/WorldScene";

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: "game",
  backgroundColor: "#101a1c",
  scale: {
    mode: Phaser.Scale.RESIZE,
    width: "100%",
    height: "100%"
  },
  pixelArt: true,
  antialias: false,
  scene: [WorldScene]
};

new Phaser.Game(config);