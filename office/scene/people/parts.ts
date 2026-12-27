import { CatmullRomCurve3, Color, CylinderGeometry, DoubleSide, Group, Mesh, MeshPhysicalMaterial, PlaneGeometry, RepeatWrapping, SphereGeometry, TorusGeometry, TubeGeometry, Vector3, type BufferGeometry, type Material, type Texture } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { fuse, LIVE } from "../fuse.ts";
import { dice, drawn, once, paint, type Vec } from "../kit.tsx";
import { BLADE } from "../tennis.ts";
import { frontOf, type Shape } from "./sculpt.ts";
import type { Figure } from "./style.ts";

/** What people of every style are put together from. */

export const INK = "#1c1e23";
/** The light shoes, whose soles need another color. */
export const WHITE_SHOES = "#f1efea";

// ---- Joints and parts

/** Moves on its own, or is not always there. */
export function moving<T extends Mesh | Group>(o: T): T {
  o.userData = LIVE;
  return o;
}

export function group(parent: Group, x = 0, y = 0, z = 0): Group {
  const g = moving(new Group());
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

export function put(parent: Group, geometry: BufferGeometry, material: Material, at: Vec = [0, 0, 0], scale: Vec | number = 1, turn: Vec = [0, 0, 0]): Mesh {
  const m = new Mesh(geometry, material);
  m.position.set(...at);
  if (typeof scale === "number") m.scale.setScalar(scale);
  else m.scale.set(...scale);
  m.rotation.set(...turn);
  m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
}

/** Where the joints are, in meters. */
export interface Bones {
  hip: number;
  /** From the middle to a leg. */
  hips: number;
  thigh: number;
  shoulder: readonly [side: number, height: number];
  /** How far the arms are from the body. */
  spread: number;
  upperArm: number;
  neck: number;
}

export function skeleton(b: Bones, size: number) {
  const root = new Group();
  root.scale.setScalar(size);
  const body = group(root, 0, b.hip);
  const legs = [-1, 1].map((s) => group(body, s * b.hips)) as [Group, Group];
  const knees = legs.map((leg) => group(leg, 0, -b.thigh)) as [Group, Group];
  const torso = group(body);
  const arms = [-1, 1].map((s) => {
    const arm = group(torso, s * b.shoulder[0], b.shoulder[1]);
    arm.rotation.z = s * b.spread;
    return arm;
  }) as [Group, Group];
  const elbows = arms.map((arm) => group(arm, 0, -b.upperArm)) as [Group, Group];
  const head = group(torso, 0, b.neck);
  return { root, body, legs, knees, torso, arms, elbows, head };
}

/** What they hold now and then, and fewer parts to draw. */
export function finish(joints: ReturnType<typeof skeleton>, hand: Vec, face: Figure["face"]): Figure {
  const [x, y, z] = hand;
  const [mug, paddle, phone] = [group(joints.elbows[1], x, y, z), group(joints.elbows[1], x, y, z * 0.4), group(joints.elbows[1], x, y - 0.02, z - 0.02)];
  const china = paint("#f3f0ea", "gloss");
  put(mug, once("p-mug", () => new CylinderGeometry(0.04, 0.034, 0.085, 28)), china, [0, 0, 0.01], 1, [Math.PI / 2, 0, 0]);
  put(mug, once("p-handle", () => new TorusGeometry(0.024, 0.006, 8, 20)), china, [0, -0.045, 0.01], 1, [0, Math.PI / 2, 0]);
  // Red to the front, black behind.
  const side = once("p-paddle", () => new CylinderGeometry(0.078, 0.078, BLADE.half, 36));
  put(paddle, side, paint("#a83a34"), [0, BLADE.up, BLADE.half / 2], 1, [Math.PI / 2, 0, 0]);
  put(paddle, side, paint(INK), [0, BLADE.up, -BLADE.half / 2], 1, [Math.PI / 2, 0, 0]);
  put(paddle, once("p-handle of a paddle", () => new RoundedBoxGeometry(0.024, 0.06, 0.018, 3, 0.008)), paint("#b98a55"), [0, 0.032, 0]);
  put(phone, once("p-phone", () => new RoundedBoxGeometry(0.07, 0.145, 0.012, 4, 0.006)), paint(INK, "gloss"));

  // As far in front of them as their arms are long.
  const { torso, arms, elbows } = joints;
  const long = Math.hypot(y, z) - elbows[1].position.y;
  const inFront = (down: number, ahead: number) => {
    const g = group(torso, 0, arms[1].position.y - down * long, ahead * long);
    g.scale.setScalar(Math.min(1, long / 0.465));
    g.rotation.x = -0.6;
    return g;
  };
  const book = inFront(0.36, 0.66);
  const half = once("p-cover", () => new RoundedBoxGeometry(BOOK.w, 0.006, BOOK.h, 2, 0.003));
  const block = once("p-pages", () => new RoundedBoxGeometry(BOOK.w - 0.006, 0.012, BOOK.h - 0.01, 2, 0.003));
  const paper = once("p-paper", () => new PlaneGeometry(BOOK.w - 0.008, BOOK.h - 0.012).rotateX(-Math.PI / 2).rotateY(Math.PI));
  for (const s of [-1, 1]) {
    const side = group(book);
    side.rotation.z = s * BOOK.open;
    put(side, half, paint("#7c3f38", "cloth"), [(s * BOOK.w) / 2, 0, 0]);
    put(side, block, paint("#efe8d9"), [(s * BOOK.w) / 2, 0.008, 0]);
    put(side, paper, print(), [(s * BOOK.w) / 2, 0.0145, 0]);
  }
  const page = group(book, 0, 0.012, 0);
  put(page, paper, print(), [BOOK.w / 2, 0, 0]);

  // Matte graphite Kindle Paperwhite e-reader with warm frontlit e-ink page.
  const kindle = inFront(0.38, 0.64);
  put(kindle, once("p-kindle-body", () => new RoundedBoxGeometry(KINDLE.w, 0.0085, KINDLE.h, 4, 0.008)), paint("#23272f", "satin"));
  put(kindle, once("p-kindle-bezel", () => new RoundedBoxGeometry(KINDLE.w - 0.012, 0.002, KINDLE.h - 0.018, 2, 0.003)), paint("#171a20", "matte"), [0, 0.0042, -0.002]);
  put(kindle, once("p-kindle-eink", () => new PlaneGeometry(KINDLE.w - 0.018, KINDLE.h - 0.028).rotateX(-Math.PI / 2).rotateY(Math.PI)), einkPrint(), [0, 0.0054, -0.003]);

  // Smartphone (Pixel-inspired obsidian body + camera bar on back + vertical illuminated feed screen).
  const smartphone = inFront(0.42, 0.58);
  smartphone.rotation.x = -0.55;
  put(smartphone, once("p-smart-body", () => new RoundedBoxGeometry(SMARTPHONE.w, 0.0095, SMARTPHONE.h, 4, 0.01)), paint("#181b22", "gloss"));
  put(smartphone, once("p-smart-cambar", () => new RoundedBoxGeometry(SMARTPHONE.w - 0.004, 0.0035, 0.016, 2, 0.003)), paint("#2d3340", "metal"), [0, -0.0052, -0.042]);
  put(smartphone, once("p-smart-screen", () => new PlaneGeometry(SMARTPHONE.w - 0.008, SMARTPHONE.h - 0.012).rotateX(-Math.PI / 2).rotateY(Math.PI)), mobileFeedScreen(), [0, 0.0052, 0]);

  // Lounge Nintendo Switch (exact cyan #3ba7c9 + red #d64f4f Joy-Cons matching the coffee-table Switch).
  const console = inFront(0.45, 0.62);
  put(console, once("p-console", () => new RoundedBoxGeometry(CONSOLE.w, 0.017, CONSOLE.h, 5, 0.008)), paint(INK, "satin"));
  put(console, once("p-screen", () => new PlaneGeometry(CONSOLE.w * 0.58, CONSOLE.h * 0.78).rotateX(-Math.PI / 2).rotateY(Math.PI)), switchScreen(), [0, 0.009, 0]);
  for (const s of [-1, 1]) {
    put(console, once("p-grip", () => new RoundedBoxGeometry(0.025, 0.0185, CONSOLE.h * 1.01, 4, 0.008)), paint(s < 0 ? "#3ba7c9" : "#d64f4f", "satin"), [s * (CONSOLE.w / 2 - 0.012), 0, 0]);
    put(console, disc(0.0065, 0.0065, 0.006), paint("#252930", "satin"), [s * (CONSOLE.w / 2 - 0.013), 0.011, s < 0 ? -0.012 : 0.014]);
    put(console, disc(0.004, 0.004, 0.004), paint("#1b1e24", "satin"), [s * (CONSOLE.w / 2 - 0.013), 0.0105, s < 0 ? 0.014 : -0.012]);
  }

  // Classic retro SNES gamepad for playing on the Sony Trinitron CRT TV.
  const gamepad = inFront(0.53, 0.58);
  gamepad.rotation.x = -0.22;
  put(gamepad, once("p-snes-body", () => new RoundedBoxGeometry(GAMEPAD.w, 0.018, GAMEPAD.h, 5, 0.026)), paint("#cfc9be", "satin"));
  for (const s of [-1, 1]) {
    put(gamepad, once("p-snes-shoulder", () => new RoundedBoxGeometry(0.036, 0.012, 0.012, 2, 0.004)), paint("#8b857b", "satin"), [s * 0.044, 0, -GAMEPAD.h / 2 - 0.001]);
    put(gamepad, disc(0.025, 0.025, 0.003), paint("#b5afa4", "satin"), [s * 0.045, 0.009, 0]);
  }
  put(gamepad, once("p-snes-dpad-h", () => new RoundedBoxGeometry(0.024, 0.005, 0.008, 2, 0.002)), paint(INK, "satin"), [0.045, 0.0115, 0]);
  put(gamepad, once("p-snes-dpad-v", () => new RoundedBoxGeometry(0.008, 0.005, 0.024, 2, 0.002)), paint(INK, "satin"), [0.045, 0.0115, 0]);
  for (const dx of [-0.008, 0.008]) {
    put(gamepad, once("p-snes-start", () => new RoundedBoxGeometry(0.011, 0.004, 0.0045, 2, 0.002)), paint("#5c5852", "satin"), [dx, 0.0105, 0.004], 1, [0, -0.52, 0]);
  }
  for (const [bx, bz, col] of [
    [-0.045, -0.011, "#9d85d1"],
    [-0.045, 0.011, "#7e63b8"],
    [-0.056, 0, "#7e63b8"],
    [-0.034, 0, "#9d85d1"],
  ] as const) {
    put(gamepad, disc(0.0046, 0.0046, 0.005), paint(col, "satin"), [bx, 0.0115, bz]);
  }

  for (const g of [mug, paddle, phone, book, kindle, smartphone, console, gamepad, page]) g.visible = false;
  return { ...joints, mug, paddle, phone, book, page, kindle, smartphone, console, gamepad, face, letGo: fuse(joints.root, true) };
}

/** Half of an open book, and how far its halves are up from flat. */
export const BOOK = { w: 0.128, h: 0.186, open: 0.2 };
export const KINDLE = { w: 0.124, h: 0.174 };
export const SMARTPHONE = { w: 0.074, h: 0.148 };
export const CONSOLE = { w: 0.2, h: 0.085 };
export const GAMEPAD = { w: 0.15, h: 0.066 };

/** Vertical social/video feed screen for the smartphone held in the lounge or beanbags. */
const mobileFeedScreen = () =>
  once("p-mobile-feed", () => {
    const map = drawn(160, 320, (c) => {
      c.fillStyle = "#11151d";
      c.fillRect(0, 0, 160, 320);
      // Top status bar
      c.fillStyle = "#8a96a8";
      c.fillRect(14, 10, 28, 5);
      c.fillRect(122, 10, 24, 5);
      // Vertical Reel / short video card
      const g = c.createLinearGradient(0, 26, 160, 236);
      g.addColorStop(0, "#243b55");
      g.addColorStop(0.6, "#3b2645");
      g.addColorStop(1, "#181d27");
      c.fillStyle = g;
      c.fillRect(10, 26, 140, 210);
      c.fillStyle = "#f0a04b";
      c.fillRect(22, 166, 68, 12);
      c.fillStyle = "#e8eef5";
      c.fillRect(22, 186, 98, 7);
      c.fillRect(22, 199, 76, 7);
      // Right-side Reel action dots (heart, comment, share)
      for (const [col, cy] of [["#fe2c55", 136], ["#eef4fa", 164], ["#4ca3b5", 192]] as const) {
        c.fillStyle = col;
        c.beginPath();
        c.arc(134, cy, 7, 0, Math.PI * 2);
        c.fill();
      }
      // Next post preview below
      c.fillStyle = "#1c222e";
      c.fillRect(10, 246, 140, 62);
      c.fillStyle = "#4ca3b5";
      c.fillRect(22, 258, 54, 8);
      c.fillStyle = "#7c889b";
      c.fillRect(22, 274, 112, 6);
      c.fillRect(22, 286, 86, 6);
    });
    return new MeshPhysicalMaterial({
      map,
      roughness: 0.24,
      clearcoat: 0.65,
      emissive: new Color("#ffffff"),
      emissiveMap: map,
      emissiveIntensity: 0.72,
      side: DoubleSide,
    });
  });

/** Warm frontlit Paperwhite e-ink screen for the Kindle e-reader. */
const einkPrint = () =>
  once("p-eink", () => {
    const random = dice(73);
    const map = drawn(256, 384, (c) => {
      c.fillStyle = "#f2ebdc";
      c.fillRect(0, 0, 256, 384);
      // Chapter header
      c.fillStyle = "#35322c";
      c.fillRect(78, 32, 100, 7);
      c.fillStyle = "#8c8476";
      c.fillRect(96, 46, 64, 3);
      // E-ink paragraphs
      c.fillStyle = "#2d2b26";
      for (let y = 70; y < 334; y += 14) {
        if (y === 182 || y === 266) continue;
        const indent = y === 70 || y === 196 || y === 280 ? 42 : 26;
        const end = random() < 0.18 ? 148 : 228;
        for (let x = indent; x < end; ) {
          const w = Math.min(end - x, 10 + random() * 26);
          c.fillRect(x, y, w, 4);
          x += w + 5;
        }
      }
      // Subtle e-ink reading progress bar at bottom
      c.fillStyle = "#cfc6b4";
      c.fillRect(26, 354, 202, 3);
      c.fillStyle = "#4d4940";
      c.fillRect(26, 354, 134, 3);
    });
    return new MeshPhysicalMaterial({
      map,
      roughness: 0.92,
      emissive: new Color("#efe3c8"),
      emissiveMap: map,
      emissiveIntensity: 0.22,
      side: DoubleSide,
    });
  });

/** Colorful handheld game screen so the Switch never looks like a smartphone. */
const switchScreen = () =>
  once("p-switch-screen", () => {
    const map = drawn(256, 128, (c) => {
      c.fillStyle = "#1a2a44";
      c.fillRect(0, 0, 256, 128);
      c.fillStyle = "#2d537a";
      c.fillRect(0, 52, 256, 42);
      c.fillStyle = "#3c8d5b";
      c.fillRect(0, 94, 256, 12);
      c.fillStyle = "#7a4f2b";
      c.fillRect(0, 106, 256, 22);
      c.fillStyle = "#f0a04b";
      c.fillRect(88, 56, 22, 22);
      c.fillRect(114, 56, 22, 22);
      c.fillStyle = "#e05a47";
      c.fillRect(54, 72, 18, 22);
      c.fillStyle = "#ffd166";
      c.fillRect(18, 16, 44, 8);
    });
    return new MeshPhysicalMaterial({
      map,
      roughness: 0.35,
      emissive: new Color("#ffffff"),
      emissiveMap: map,
      emissiveIntensity: 0.85,
      side: DoubleSide,
    });
  });

/** Lines of text, too small to read. */
const print = () =>
  once("p-print", () => {
    const random = dice(41);
    const map = drawn(256, 384, (c) => {
      c.fillStyle = "#f6f1e6";
      c.fillRect(0, 0, 256, 384);
      c.fillStyle = "#6d675d";
      for (let y = 44; y < 340; y += 15) {
        if (random() < 0.12) continue;
        for (let x = 30, end = random() < 0.2 ? 130 : 222; x < end; ) {
          const w = Math.min(end - x, 9 + random() * 24);
          c.fillRect(x, y, w, 4);
          x += w + 6;
        }
      }
    });
    return new MeshPhysicalMaterial({ map, roughness: 0.95, side: DoubleSide });
  });

export const sphere = (r = 1) => once(`p-ball ${r}`, () => new SphereGeometry(r, 36, 26));
/** The upper half of a ball. */
export const dome = (r: number) => once(`p-dome ${r}`, () => new SphereGeometry(r, 36, 20, 0, Math.PI * 2, 0, Math.PI / 2));
export const disc = (bottom: number, top: number, high: number) => once(`p-disc ${bottom} ${top} ${high}`, () => new CylinderGeometry(top, bottom, high, 36));
/** A part of a circle, open at the bottom. */
export const arc = (wide: number, thick: number, angle: number) => once(`p-arc ${wide} ${thick} ${angle}`, () => new TorusGeometry(wide, thick, 10, 28, angle).rotateZ(-angle / 2 + Math.PI / 2));

/** A line drawn on a face. It follows the shape. */
export const lineOn = (key: string, face: Shape, points: Array<readonly [x: number, y: number]>, thick: number) =>
  once(`line ${key}`, () => new TubeGeometry(new CatmullRomCurve3(points.map(([x, y]) => new Vector3(x, y, frontOf(face, x, y) + thick * 0.25))), 36, thick, 8));
/** `low` is the height of its middle, and `up` how much higher its ends are. */
export const smileOn = (key: string, face: Shape, low: number, wide: number, up: number, thick: number) => lineOn(`smile ${key}`, face, [-1, -0.75, -0.4, 0, 0.4, 0.75, 1].map((k) => [k * wide, low + up * k * k] as const), thick);

/** 1 when the eyes are closed. Everyone blinks at another time, because their `t` is another one. */
export function blink(t: number): number {
  const since = t % 3.7;
  return since < 0.14 ? Math.sin((since / 0.14) * Math.PI) : 0;
}

// ---- What they are made of

const toward = (color: string, other: string, by: number) => new Color(color).lerp(new Color(other), by);
export const darker = (color: string, by = 0.3) => `#${toward(color, "#14161c", by).getHexString()}`;
export const lighter = (color: string, by = 0.3) => `#${toward(color, "#ffffff", by).getHexString()}`;

/** Red cheeks. */
export const blush = (color: string) => `#${toward(color, "#e0685c", 0.2).getHexString()}`;

const stuff = (key: string, make: () => ConstructorParameters<typeof MeshPhysicalMaterial>[0]) => once(`stuff ${key}`, () => new MeshPhysicalMaterial(make()));

const stitches = (): Texture =>
  once("stitches", () => {
    const random = dice(3);
    const t = drawn(256, 256, (c) => {
      const px = c.createImageData(256, 256);
      for (let i = 0; i < 65536; i++) {
        // Rows of small V's.
        const v = Math.abs(((i % 256) % 16) / 16 - 0.5) * 2;
        const row = Math.sin((Math.floor(i / 256) + v * 7) * (Math.PI / 5));
        px.data.fill(88 + row * 60 + (1 - Math.abs(v - 0.5) * 2) * 50 + (random() - 0.5) * 24, i * 4, i * 4 + 3);
        px.data[i * 4 + 3] = 255;
      }
      c.putImageData(px, 0, 0);
    }, false);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.repeat.set(6, 4);
    return t;
  });

/** Standing grain with pores, light enough to take the color of any wood. */
const grain = (): Texture =>
  once("p-grain", () => {
    const random = dice(12);
    const t = drawn(1024, 512, (c) => {
      c.fillStyle = "#f7f4f0";
      c.fillRect(0, 0, 1024, 512);
      for (let i = 0; i < 420; i++) {
        const x = random() * 1024;
        const bend = (random() - 0.5) * 60;
        c.strokeStyle = `rgba(${random() < 0.75 ? "96,60,30" : "255,255,255"},${0.03 + random() * 0.09})`;
        c.lineWidth = 0.6 + random() * 3;
        c.beginPath();
        c.moveTo(x, 0);
        c.bezierCurveTo(x + bend, 170, x - bend, 340, x + bend * 0.4, 512);
        c.stroke();
      }
      for (let i = 0; i < 1400; i++) {
        c.fillStyle = `rgba(110,70,35,${0.05 + random() * 0.14})`;
        c.fillRect(random() * 1024, random() * 512, 1.3, 5 + random() * 13);
      }
    });
    t.wrapS = t.wrapT = RepeatWrapping;
    return t;
  });

export const skin = (color: string) => stuff(`skin ${color}`, () => ({ color, roughness: 0.52, sheen: 0.5, sheenRoughness: 0.45, sheenColor: toward(color, "#ff8a66", 0.5) }));
export const hairy = (color: string) => stuff(`hair ${color}`, () => ({ color, roughness: 0.46, sheen: 0.4, sheenRoughness: 0.35, sheenColor: toward(color, "#ffffff", 0.5) }));
export const cloth = (color: string) => paint(color, "cloth");
export const knit = (color: string) => stuff(`knit ${color}`, () => ({ color, roughness: 1, bumpMap: stitches(), bumpScale: 1.6, sheen: 0.6, sheenRoughness: 0.6, sheenColor: toward(color, "#ffffff", 0.35) }));
export const vinyl = (color: string) => stuff(`vinyl ${color}`, () => ({ color, roughness: 0.42, clearcoat: 0.45, clearcoatRoughness: 0.32 }));
export const wood = (color: string) => stuff(`wood ${color}`, () => ({ color, map: grain(), roughness: 0.5, clearcoat: 0.12, clearcoatRoughness: 0.5 }));
export const lacquer = (color: string) => stuff(`lacquer ${color}`, () => ({ color, roughness: 0.34, clearcoat: 0.5, clearcoatRoughness: 0.22 }));
/** Lacquer with a picture painted on it. */
export const painted = (map: Texture) => stuff(`painted ${map.uuid}`, () => ({ map, roughness: 0.34, clearcoat: 0.5, clearcoatRoughness: 0.22 }));
export const brass = (color = "#cf9f49") => stuff(`brass ${color}`, () => ({ color, metalness: 0.85, roughness: 0.3, clearcoat: 0.45, clearcoatRoughness: 0.32 }));
/** Only its own light, like a lamp. */
export const lit = (color: string, strength: number) => stuff(`lit ${color} ${strength}`, () => ({ color: "#000000", emissive: color, emissiveIntensity: strength, roughness: 1 }));
/** The light in an eye. */
export const glint = () => stuff("glint", () => ({ color: "#ffffff", emissive: "#ffffff", emissiveIntensity: 0.8, roughness: 0.5 }));
