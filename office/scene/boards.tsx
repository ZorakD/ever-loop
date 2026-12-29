import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import { AdditiveBlending, CanvasTexture, LinearFilter, SRGBColorSpace, type MeshBasicMaterial, type MeshPhysicalMaterial } from "three";
import { pictureAt } from "../ui/api.ts";
import { clock, day, nameOf } from "../ui/bits.tsx";
import { COLUMNS, flapsFor, LETTERS, LIT, ROWS, type BoardId } from "../world/flaps.ts";
import { ROOM, WALL } from "../world/plan.ts";
import { arrange } from "../world/sheet.ts";
import type { News } from "../world/stage.ts";
import { partsIn } from "./desktop.ts";
import { COLLIDER } from "./fuse.ts";
import { Box, dice, drawn } from "./kit.tsx";

/** What hangs on the back wall and announces the Showrunner's latest broadcast. */

export interface BoardProps {
  news: News;
  floor: string;
  timeZone: string;
  font: string;
  night: number;
  still: boolean;
  selectedId?: string | null;
  powerOut?: boolean;
}

const BLACK = "#15181d";
const AMBER = "#f0a03c";

export function Board({ look, ...props }: BoardProps & { look: BoardId }) {
  const Look = { screen: WallScreen, flaps: FlapBoard }[look];
  return (
    <group position={[WALL, 0, ROOM.back]}>
      <mesh position={[0, 1.52, 0.08]} userData={COLLIDER}>
        <boxGeometry args={[3.22, 1.64, 0.28]} />
        <meshBasicMaterial visible={false} />
      </mesh>
      <Look {...props} />
    </group>
  );
}

function wordsOf({ session, topic, told, from, ended }: News, floor: string, timeZone: string, selectedId?: string | null) {
  const last = (selectedId ? told.find((t) => t.id === selectedId) : undefined) ?? told.at(-1);
  const today = ended === null || day(ended, timeZone) === day(Date.now(), timeZone);
  return {
    working: session !== null && ended === null,
    title: topic === null ? floor : nameOf(topic),
    text: last?.text ?? (session === null ? "Sin jornada activa · Listo para crear" : ended === null ? "El equipo está arrancando..." : "Jornada finalizada"),
    began: session === null ? "" : clock(from, timeZone),
    when: last ? (day(last.at, timeZone) === day(Date.now(), timeZone) ? clock(last.at, timeZone) : day(last.at, timeZone)) : ended !== null ? (today ? clock(ended, timeZone) : day(ended, timeZone)) : "",
    today,
  };
}

function useTexture(make: () => CanvasTexture, needs: unknown[]): CanvasTexture {
  const texture = useMemo(make, needs);
  useEffect(() => () => texture.dispose(), [texture]);
  return texture;
}

// ---------------------------------------------------------------------------
// Modern Wall Screen

function fitted(c: CanvasRenderingContext2D, text: string, font: string, width: number, height: number, [largest, smallest]: [number, number]): { size: number; lead: number; lines: string[] } {
  const broken = (within: number) => {
    const lines: string[] = [];
    for (const word of text.split(/\s+/)) {
      const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
      if (!lines.length || c.measureText(longer).width > within) lines.push(word);
      else lines[lines.length - 1] = longer;
    }
    return lines;
  };
  const fits = (lines: string[], within: number) => lines.every((l) => c.measureText(l).width <= within);
  for (let size = largest; ; size -= 4) {
    c.font = `580 ${size}px ${font}`;
    c.letterSpacing = `${-0.022 * size}px`;
    const lead = size * 1.12;
    const lines = broken(width);
    const most = Math.floor(height / lead);
    if (size > smallest && (lines.length > most || !fits(lines, width))) continue;
    if (lines.length > most) return { size, lead, lines: [...lines.slice(0, most - 1), shortened(c, lines.slice(most - 1).join(" "), width)] };
    let [low, high] = [0, width];
    while (high - low > 4) {
      const middle = (low + high) / 2;
      const narrower = broken(middle);
      if (narrower.length > lines.length || !fits(narrower, middle)) low = middle;
      else high = middle;
    }
    return { size, lead, lines: broken(high) };
  }
}

function shortened(c: CanvasRenderingContext2D, text: string, width: number): string {
  if (c.measureText(text).width <= width) return text;
  let end = text.length;
  while (end && c.measureText(`${text.slice(0, end).trimEnd()}…`).width > width) end--;
  return `${text.slice(0, end).trimEnd()}…`;
}

function useImage(src: string | null): HTMLImageElement | null {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!src) return setImage(null);
    let current = true;
    const next = new Image();
    next.src = src;
    next.decode().then(
      () => current && setImage(next),
      () => current && setImage(null),
    );
    return () => void (current = false);
  }, [src]);
  return image;
}

const MOST_PICTURES = 4;

function drawPictures(c: CanvasRenderingContext2D, image: HTMLImageElement, x: number, w: number, h: number): void {
  c.fillStyle = "#2b323d";
  c.fillRect(x, 0, w, h);
  c.imageSmoothingQuality = "high";
  const edge = 34;
  const [wide, high] = [w - 2 * edge, h - 2 * edge];
  for (const p of arrange(partsIn(image).slice(0, MOST_PICTURES), wide / high)) {
    const at = [x + edge + p.left * wide, edge + p.top * high, p.wide * wide, p.high * high] as const;
    c.save();
    c.beginPath();
    c.roundRect(...at, p.w < p.h ? 40 : 18);
    c.shadowColor = "rgba(0,0,0,.4)";
    c.shadowBlur = 60;
    c.shadowOffsetY = 20;
    c.fillStyle = "#ffffff";
    c.fill();
    c.shadowColor = "transparent";
    c.clip();
    c.drawImage(image, p.x, p.y, p.w, p.h, ...at);
    c.restore();
  }
}

function WallScreen({ news, floor, timeZone, font, night, selectedId, powerOut = false }: BoardProps) {
  const image = useImage(news.session && news.picture ? pictureAt(news.session, news.picture) : null);
  const words = wordsOf(news, floor, timeZone, selectedId);
  const { canvas, texture } = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 560;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 4;
    return { canvas, texture };
  }, []);
  useEffect(() => () => texture.dispose(), [texture]);
  const key = JSON.stringify([words, news.told.map((u) => u.at), news.from]);
  useEffect(() => {
    const c = canvas.getContext("2d")!;
    const [W, H] = [2560, 1120];
    c.save();
    c.scale(0.5, 0.5);
    c.textAlign = "left";
    const edge = 104;
    const shade = c.createLinearGradient(0, 0, 0, H);
    shade.addColorStop(0, "#1f2631");
    shade.addColorStop(1, "#161c24");
    c.fillStyle = shade;
    c.fillRect(0, 0, W, H);
    const split = image ? 1400 : W;
    if (image) drawPictures(c, image, split, W - split, H);
    const width = split - edge * 2;

    c.fillStyle = "#7bd6e8";
    c.font = `600 50px ${font}`;
    c.letterSpacing = "-0.4px";
    c.fillText(shortened(c, words.title, width), edge, 142);
    const { size, lead, lines } = fitted(c, words.text, font, width, 600, [134, 64]);
    c.fillStyle = "#f5f7fa";
    lines.forEach((l, i) => c.fillText(l, edge - 5, 222 + size * 0.86 + i * lead));

    const last = news.told.at(-1);
    if (last) {
      const y = 934;
      const long = Math.max(1, last.at - news.from);
      c.fillStyle = "rgba(222,230,244,.2)";
      c.beginPath();
      c.roundRect(edge, y - 3, width, 6, 3);
      c.fill();
      const dot = (x: number, r: number, color: string) => {
        c.fillStyle = color;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      };
      for (const u of news.told.slice(0, -1)) dot(edge + 9 + Math.max(0, (u.at - news.from) / long) * (width - 26), 9, "#dfe5ee");
      dot(edge + width - 17, 17, words.working ? AMBER : "#dfe5ee");
      c.font = `500 44px ${font}`;
      c.letterSpacing = "-0.4px";
      c.fillStyle = "#a9b3c4";
      c.fillText(words.began, edge, y + 84);
      c.textAlign = "right";
      c.fillStyle = "#f5f7fa";
      c.fillText(words.working ? words.when : `Terminó ${words.when}`, edge + width, y + 84);
    }
    c.restore();
    texture.needsUpdate = true;
  }, [canvas, texture, key, image, font]);
  const light = useTexture(
    () =>
      drawn(512, 256, (c) => {
        c.fillStyle = "#000000";
        c.fillRect(0, 0, 512, 256);
        c.filter = "blur(24px)";
        c.fillStyle = "#6bb5cf";
        c.fillRect(74, 56, 364, 144);
      }),
    [],
  );
  const glow = useRef<MeshBasicMaterial>(null!);
  useFrame(() => void (glow.current.opacity = powerOut ? 0 : 0.05 + 0.15 * night));
  const [w, h] = [2.98, 1.32];
  return (
    <group position-y={0.86}>
      <mesh position={[0, h / 2, 0.004]} raycast={() => null}>
        <planeGeometry args={[(w * 512) / 364, (h * 256) / 144]} />
        <meshBasicMaterial ref={glow} map={light} transparent opacity={0.05} blending={AdditiveBlending} depthWrite={false} polygonOffset polygonOffsetFactor={-3} />
      </mesh>
      <Box at={[0, 0.24, 0.03]} size={[2.1, 0.82, 0.06]} color={BLACK} finish="satin" round={0.004} />
      <Box at={[0, 0, 0.075]} size={[w + 0.03, h + 0.03, 0.034]} color={BLACK} finish="metal" round={0.014} />
      <mesh visible={!powerOut} position={[0, h / 2 + 0.015, 0.0932]}>
        <planeGeometry args={[w, h]} />
        <meshBasicMaterial map={texture} />
      </mesh>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Mechanical Split-Flap Board (pre-baked glyph sprite atlas, zero mipmap churn)

const CELL = { w: 48, h: 80 };
const HALF = CELL.h / 2;
const CELLS = COLUMNS * ROWS;
const FALL = 0.068;
const FLAP_STEP = 1 / 30;
const PAGE_MS = 9_000;

const PLAIN = { upper: ["#343941", "#2a2e35"], lower: ["#23272d", "#2c3138"] } as const;
const WORK = { upper: ["#f7b04f", "#ee9d38"], lower: ["#e08f2b", "#ec9a35"] } as const;
const ATLAS_CHARS = ` ${LIT}${LETTERS}`;

interface FlapAtlas {
  canvas: HTMLCanvasElement;
  index: Map<string, number>;
}

const atlasCache = new Map<string, FlapAtlas>();

function getFlapAtlas(font: string): FlapAtlas {
  const hit = atlasCache.get(font);
  if (hit) return hit;
  const canvas = document.createElement("canvas");
  canvas.width = ATLAS_CHARS.length * CELL.w;
  canvas.height = CELL.h;
  const c = canvas.getContext("2d")!;
  const index = new Map<string, number>();
  const chars = [...ATLAS_CHARS];
  chars.forEach((char, idx) => {
    index.set(char, idx);
    const sx = idx * CELL.w;
    for (const part of ["upper", "lower"] as const) {
      const high = HALF - 2.5;
      const [from, to] = (char === LIT ? WORK : PLAIN)[part];
      c.save();
      c.translate(sx, HALF);
      const shade = c.createLinearGradient(0, part === "upper" ? -high : 0, 0, part === "upper" ? 0 : high);
      shade.addColorStop(0, from);
      shade.addColorStop(1, to);
      c.fillStyle = shade;
      c.beginPath();
      if (part === "upper") c.roundRect(2.5, -high, CELL.w - 5, high - 0.75, [4.5, 4.5, 1, 1]);
      else c.roundRect(2.5, 0.75, CELL.w - 5, high - 0.75, [1, 1, 4.5, 4.5]);
      c.fill();
      c.clip();
      if (char !== LIT && char !== " ") {
        c.fillStyle = "#f4f0e6";
        c.font = `600 58px ${font}`;
        c.textAlign = "center";
        c.fillText(char, CELL.w / 2, 21, CELL.w - 8);
      }
      c.restore();
    }
  });
  const built = { canvas, index };
  atlasCache.set(font, built);
  return built;
}

function makeFlapTexture(): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = COLUMNS * CELL.w;
  canvas.height = ROWS * CELL.h;
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  t.generateMipmaps = false;
  t.minFilter = LinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = 4;
  return t;
}

function drawCell(c: CanvasRenderingContext2D, atlas: FlapAtlas, i: number, was: string, next: string, k: number): void {
  const [x, y] = [(i % COLUMNS) * CELL.w, Math.floor(i / COLUMNS) * CELL.h];
  const sxOf = (ch: string) => (atlas.index.get(ch) ?? 0) * CELL.w;
  const sxWas = sxOf(was);
  const sxNext = sxOf(next);
  c.fillStyle = "#0e1013";
  c.fillRect(x, y, CELL.w, CELL.h);
  c.drawImage(atlas.canvas, sxNext, 0, CELL.w, HALF, x, y, CELL.w, HALF);
  c.drawImage(atlas.canvas, k < 1 ? sxWas : sxNext, HALF, CELL.w, HALF, x, y + HALF, CELL.w, HALF);
  if (k < 0.5) {
    const dh = HALF * Math.max(0.02, Math.cos(k * Math.PI));
    c.drawImage(atlas.canvas, sxWas, 0, CELL.w, HALF, x, y + HALF - dh, CELL.w, dh);
  } else if (k < 1) {
    const dh = HALF * Math.max(0.02, -Math.cos(k * Math.PI));
    c.drawImage(atlas.canvas, sxNext, HALF, CELL.w, HALF, x, y + HALF, CELL.w, dh);
  }
  c.fillStyle = "#0a0b0d";
  c.fillRect(x + 1, y + HALF - 5.5, 2.5, 11);
  c.fillRect(x + CELL.w - 3.5, y + HALF - 5.5, 2.5, 11);
}

function FlapBoard({ news, floor, timeZone, font, night, still, selectedId, powerOut = false }: BoardProps) {
  const words = wordsOf(news, floor, timeZone, selectedId);
  const pages = flapsFor({ lit: words.working, when: words.today ? words.when : words.when.replace(/^\w+, /, ""), title: words.title, text: words.text });
  const all = pages.join("");
  const [turned, setTurned] = useState({ of: all, pages: 0 });
  useEffect(() => {
    setTurned({ of: all, pages: 0 });
  }, [all]);
  useEffect(() => {
    if (all.length === CELLS || powerOut) return;
    const t = setInterval(() => setTurned((now) => ({ of: all, pages: now.pages + 1 })), PAGE_MS);
    return () => clearInterval(t);
  }, [all, powerOut]);
  const text = pages[turned.of === all ? turned.pages % pages.length : 0]!;
  const board = useMemo(
    () => ({
      texture: makeFlapTexture(),
      atlas: getFlapAtlas(font),
      shows: null as string | null,
      turning: new Map<number, { letters: string[]; from: number }>(),
      time: 0,
      stepWait: 0,
    }),
    [font],
  );
  const cell = (i: number, was: string, next: string, k: number) => drawCell((board.texture.image as HTMLCanvasElement).getContext("2d")!, board.atlas, i, was, next, k);
  useEffect(() => () => board.texture.dispose(), [board]);
  useEffect(() => {
    const random = dice((text.charCodeAt(COLUMNS * 2) || 7) * 31 + news.told.length);
    for (let i = 0; i < CELLS; i++) {
      if (board.shows === null || still) {
        cell(i, text[i]!, text[i]!, 1);
        continue;
      }
      const was = board.turning.get(i)?.letters.at(-1) ?? board.shows[i]!;
      if (was === text[i]) continue;
      const column = i % COLUMNS;
      const between = 2 + Math.floor(random() * 3) + Math.floor(column / 7);
      board.turning.set(i, {
        letters: [was, ...Array.from({ length: between }, () => LETTERS[Math.floor(random() * LETTERS.length)]!), text[i]!],
        from: board.time + column * 0.018 + Math.floor(i / COLUMNS) * 0.03 + random() * 0.03,
      });
    }
    if (still) board.turning.clear();
    board.shows = text;
    board.stepWait = FLAP_STEP;
    board.texture.needsUpdate = true;
  }, [board, text, still]);
  const face = useRef<MeshPhysicalMaterial>(null!);
  useFrame((_, delta) => {
    face.current.emissiveIntensity = powerOut ? 0 : 0.22 + 0.28 * night;
    if (powerOut) return;
    const dt = Math.min(delta, 0.05);
    board.time += dt;
    if (!board.turning.size) return;
    board.stepWait += dt;
    if (board.stepWait < FLAP_STEP) return;
    board.stepWait = 0;
    for (const [i, { letters, from }] of board.turning) {
      const k = Math.max(0, (board.time - from) / FALL);
      const at = Math.min(letters.length - 2, Math.floor(k));
      const done = k >= letters.length - 1;
      cell(i, letters[at]!, letters[at + 1]!, done ? 1 : k - at);
      if (done) board.turning.delete(i);
    }
    board.texture.needsUpdate = true;
  });
  const w = 2.88;
  const h = (w * ROWS * CELL.h) / (COLUMNS * CELL.w);
  return (
    <group position-y={0.84}>
      <Box at={[0, 0, 0.055]} size={[w + 0.16, h + 0.16, 0.11]} color="#1b1e23" finish="satin" round={0.022} />
      <Box at={[0, 0.055, 0.1105]} size={[w + 0.05, h + 0.05, 0.004]} color="#0e1013" round={0.002} castShadow={false} />
      <mesh position={[0, h / 2 + 0.08, 0.1135]} receiveShadow>
        <planeGeometry args={[w, h]} />
        <meshPhysicalMaterial ref={face} map={board.texture} emissiveMap={board.texture} emissive="#ffffff" emissiveIntensity={0.22} roughness={0.6} />
      </mesh>
    </group>
  );
}
