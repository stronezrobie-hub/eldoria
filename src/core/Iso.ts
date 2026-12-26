export const TILE_W = 64;
export const TILE_H = 32;

export function toScreen(x: number, y: number, originX: number, originY: number) {
  return {
    x: originX + (x - y) * (TILE_W / 2),
    y: originY + (x + y) * (TILE_H / 2)
  };
}

export function toGrid(screenX: number, screenY: number, originX: number, originY: number) {
  const dx = (screenX - originX) / (TILE_W / 2);
  const dy = (screenY - originY) / (TILE_H / 2);
  return {
    x: Math.round((dx + dy) / 2),
    y: Math.round((dy - dx) / 2)
  };
}