/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 読んだ DXF（dxf.ts）のブロックを広げて、レイヤーと色ごとの線・弧・塗り・文字の並びにし、canvas に描く（Mech-Misskey で追加。mech.16）

import type { DxfContainer, DxfEntity, DxfInsert, DxfLayer, DxfModel, DxfText } from '@/utility/dxf.js';
import type { Affine, Bounds, Stepper } from '@/utility/drawing-file.js';
import type { PaintResult } from '@/utility/drawing-paint.js';
import type { DrawingTransform } from '@/utility/drawing-view.js';
import { PATH_MAX_ITEMS, PaintMeter } from '@/utility/drawing-paint.js';
import { DXF_MAX_ITEMS, DXF_MAX_LAYERS, DxfError, layerKey } from '@/utility/dxf.js';
import { textWidth } from '@/utility/dxf-text.js';
import { DrawingTimeoutError, IDENTITY, NumberList, emptyBounds, extendBounds, multiply, unionBounds } from '@/utility/drawing-file.js';

/** 配置（ブロックの参照を、行・列の配列も 1 つずつ数えたもの）の数の上限 */
export const DXF_MAX_INSERTS = 10000;
/** ブロックの入れ子の深さの上限 */
export const DXF_MAX_DEPTH = 8;
/** 一緒に描く組（レイヤーと色が同じもの）の数の上限 */
export const DXF_MAX_GROUPS = 10000;
/** 点や弧をいくつ写すごとに、また外形の計算でいくつ見るごとに、時計を見に戻るか */
const MEASURE_CHUNK = 4096;
/** 広げたあとの座標の大きさの上限 */
const MAX_PLACED_COORD = 1e13;

/** 白黒の色（背景に合わせて反転する、色番号 7） */
export const DXF_FOREGROUND = -1;

export type DxfCost = {
	/** 線分・弧・塗り・文字の数 */
	items: number;
	/** 配置の数 */
	inserts: number;
	/** 入れ子の深さ（参照が無ければ 0） */
	depth: number;
};

function shapeItems(e: Extract<DxfEntity, { kind: 'shape' }>): number {
	let n = e.lines.length / 4 + e.arcs.length / 8 + e.fills.length / 8;
	// 長い文字は、100 字ごとに 1 つと数える
	for (const t of e.texts) n += Math.ceil(t.text.length / 100);
	return n;
}

/**
 * 広げたあとの数を、広げずに数える。ブロックごとに 1 回だけ計算して覚え、参照の数を掛ける。
 * 循環と深すぎる入れ子は DxfError('depth')
 */
export function countDxf(model: DxfModel): DxfCost {
	const memo = new Map<DxfContainer, DxfCost>();
	const open = new Set<DxfContainer>();
	const visit = (c: DxfContainer, level: number): DxfCost => {
		const known = memo.get(c);
		if (known != null) {
			if (level + known.depth > DXF_MAX_DEPTH) throw new DxfError('depth');
			return known;
		}
		if (open.has(c) || level > DXF_MAX_DEPTH) throw new DxfError('depth');
		open.add(c);
		const cost: DxfCost = { items: 0, inserts: 0, depth: 0 };
		for (const e of c.entities) {
			if (e.kind === 'shape') {
				cost.items += shapeItems(e);
				continue;
			}
			const n = e.cols * e.rows;
			const block = model.blocks.get(layerKey(e.name));
			if (block == null) {
				cost.inserts += n;
				continue;
			}
			const child = visit(block, level + 1);
			cost.items += n * child.items;
			cost.inserts += n * (1 + child.inserts);
			cost.depth = Math.max(cost.depth, child.depth + 1);
		}
		open.delete(c);
		memo.set(c, cost);
		return cost;
	};
	return visit(model.model, 0);
}

/** 色番号（1〜255）の RGB。7 は DXF_FOREGROUND */
export function aciColor(index: number): number {
	const i = Math.abs(Math.trunc(index));
	if (i === 7 || i === 0 || i > 255) return DXF_FOREGROUND;
	if (i < 10) return [0, 0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0xff00ff, 0, 0x808080, 0xc0c0c0][i];
	if (i >= 250) return [0x333333, 0x505050, 0x696969, 0x828282, 0xbebebe, 0xffffff][i - 250];
	// 10〜249: 10 番ごとに色相が 15° 進み、1 の位で明るさ 5 段と淡さ 2 段が決まる
	const hue = (Math.floor(i / 10) - 1) * 15 / 60;
	const max = [255, 189, 129, 104, 79][Math.floor((i % 10) / 2)];
	const min = i % 2 === 1 ? max * 2 / 3 : 0;
	const f = (k: number) => {
		// 色相の 1 周を 6 とした位置 k からの離れ
		const d = Math.abs(((hue - k) % 6 + 9) % 6 - 3);
		return Math.floor(min + (max - min) * Math.min(1, Math.max(0, 2 - d)));
	};
	return (f(0) << 16) | (f(2) << 8) | f(4);
}

export type DxfGroup = {
	/** layers の番号 */
	layer: number;
	/** ブロックの参照が、凍結したレイヤーにあるとき、その layers の番号。無ければ −1 */
	gate: number;
	/** RGB か DXF_FOREGROUND */
	color: number;
	/** x0, y0, x1, y1 の並び。座標は origin を引いたもの */
	lines: Float64Array;
	/** cx, cy, ux, uy, vx, vy, t0, t1 の並び */
	arcs: Float64Array;
	/** 4 点の並び */
	fills: Float64Array;
	texts: DxfText[];
	bounds: Bounds;
	/** 文字を除いた外形（文字の幅は見積もりなので、寸法には使わない） */
	shapeBounds: Bounds;
};

export type DxfDrawing = {
	groups: DxfGroup[];
	layers: { name: string; color: number; visible: boolean; count: number }[];
	/** 座標から引いた点（全体の真ん中） */
	origin: [number, number];
	units: number | null;
	items: number;
	inserts: number;
	/** 描かなかった種類と、その数（多い順） */
	undrawn: [string, number][];
	bareDimensions: number;
	broken: number;
	/** 中身の無い参照の数 */
	missingBlocks: number;
	incomplete: boolean;
};

/** 作りかけの組。使わない配列は作らない */
type Draft = { layer: number; gate: number; color: number; lines?: NumberList; arcs?: NumberList; fills?: NumberList; texts: DxfText[] };

/** 楕円弧 c + u cos t + v sin t の、t0〜t1 の範囲の外形を b に足す */
function arcBounds(b: Bounds, a: ArrayLike<number>, i: number): void {
	const at = (t: number) => {
		const c = Math.cos(t);
		const s = Math.sin(t);
		extendBounds(b, a[i] + a[i + 2] * c + a[i + 4] * s, a[i + 1] + a[i + 3] * c + a[i + 5] * s);
	};
	const t0 = a[i + 6];
	const t1 = a[i + 7];
	at(t0);
	at(t1);
	// 端のほかに外形になりうるのは、x か y の傾きが 0 になる 4 点
	for (const t of [Math.atan2(a[i + 4], a[i + 2]), Math.atan2(a[i + 5], a[i + 3])]) {
		for (const k of [t, t + Math.PI]) {
			const d = ((k - t0) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
			if (t0 + d < t1) at(k);
		}
	}
}

function textBounds(b: Bounds, t: DxfText): void {
	const w = t.fit ?? textWidth(t.text);
	const x0 = t.align === 'left' ? 0 : t.align === 'right' ? -w : -w / 2;
	for (const u of [x0, x0 + w]) {
		for (const v of [-0.25, 1]) extendBounds(b, t.x + t.ex[0] * u + t.ey[0] * v, t.y + t.ex[1] * u + t.ey[1] * v);
	}
}

/** ブロックを広げる。上限を超えるものは、広げる前に DxfError */
export function* placeDxf(model: DxfModel): Stepper<DxfDrawing> {
	const cost = countDxf(model);
	if (cost.inserts > DXF_MAX_INSERTS) throw new DxfError('inserts');
	if (cost.items > DXF_MAX_ITEMS) throw new DxfError('items');

	const layers: (DxfDrawing['layers'][number] & { frozen: boolean })[] = [];
	const layerIndex = new Map<string, number>();
	const drafts = new Map<string, Draft>();
	const undrawn = new Map<string, number>();
	const seen = new Set<DxfContainer>();
	let bareDimensions = 0;
	let broken = 0;
	let missingBlocks = 0;
	let steps = 0;
	/** 写した点と弧の数 */
	let copied = 0;

	const layerOf = (name: string): number => {
		const key = layerKey(name);
		const known = layerIndex.get(key);
		if (known != null) return known;
		if (layers.length >= DXF_MAX_LAYERS) throw new DxfError('layers');
		const def: DxfLayer | undefined = model.layers.get(key);
		layers.push({
			name: (def?.name ?? name).slice(0, 255),
			color: def == null ? DXF_FOREGROUND : def.rgb ?? aciColor(def.color),
			visible: def == null || !(def.off || def.frozen),
			frozen: def?.frozen ?? false,
			count: 0,
		});
		layerIndex.set(key, layers.length - 1);
		return layers.length - 1;
	};

	const draftOf = (layer: number, gate: number, color: number): Draft => {
		const key = `${layer}|${gate}|${color}`;
		let d = drafts.get(key);
		if (d == null) {
			if (drafts.size >= DXF_MAX_GROUPS) throw new DxfError('groups');
			d = { layer, gate, color, texts: [] };
			drafts.set(key, d);
		}
		return d;
	};

	/** parent は、いまのブロックを参照している側のレイヤーと色（モデル空間では null） */
	type Parent = { layer: number; color: number; gate: number } | null;

	function resolve(e: DxfEntity, parent: Parent): { layer: number; color: number } {
		// ブロックの中のレイヤー 0 は、参照した側のレイヤーになる
		const layer = parent != null && layerKey(e.layer) === '0' ? parent.layer : layerOf(e.layer);
		const color = e.rgb ?? (e.color === 256 ? layers[layer].color : e.color === 0 ? parent?.color ?? DXF_FOREGROUND : aciColor(e.color));
		return { layer, color };
	}

	function* walk(c: DxfContainer, m: Affine, parent: Parent): Generator<number, void, boolean> {
		if (!seen.has(c)) {
			seen.add(c);
			for (const [k, n] of c.undrawn) undrawn.set(k, (undrawn.get(k) ?? 0) + n);
			bareDimensions += c.bareDimensions;
			broken += c.broken;
		}
		for (const e of c.entities) {
			if (++steps % 256 === 0 && (yield 0.8 + 0.2 * Math.min(1, steps / 60000))) throw new DrawingTimeoutError();
			const { layer, color } = resolve(e, parent);
			if (e.kind === 'insert') {
				yield* placeInsert(e, m, { layer, color, gate: parent != null && parent.gate >= 0 ? parent.gate : layers[layer].frozen ? layer : -1 });
				continue;
			}
			const d = draftOf(layer, parent?.gate ?? -1, color);
			layers[layer].count += shapeItems(e);
			const px = (x: number, y: number) => m[0] * x + m[2] * y + m[4];
			const py = (x: number, y: number) => m[1] * x + m[3] * y + m[5];
			const vx = (x: number, y: number) => m[0] * x + m[2] * y;
			const vy = (x: number, y: number) => m[1] * x + m[3] * y;
			const place = function* (to: NumberList, a: number[]): Generator<number, void, boolean> {
				for (let i = 0; i < a.length; i += 2) {
					to.push(px(a[i], a[i + 1]), py(a[i], a[i + 1]));
					if (++copied % MEASURE_CHUNK === 0 && (yield 0.8)) throw new DrawingTimeoutError();
				}
			};
			if (e.lines.length > 0) yield* place(d.lines ??= new NumberList(), e.lines);
			if (e.fills.length > 0) yield* place(d.fills ??= new NumberList(), e.fills);
			if (e.arcs.length > 0) d.arcs ??= new NumberList();
			for (let i = 0; i < e.arcs.length; i += 8) {
				if (++copied % MEASURE_CHUNK === 0 && (yield 0.8)) throw new DrawingTimeoutError();
				const a = e.arcs;
				d.arcs?.push(
					px(a[i], a[i + 1]), py(a[i], a[i + 1]),
					vx(a[i + 2], a[i + 3]), vy(a[i + 2], a[i + 3]),
					vx(a[i + 4], a[i + 5]), vy(a[i + 4], a[i + 5]),
					a[i + 6], a[i + 7],
				);
			}
			for (const t of e.texts) {
				d.texts.push({ ...t, x: px(t.x, t.y), y: py(t.x, t.y), ex: [vx(...t.ex), vy(...t.ex)], ey: [vx(...t.ey), vy(...t.ey)] });
			}
		}
	}

	function* placeInsert(e: DxfInsert, m: Affine, parent: NonNullable<Parent>): Generator<number, void, boolean> {
		const block = model.blocks.get(layerKey(e.name));
		if (block == null) {
			missingBlocks++;
			return;
		}
		for (let r = 0; r < e.rows; r++) {
			for (let c = 0; c < e.cols; c++) {
				if (++steps % 256 === 0 && (yield 0.9)) throw new DrawingTimeoutError();
				const at: Affine = [e.m[0], e.m[1], e.m[2], e.m[3], e.m[4] + e.col[0] * c + e.row[0] * r, e.m[5] + e.col[1] * c + e.row[1] * r];
				yield* walk(block, multiply(m, multiply(at, [1, 0, 0, 1, -block.base[0], -block.base[1]])), parent);
			}
		}
	}

	yield* walk(model.model, IDENTITY, null);

	const none = new Float64Array(0);
	const groups: DxfGroup[] = [];
	for (const [key, d] of drafts) {
		drafts.delete(key);
		groups.push({
			layer: d.layer, gate: d.gate, color: d.color,
			lines: d.lines?.toArray() ?? none, arcs: d.arcs?.toArray() ?? none, fills: d.fills?.toArray() ?? none, texts: d.texts,
			bounds: emptyBounds(), shapeBounds: emptyBounds(),
		});
	}
	let work = 0;

	function* rest(): Generator<number, void, boolean> {
		work = 0;
		if (yield 0.99) throw new DrawingTimeoutError();
	}

	/** 組の外形を計算し直す */
	function* measure(g: DxfGroup): Generator<number, void, boolean> {
		const b = emptyBounds();
		for (let i = 0; i < g.lines.length; i += 2) extendBounds(b, g.lines[i], g.lines[i + 1]);
		for (let i = 0; i < g.fills.length; i += 2) extendBounds(b, g.fills[i], g.fills[i + 1]);
		for (let i = 0; i < g.arcs.length; i += 8) {
			arcBounds(b, g.arcs, i);
			if (++work > MEASURE_CHUNK) yield* rest();
		}
		g.shapeBounds = { ...b };
		for (const t of g.texts) {
			textBounds(b, t);
			work += 1 + t.text.length / 8;
			if (work > MEASURE_CHUNK) yield* rest();
		}
		g.bounds = b;
		work += (g.lines.length + g.fills.length) / 8;
		if (work > MEASURE_CHUNK) yield* rest();
	}

	for (const g of groups) yield* measure(g);
	const all = unionBounds(groups.map(g => g.bounds));
	if (cost.items === 0 || all.minX > all.maxX) throw new DxfError('empty');
	if (!(Math.max(Math.abs(all.minX), Math.abs(all.maxX), Math.abs(all.minY), Math.abs(all.maxY)) <= MAX_PLACED_COORD)) throw new DxfError('coord');

	// 原点から遠い図は、描くときの桁落ちを避けるため、真ん中を引いておく
	const ox = (all.minX + all.maxX) / 2;
	const oy = (all.minY + all.maxY) / 2;
	for (const g of groups) {
		for (const a of [g.lines, g.fills]) {
			for (let i = 0; i < a.length; i += 2) {
				a[i] -= ox;
				a[i + 1] -= oy;
			}
		}
		for (let i = 0; i < g.arcs.length; i += 8) {
			g.arcs[i] -= ox;
			g.arcs[i + 1] -= oy;
		}
		for (const t of g.texts) {
			t.x -= ox;
			t.y -= oy;
		}
		yield* measure(g);
	}
	return {
		groups,
		layers: layers.map(l => ({ name: l.name, color: l.color, visible: l.visible, count: l.count })),
		origin: [ox, oy],
		units: model.units,
		items: cost.items,
		inserts: cost.inserts,
		undrawn: [...undrawn].sort((a, b) => b[1] - a[1]),
		bareDimensions, broken, missingBlocks,
		incomplete: model.incomplete,
	};
}

/** $INSUNITS の単位の記号。単位なし・知らない番号は null */
export function dxfUnit(units: number | null): string | null {
	return [null, 'in', 'ft', 'mi', 'mm', 'cm', 'm', 'km', 'µin', 'mil', 'yd', 'Å', 'nm', 'µm', 'dm', 'dam', 'hm', 'Gm', 'au', 'ly', 'pc', 'ft', 'in', 'yd', 'mi'][units ?? 0] ?? null;
}

export function isGroupVisible(g: DxfGroup, visible: readonly boolean[]): boolean {
	return visible[g.layer] && (g.gate < 0 || visible[g.gate]);
}

/** 見えているレイヤーの外形（1 つも無ければ null）。texts が false なら文字を除く */
export function visibleBounds(d: DxfDrawing, visible: readonly boolean[], texts = true): Bounds | null {
	const b = unionBounds(d.groups.filter(g => isGroupVisible(g, visible)).map(g => texts ? g.bounds : g.shapeBounds));
	return b.minX > b.maxX ? null : b;
}

// ---- 描く ----

/** 1 回に描く、弧を分けた線分の数の目安。超えたら粗くする */
const ARC_BUDGET = 1000000;
/** 弧を折れ線にするときの、ずれの上限 [px] */
const ARC_TOLERANCE = 0.2;
/** 画面の外の座標は、この距離 [px] で切る（canvas は大きすぎる座標を正しく描けない） */
const CLIP_MARGIN = 100;

type LineSink = Pick<CanvasRenderingContext2D, 'moveTo' | 'lineTo'>;

/** 線分を画面の範囲（と余白）で切って足す。前の線分の続きなら moveTo を省く */
export class LineClipper {
	private lx = NaN;
	private ly = NaN;
	public emitted = 0;

	constructor(private ctx: LineSink, private width: number, private height: number) {}

	public break(): void {
		this.lx = NaN;
	}

	public line(x0: number, y0: number, x1: number, y1: number): void {
		let t0 = 0;
		let t1 = 1;
		const dx = x1 - x0;
		const dy = y1 - y0;
		const loX = -CLIP_MARGIN;
		const loY = -CLIP_MARGIN;
		const hiX = this.width + CLIP_MARGIN;
		const hiY = this.height + CLIP_MARGIN;
		if (x0 < loX || x0 > hiX || y0 < loY || y0 > hiY || x1 < loX || x1 > hiX || y1 < loY || y1 > hiY) {
			if ((x0 < loX && x1 < loX) || (x0 > hiX && x1 > hiX) || (y0 < loY && y1 < loY) || (y0 > hiY && y1 > hiY)) return;
			// Liang–Barsky の方法
			const cut = (p: number, q: number): boolean => {
				if (p === 0) return q >= 0;
				const r = q / p;
				if (p < 0) t0 = Math.max(t0, r);
				else t1 = Math.min(t1, r);
				return t0 <= t1;
			};
			if (!cut(-dx, x0 - loX) || !cut(dx, hiX - x0) || !cut(-dy, y0 - loY) || !cut(dy, hiY - y0)) return;
		}
		const ax = x0 + dx * t0;
		const ay = y0 + dy * t0;
		let bx = x0 + dx * t1;
		const by = y0 + dy * t1;
		// 長さの無い線分も、点として見えるようにする
		if (Math.abs(bx - ax) < 0.01 && Math.abs(by - ay) < 0.01) bx = ax + 0.5;
		if (ax !== this.lx || ay !== this.ly) this.ctx.moveTo(ax, ay);
		this.ctx.lineTo(bx, by);
		this.lx = bx;
		this.ly = by;
		this.emitted++;
	}
}

/** 楕円弧を折れ線にして足す。画面に掛かる所だけを、ずれが ARC_TOLERANCE より小さくなるまで分ける */
export function strokeArc(clip: LineClipper, t: DrawingTransform, a: ArrayLike<number>, i: number, tolerance = ARC_TOLERANCE): void {
	const cx = t.ox + a[i] * t.scale;
	const cy = t.oy - a[i + 1] * t.scale;
	const ux = a[i + 2] * t.scale;
	const uy = -a[i + 3] * t.scale;
	const vx = a[i + 4] * t.scale;
	const vy = -a[i + 5] * t.scale;
	const r = Math.hypot(ux, uy, vx, vy);
	const t0 = a[i + 6];
	const t1 = a[i + 7];
	if (cx + r < 0 || cx - r > t.width || cy + r < 0 || cy - r > t.height) return;
	const px = (s: number) => cx + ux * Math.cos(s) + vx * Math.sin(s);
	const py = (s: number) => cy + uy * Math.cos(s) + vy * Math.sin(s);
	const split = (s0: number, x0: number, y0: number, s1: number, x1: number, y1: number, depth: number): void => {
		const d = s1 - s0;
		// 弦からのずれは、大きくても r (1 − cos(d/2))
		const sag = r * (1 - Math.cos(d / 2));
		if (sag <= tolerance || depth === 0) {
			clip.line(x0, y0, x1, y1);
			return;
		}
		if (Math.max(x0, x1) + sag < 0 || Math.min(x0, x1) - sag > t.width || Math.max(y0, y1) + sag < 0 || Math.min(y0, y1) - sag > t.height) return;
		const m = (s0 + s1) / 2;
		const mx = px(m);
		const my = py(m);
		split(s0, x0, y0, m, mx, my, depth - 1);
		split(m, mx, my, s1, x1, y1, depth - 1);
	};
	const n = Math.max(1, Math.ceil((t1 - t0) / (Math.PI / 2) - 1e-9));
	for (let k = 0; k < n; k++) {
		const s0 = t0 + (t1 - t0) * k / n;
		const s1 = t0 + (t1 - t0) * (k + 1) / n;
		split(s0, px(s0), py(s0), s1, px(s1), py(s1), 24);
	}
}

/** 文字の大きさ（em）に対する、大文字の高さ */
const CAP_HEIGHT = 0.72;
/** 字を測って描くときの、もとの大きさ [px] */
const TEXT_PX = 40;

function paintText(ctx: CanvasRenderingContext2D, t: DrawingTransform, s: DxfText): boolean {
	const x = t.ox + s.x * t.scale;
	const y = t.oy - s.y * t.scale;
	const h = Math.hypot(...s.ey) * t.scale;
	const em = Math.hypot(...s.ex) * t.scale;
	const w = (s.fit ?? textWidth(s.text)) * em;
	if (x + w + h < 0 || x - w - h > t.width || y + w + h < 0 || y - w - h > t.height) return false;
	// 読めない大きさの字は、線で代える
	if (h < 2 || h > 1e5 || em > 1e5) {
		if (h > 1e5 || em > 1e5) return false;
		const k = s.align === 'left' ? 0 : s.align === 'right' ? -1 : -0.5;
		const wx = w / (em || 1) * s.ex[0] * t.scale;
		const wy = -w / (em || 1) * s.ex[1] * t.scale;
		ctx.globalAlpha = 0.5;
		ctx.beginPath();
		ctx.moveTo(x + wx * k, y + wy * k);
		ctx.lineTo(x + wx * (k + 1), y + wy * (k + 1));
		ctx.stroke();
		ctx.globalAlpha = 1;
		return true;
	}
	ctx.save();
	const k = t.scale / (TEXT_PX * CAP_HEIGHT);
	ctx.transform(s.ex[0] * k, -s.ex[1] * k, -s.ey[0] * k, s.ey[1] * k, x, y);
	ctx.textAlign = s.align;
	if (s.fit != null) {
		const natural = ctx.measureText(s.text).width / (TEXT_PX * CAP_HEIGHT);
		if (natural > 0) ctx.scale(s.fit / natural, 1);
	}
	ctx.fillText(s.text, 0, 0);
	ctx.restore();
	return true;
}

/**
 * 見えているレイヤーを少しずつ描く。色は colorOf が決める（背景と合うように直したもの）。
 * 区切るたびに ctx に描き終えさせてから yield し、true を受け取ったら、そこまでで終わる
 */
export function* paintDxf(ctx: CanvasRenderingContext2D, t: DrawingTransform, d: DxfDrawing, visible: readonly boolean[], colorOf: (color: number) => string): Stepper<PaintResult> {
	const clip = new LineClipper(ctx, t.width, t.height);
	const meter = new PaintMeter(ctx);
	const stopped: PaintResult = { complete: false, skipped: 0 };
	const itemsOf = (g: DxfGroup) => g.lines.length / 4 + g.arcs.length / 8 + g.fills.length / 8 + g.texts.length;
	const shown = d.groups.filter(g => isGroupVisible(g, visible)
		&& t.ox + g.bounds.maxX * t.scale >= 0 && t.ox + g.bounds.minX * t.scale <= t.width
		&& t.oy - g.bounds.minY * t.scale >= 0 && t.oy - g.bounds.maxY * t.scale <= t.height);
	const total = Math.max(1, shown.reduce((n, g) => n + itemsOf(g), 0));
	let seen = 0;
	ctx.lineWidth = 1.2;
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';
	ctx.textBaseline = 'alphabetic';
	ctx.font = `${TEXT_PX}px sans-serif`;
	for (const g of shown) {
		const color = colorOf(g.color);
		ctx.strokeStyle = color;
		ctx.fillStyle = color;
		for (let i = 0; i < g.fills.length;) {
			ctx.beginPath();
			let quads = 0;
			for (; i < g.fills.length && quads < PATH_MAX_ITEMS; i += 8) {
				const x = (k: number) => t.ox + g.fills[i + k * 2] * t.scale;
				const y = (k: number) => t.oy - g.fills[i + k * 2 + 1] * t.scale;
				seen++;
				if (Math.max(x(0), x(1), x(2), x(3)) < 0 || Math.min(x(0), x(1), x(2), x(3)) > t.width || Math.max(y(0), y(1), y(2), y(3)) < 0 || Math.min(y(0), y(1), y(2), y(3)) > t.height) continue;
				ctx.moveTo(x(0), y(0));
				for (let k = 1; k < 4; k++) ctx.lineTo(x(k), y(k));
				ctx.closePath();
				quads++;
			}
			if (quads > 0) ctx.fill();
			if (meter.isFull(quads * 5, quads > 0 ? 1 : 0, 1) && (yield seen / total)) return stopped;
		}
		if (g.lines.length > 0 || g.arcs.length > 0) {
			ctx.beginPath();
			clip.break();
			const a = g.lines;
			let from = clip.emitted;
			// 重なりの多い大きなパスは引くのが遅いので、小さく分ける
			const flush = (): boolean => {
				const n = clip.emitted - from;
				if (n < PATH_MAX_ITEMS) return meter.isFull(0, 0, 1);
				from = clip.emitted;
				ctx.stroke();
				ctx.beginPath();
				clip.break();
				return meter.isFull(n, 1);
			};
			for (let i = 0; i < a.length; i += 4) {
				clip.line(t.ox + a[i] * t.scale, t.oy - a[i + 1] * t.scale, t.ox + a[i + 2] * t.scale, t.oy - a[i + 3] * t.scale);
				seen++;
				if (flush() && (yield seen / total)) return stopped;
			}
			for (let i = 0; i < g.arcs.length; i += 8) {
				strokeArc(clip, t, g.arcs, i, clip.emitted > ARC_BUDGET ? 5 : ARC_TOLERANCE);
				seen++;
				if (flush() && (yield seen / total)) return stopped;
			}
			ctx.stroke();
			if (meter.isFull(clip.emitted - from, 1) && (yield seen / total)) return stopped;
		}
		for (const s of g.texts) {
			seen++;
			if (meter.isFull(0, 0, paintText(ctx, t, s) ? 20 + s.text.length : 1) && (yield seen / total)) return stopped;
		}
	}
	return { complete: true, skipped: 0 };
}
