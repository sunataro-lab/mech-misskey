/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 落書きの強度試験（/mech-sketch。Mech-Misskey で追加）: 描いた輪郭・穴・持つ所・押す所を、2 次元 CAE のモデル（cae-model.ts）にする。
// 板の座標（y は下）のまま持ち、モデルにするときに mm と上向きの y に直す。解くのは今の CAE で、ここでは形を整えるだけ

import { CAE_LIMITS, CAE_MATERIALS, checkGeometry, finalizeModel, normalizeOrientation } from '@/utility/cae-model.js';
import type { CaeGeometry, CaeModel, CaeTarget } from '@/utility/cae-model.js';
import { BOARD_H, BOARD_W, clampToBoard, dropNear, ringArea, segmentDistance } from '@/utility/sketch.js';
import type { Pt } from '@/utility/sketch.js';

/** 持つ所・押す所を付けられるもの（辺か穴） */
export type PartTarget = Extract<CaeTarget, { kind: 'edge' | 'hole' }>;

export type Part = {
	/** 輪郭（板の座標。最後の点と最初の点がつながる）。まだ描いていなければ空 */
	outline: Pt[];
	holes: { x: number; y: number; r: number }[];
	holds: PartTarget[];
	pushes: PartTarget[];
};

export const PUSH_DIRS = ['normal', 'down', 'up', 'left', 'right'] as const;
export type PushDir = typeof PUSH_DIRS[number];

export const SKETCH_MATERIALS = ['abs', 'al', 'steel', 'ti'] as const;
export type SketchMaterial = typeof SKETCH_MATERIALS[number];
/** 板の図の幅に当たる実際の長さ [mm] */
export const SKETCH_SIZES = [50, 100, 300] as const;
/** 板の厚さ [mm] */
export const SKETCH_THICKNESSES = [2, 5, 10] as const;

export type PartSettings = {
	dir: PushDir;
	material: SketchMaterial;
	size: typeof SKETCH_SIZES[number];
	thickness: typeof SKETCH_THICKNESSES[number];
};

export const DEFAULT_SETTINGS: PartSettings = { dir: 'normal', material: 'abs', size: 100, thickness: 5 };

/** 押す力の合計 [N]。色の分布は力の大きさによらない（線形の計算）ので、選ばせない */
export const PUSH_FORCE = 100;

/** 穴の半径の範囲（板の座標） */
export const HOLE_MIN = 3;
export const HOLE_MAX = 60;
export const HOLE_DEFAULT = 8;

/** なぞった所から、この距離（板の座標）までの辺と穴に付ける */
export const TRACE_REACH = 12;

/** 三角形の面積がこれより小さい角は、手のぶれとみなして落とす（板の座標の 2 乗） */
const CORNER_AREA = 1.2;
/** 輪郭の辺の長さの下限（板の座標） */
const EDGE_MIN = 1;
/** 終わりが始まりを行き過ぎて交わったときに、切り落としてよい長さの割合（線の両端から） */
const OVERSHOOT = 0.25;

export function emptyPart(): Part {
	return { outline: [], holes: [], holds: [], pushes: [] };
}

function crossing(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
	const rx = b[0] - a[0];
	const ry = b[1] - a[1];
	const sx = d[0] - c[0];
	const sy = d[1] - c[1];
	const den = rx * sy - ry * sx;
	if (den === 0) return null;
	const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den;
	const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
	return t > 0 && t < 1 && u > 0 && u < 1 ? [a[0] + t * rx, a[1] + t * ry] : null;
}

/** 指で輪を閉じると、終わりが始まりの線をまたぐことが多い。両端の近くで交わっていたら、はみ出した先を切り落とす */
function trimOvershoot(line: Pt[]): Pt[] {
	const n = line.length;
	const reach = Math.floor(n * OVERSHOOT);
	for (let i = 0; i < reach; i++) {
		for (let j = n - 2; j >= n - 1 - reach && j > i + 1; j--) {
			const p = crossing(line[i], line[i + 1], line[j], line[j + 1]);
			if (p != null) return [p, ...line.slice(i + 1, j + 1)];
		}
	}
	return line;
}

/** 閉じた輪郭の角を減らす（Visvalingam–Whyatt 法: いちばん小さい三角形を作る角から落とす） */
export function simplifyRing(ring: readonly Pt[], max: number, minArea: number): Pt[] {
	const q = ring.map((p): Pt => [p[0], p[1]]);
	const area = (i: number): number => {
		const a = q[(i + q.length - 1) % q.length];
		const b = q[i];
		const c = q[(i + 1) % q.length];
		return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
	};
	while (q.length > 3) {
		let best = Infinity;
		let at = 0;
		for (let i = 0; i < q.length; i++) {
			const v = area(i);
			if (v < best) {
				best = v;
				at = i;
			}
		}
		if (q.length <= max && best >= minArea) break;
		q.splice(at, 1);
	}
	return q;
}

/** 描いた線を閉じて輪郭にする。形にならなければ null */
export function outlineFromStroke(raw: readonly Pt[]): Pt[] | null {
	const line = trimOvershoot(dropNear(raw.map(clampToBoard), EDGE_MIN));
	const ring = simplifyRing(line, CAE_LIMITS.outlineVertices, CORNER_AREA).map(([x, y]): Pt => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
	const out = ring.filter(([x, y], i) => {
		const [px, py] = ring[(i + ring.length - 1) % ring.length];
		return Math.hypot(x - px, y - py) >= EDGE_MIN;
	});
	return out.length >= 3 && Math.abs(ringArea(out)) >= 25 ? out : null;
}

export function sameTarget(a: PartTarget, b: PartTarget): boolean {
	return a.kind === b.kind && a.i === b.i;
}

/** 点から、辺の線・穴の縁までの距離 */
function distanceTo(part: Part, t: PartTarget, [x, y]: Pt): number {
	if (t.kind === 'hole') {
		const h = part.holes[t.i];
		// 穴の中を押したときも、その穴を選んだとみなす
		return Math.max(0, Math.hypot(x - h.x, y - h.y) - h.r);
	}
	const a = part.outline[t.i];
	const b = part.outline[(t.i + 1) % part.outline.length];
	return segmentDistance(x, y, a[0], a[1], b[0], b[1]);
}

/** なぞった線の近くの辺と穴（なぞった点ごとに、いちばん近いもの） */
export function traceTargets(part: Part, trace: readonly Pt[]): PartTarget[] {
	const all: PartTarget[] = [
		...part.holes.map((_, i): PartTarget => ({ kind: 'hole', i })),
		...part.outline.map((_, i): PartTarget => ({ kind: 'edge', i })),
	];
	const hit: PartTarget[] = [];
	const look = (p: Pt) => {
		let best = TRACE_REACH;
		let found: PartTarget | null = null;
		for (const t of all) {
			const d = distanceTo(part, t, p);
			if (d < best) {
				best = d;
				found = t;
			}
		}
		if (found != null && !hit.some(h => sameTarget(h, found))) hit.push(found);
	};
	trace.forEach((p, i) => {
		if (i === 0) {
			look(p);
			return;
		}
		// 速く動かすと点がとぶので、間も見る
		const q = trace[i - 1];
		const n = Math.max(1, Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / 2));
		for (let k = 1; k <= n; k++) look([q[0] + (p[0] - q[0]) * k / n, q[1] + (p[1] - q[1]) * k / n]);
	});
	return hit;
}

function targetLength(part: Part, t: PartTarget): number {
	if (t.kind === 'hole') return 2 * Math.PI * part.holes[t.i].r;
	const a = part.outline[t.i];
	const b = part.outline[(t.i + 1) % part.outline.length];
	return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/**
 * 持つ所か押す所を足す。同じ所がもう一方にあれば、そちらからは外す。
 * 上限（CAE の支えと荷重の数）を超えたら、長いものから残して dropped に落とした数を返す
 */
export function addTargets(part: Part, which: 'holds' | 'pushes', targets: readonly PartTarget[]): { part: Part; dropped: number } {
	const other = which === 'holds' ? 'pushes' : 'holds';
	const limit = which === 'holds' ? CAE_LIMITS.supports : CAE_LIMITS.loads;
	const merged = [...part[which], ...targets.filter(t => !part[which].some(h => sameTarget(h, t)))];
	const kept = merged.length <= limit ? merged : [...merged].sort((a, b) => targetLength(part, b) - targetLength(part, a)).slice(0, limit);
	return {
		part: { ...part, [which]: kept, [other]: part[other].filter(t => !kept.some(h => sameTarget(h, t))) },
		dropped: merged.length - kept.length,
	};
}

/** なぞった所の、穴・持つ所・押す所を消す */
export function eraseAt(part: Part, trace: readonly Pt[]): Part {
	const hit = traceTargets(part, trace);
	const gone = new Set(hit.filter(t => t.kind === 'hole').map(t => t.i));
	// 持つ所か押す所になっている穴は、先にその印だけを消す
	for (const t of [...part.holds, ...part.pushes]) if (t.kind === 'hole') gone.delete(t.i);
	const shift = (list: PartTarget[]): PartTarget[] => list
		.filter(t => !hit.some(h => sameTarget(h, t)))
		.map(t => t.kind === 'hole' ? { kind: 'hole', i: t.i - [...gone].filter(g => g < t.i).length } : t);
	return {
		outline: part.outline,
		holes: part.holes.filter((_, i) => !gone.has(i)),
		holds: shift(part.holds),
		pushes: shift(part.pushes),
	};
}

/** 押した点に穴があればその番号、無ければ −1 */
export function holeAt(part: Part, [x, y]: Pt): number {
	return part.holes.findIndex(h => Math.hypot(x - h.x, y - h.y) <= Math.max(h.r, 5));
}

/** 穴を置く、または大きさを変える。from から to までの長さが半径になる（ほとんど動かさなければ、新しい穴は初めの大きさ） */
export function putHole(part: Part, from: Pt, to: Pt): Part {
	const at = holeAt(part, from);
	const c = at >= 0 ? [part.holes[at].x, part.holes[at].y] : from;
	const moved = Math.hypot(to[0] - from[0], to[1] - from[1]) >= HOLE_MIN;
	if (!moved && at >= 0) return part;
	const r = moved ? Math.max(HOLE_MIN, Math.min(HOLE_MAX, Math.hypot(to[0] - c[0], to[1] - c[1]))) : HOLE_DEFAULT;
	const hole = { x: Math.round(c[0] * 10) / 10, y: Math.round(c[1] * 10) / 10, r: Math.round(r * 10) / 10 };
	if (at >= 0) return { ...part, holes: part.holes.map((h, i) => i === at ? hole : h) };
	if (part.holes.length >= CAE_LIMITS.holes) return part;
	return { ...part, holes: [...part.holes, hole] };
}

export type PartProblem = 'empty' | 'noHold' | 'noPush' | Exclude<CaeGeometry, 'ok'>;

/** CAE のモデルにする。板の左下を原点にし、辺の押す力は長さで分ける */
export function partModel(part: Part, s: PartSettings): CaeModel {
	const k = s.size / BOARD_W;
	const mm = (v: number): number => Math.round(v * k * 1000) / 1000;
	const bare: CaeModel = normalizeOrientation({
		type: 'mech-cae',
		version: 1,
		outline: part.outline.map(([x, y]) => [mm(x), mm(BOARD_H - y)]),
		holes: part.holes.map(h => ({ x: mm(h.x), y: mm(BOARD_H - h.y), r: mm(h.r) })),
		supports: part.holds.map(target => ({ target, fix: 'xy' })),
		loads: part.pushes.map(target => ({ target, fx: 0, fy: 0 })),
		material: { ...CAE_MATERIALS[s.material] },
		thickness: s.thickness,
		plane: 'stress',
		dT: 0,
		meshSize: null,
	});
	const size = ({ kind, i }: CaeTarget): number => {
		if (kind === 'hole') return 2 * Math.PI * bare.holes[i].r;
		const a = bare.outline[i];
		const b = bare.outline[(i + 1) % bare.outline.length];
		return Math.hypot(b[0] - a[0], b[1] - a[1]);
	};
	const total = bare.loads.reduce((sum, l) => sum + size(l.target), 0);
	bare.loads = bare.loads.map(({ target }) => {
		const f = total > 0 ? PUSH_FORCE * size(target) / total : 0;
		// 穴の縁を一様に押しても合力は 0 なので、「面を押す」でも穴は下へ押す
		const dir = s.dir === 'normal' && target.kind === 'hole' ? 'down' : s.dir;
		let ux = 0;
		let uy = 0;
		switch (dir) {
			case 'normal': {
				// 外形は反時計回りなので、進む向きの左が中
				const a = bare.outline[target.i];
				const b = bare.outline[(target.i + 1) % bare.outline.length];
				const len = size(target);
				ux = len > 0 ? -(b[1] - a[1]) / len : 0;
				uy = len > 0 ? (b[0] - a[0]) / len : 0;
				break;
			}
			case 'down': uy = -1; break;
			case 'up': uy = 1; break;
			case 'left': ux = -1; break;
			case 'right': ux = 1; break;
		}
		// 0 に −1 を掛けた −0 は、ファイルにすると 0 になって同じでなくなる
		return { target, fx: f * ux + 0, fy: f * uy + 0 };
	});
	return finalizeModel(bare);
}

/** 解けない理由。無ければ null */
export function partProblem(part: Part, s: PartSettings): PartProblem | null {
	if (part.outline.length === 0) return 'empty';
	const g = checkGeometry(partModel(part, s));
	if (g !== 'ok') return g;
	if (part.holds.length === 0) return 'noHold';
	if (part.pushes.length === 0) return 'noPush';
	return null;
}

/** 色の上限にする応力。とがった角の 1 点だけが赤くならないよう、節点の大きいほうから 2 % を除いた値 */
export function colorTop(mises: ArrayLike<number>): number {
	const v = Float64Array.from(mises).sort();
	return v.length > 0 ? v[Math.min(v.length - 1, Math.floor(0.98 * v.length))] : 0;
}
