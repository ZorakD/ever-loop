import { PROGRAMS } from "../world/computer.ts";
import { arrange, partsOf, whole, type Part } from "../world/sheet.ts";
import { once } from "./kit.tsx";

/** The desktop of the team's workstation PCs (Windows / Linux style): dark wallpaper, windows with right-side controls, and a full-width bottom taskbar. */

/** Null when it could not be loaded: then the desktop has one color. */
export const background = () =>
  once("desktop", () => {
    const image = new Image();
    image.src = "/desktop.jpg";
    return image.decode().then(
      () => image,
      () => null,
    );
  });

const known = new Map<string, Part[]>();
/** Empty when it is one picture, and no sheet with many of them. */
export function sheetIn(image: HTMLImageElement): Part[] {
  const { src, naturalWidth: width, naturalHeight: height } = image;
  if (!known.has(src)) {
    const canvas = painted(width, height, (c) => c.drawImage(image, 0, 0), true);
    known.set(src, partsOf(canvas.getContext("2d")!.getImageData(0, 0, width, height)));
  }
  return known.get(src)!;
}
export const partsIn = (image: HTMLImageElement): Part[] => {
  const parts = sheetIn(image);
  return parts.length ? parts : [whole(image.naturalWidth, image.naturalHeight)];
};

export function painted(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void, readBack = false): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d", { willReadFrequently: readBack })!);
  return canvas;
}

/** `parts` of the picture, each in a Windows / Linux style window above a full-width bottom taskbar. */
export function drawDesktop(c: CanvasRenderingContext2D, photo: HTMLImageElement | null, { image, parts }: { image: CanvasImageSource; parts: Part[] }): void {
  const { width, height } = c.canvas;
  c.imageSmoothingQuality = "high";
  /** One hundredth of the height. */
  const u = height / 100;
  c.fillStyle = "#0d121a";
  c.fillRect(0, 0, width, height);
  if (photo) {
    const size = Math.max(width / photo.width, height / photo.height);
    c.drawImage(photo, (width - photo.width * size) / 2, (height - photo.height * size) / 2, photo.width * size, photo.height * size);
  }
  const block = (x: number, y: number, w: number, h: number, round: number, fill: string | CanvasGradient) => {
    c.fillStyle = fill;
    c.beginPath();
    c.roundRect(x, y, w, h, round);
    c.fill();
  };
  const line = (path: string, x: number, y: number, size: number, thick: number) => {
    c.save();
    c.translate(x, y);
    c.scale(size, size);
    c.strokeStyle = "#ffffff";
    c.lineWidth = thick;
    c.lineCap = c.lineJoin = "round";
    c.stroke(new Path2D(path));
    c.restore();
  };

  // Top-left desktop shortcut icons (Windows / Linux desktop style).
  for (const [i, { light, dark, mark }] of PROGRAMS.entries()) {
    const ix = 2.2 * u;
    const iy = (2.6 + i * 9.2) * u;
    const isz = 5.2 * u;
    const shade = c.createLinearGradient(0, iy, 0, iy + isz);
    shade.addColorStop(0, light);
    shade.addColorStop(1, dark);
    block(ix, iy, isz, isz, 1 * u, shade);
    line(mark, ix, iy, isz / 24, 1.8);
    block(ix - 0.4 * u, iy + isz + 0.9 * u, isz + 0.8 * u, 1.1 * u, 0.4 * u, "rgba(235,242,250,0.65)");
  }

  // The windows above the bottom taskbar (no macOS top menu bar).
  const taskbarH = 8.2 * u;
  const room = { top: 2.6 * u, high: height - taskbarH - 4.8 * u };
  const single = parts.length === 1;
  const bar = single ? 4.4 * u : 0;
  const size = single ? 0.88 : 0.96;
  const area = { wide: width * size, high: (room.high - bar) * size };
  for (const p of arrange(parts, area.wide / area.high)) {
    const [w, h] = [p.wide * area.wide, p.high * area.high + bar];
    const [left, top] = [(width - area.wide) / 2 + p.left * area.wide + (single ? 2.2 * u : 0), room.top + (room.high - bar - area.high) / 2 + p.top * area.high];
    const round = single ? 1.1 * u : 0.7 * u;
    c.save();
    c.shadowColor = "rgba(0,0,0,.68)";
    c.shadowBlur = single ? 6 * u : 3 * u;
    c.shadowOffsetY = single ? 2 * u : 1 * u;
    block(left, top, w, h, round, "#131923");
    c.restore();

    c.save();
    c.beginPath();
    c.roundRect(left, top, w, h, round);
    c.clip();
    if (single) {
      block(left, top, w, bar, 0, "#1a2230");
    }
    c.drawImage(image, p.x, p.y, p.w, p.h, left, top + bar, w, h - bar);
    c.restore();

    // Subtle cyan active window border
    c.strokeStyle = "rgba(76,163,181,0.5)";
    c.lineWidth = 0.22 * u;
    c.beginPath();
    c.roundRect(left, top, w, h, round);
    c.stroke();

    if (single) {
      // Left app icon + title stub
      block(left + 1.4 * u, top + 1.1 * u, 2.2 * u, 2.2 * u, 0.45 * u, "#4ca3b5");
      block(left + 4.6 * u, top + 1.7 * u, 16 * u, 1.05 * u, 0.4 * u, "rgba(235,242,250,0.78)");
      // Right-aligned Windows / Linux caption controls: ─  □  ✕
      const cy = top + bar / 2;
      c.strokeStyle = "rgba(235,242,250,0.85)";
      c.lineWidth = 0.26 * u;
      // Minimize (─)
      c.beginPath();
      c.moveTo(left + w - 10.6 * u, cy);
      c.lineTo(left + w - 9.0 * u, cy);
      c.stroke();
      // Maximize (□)
      c.strokeRect(left + w - 6.9 * u, cy - 0.75 * u, 1.5 * u, 1.5 * u);
      // Close button red pill/tile + ✕
      block(left + w - 3.8 * u, top, 3.8 * u, bar, 0, "#c92a2a");
      c.strokeStyle = "#ffffff";
      c.beginPath();
      c.moveTo(left + w - 2.55 * u, cy - 0.65 * u);
      c.lineTo(left + w - 1.25 * u, cy + 0.65 * u);
      c.moveTo(left + w - 1.25 * u, cy - 0.65 * u);
      c.lineTo(left + w - 2.55 * u, cy + 0.65 * u);
      c.stroke();
    }
  }

  // Full-width bottom Taskbar (Windows 11 / KDE Plasma style).
  const ty = height - taskbarH;
  block(0, ty, width, taskbarH, 0, "rgba(14,19,27,0.95)");
  block(0, ty, width, 0.24 * u, 0, "rgba(255,255,255,0.16)");

  // Start button (4-tile cyan/amber grid on the far left)
  const sx = 2.0 * u;
  const sy = ty + 1.9 * u;
  const sq = 1.9 * u;
  block(sx, sy, sq, sq, 0.35 * u, "#4ca3b5");
  block(sx + sq + 0.5 * u, sy, sq, sq, 0.35 * u, "#e08a3c");
  block(sx, sy + sq + 0.5 * u, sq, sq, 0.35 * u, "#3a7d91");
  block(sx + sq + 0.5 * u, sy + sq + 0.5 * u, sq, sq, 0.35 * u, "#4ca3b5");

  // Pinned programs on the taskbar with active bottom bar underline
  const [icon, gap] = [4.8 * u, 1.4 * u];
  const from = 9.2 * u;
  for (const [i, { light, dark, mark }] of PROGRAMS.entries()) {
    const at = { x: from + i * (icon + gap), y: ty + (taskbarH - icon) / 2 - 0.2 * u };
    const shade = c.createLinearGradient(0, at.y, 0, at.y + icon);
    shade.addColorStop(0, light);
    shade.addColorStop(1, dark);
    block(at.x, at.y, icon, icon, 0.9 * u, shade);
    line(mark, at.x, at.y, icon / 24, 1.8);
    if (i < 2) {
      block(at.x + icon * 0.2, ty + taskbarH - 0.75 * u, icon * 0.6, 0.45 * u, 0.2 * u, i === 0 ? "#4ca3b5" : "rgba(255,255,255,0.5)");
    }
  }

  // Right system tray: network node + ESP + clock
  c.fillStyle = "rgba(235,242,250,0.85)";
  c.textBaseline = "middle";
  c.font = `600 ${2.0 * u}px "Segoe UI", system-ui, sans-serif`;
  c.fillText("ESP   12:30", width - 14.5 * u, ty + taskbarH / 2);
}
