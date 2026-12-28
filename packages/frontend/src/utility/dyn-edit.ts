/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 力学の砂場（/mech-dynamics。Mech-Misskey で追加）の編集の操作。どれも元の DynDoc を変えず、新しいものを返す
// （元に戻す履歴に、そのまま積めるように）。ここは止まっているときだけ使うので、三角関数を使ってよい

import { dynAngle, dynRotation, isConvexCcw, polygonProps, shapeArea, shapeContains, shapePoints, shapeRadius } from '@/utility/dyn-geometry.js';
import { DYN_LIMITS } from '@/utility/dyn-model.js';
import type { DynAnchor, DynBody, DynDoc, DynForce, DynPin, DynRod, DynShape, DynSpring, Vec } from '@/utility/dyn-model.js';

export type DynItemKind = 'body' | 'spring' | 'rod' | 'pin' | 'force';
export type DynRef = { kind: DynItemKind; id: string };
export type DynEnd = 'a' | 'b';
/** 位置と向き */
export type DynPose = { x: number; y: number; c: number; s: number };
export type DynEditProblem =
	/** 数の上限 */
	| 'tooMany'
	/** 値が範囲の外 */
	| 'range'
	/** 多角形が凸でない */
	| 'concave'
	/** 両端が同じ物体か、どちらも動かない */
	| 'sameEnds'
	/** 物体の上でない所を指した */
	| 'needBody'
	/** ピンの輪になっていて、1 つだけ回せない */
	| 'loop';
export type DynEdit = { ok: true; doc: DynDoc; ref: DynRef | null } | { ok: false; reason: DynEditProblem };

const LISTS = { body: 'bodies', spring: 'springs', rod: 'rods', pin: 'pins', force: 'forces' } as const;

const done = (doc: DynDoc, ref: DynRef | null): DynEdit => ({ ok: true, doc, ref });
const fail = (reason: DynEditProblem): DynEdit => ({ ok: false, reason });
const inside = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo && v <= hi;
const clamp = (v: number, lim: number) => Math.max(-lim, Math.min(lim, v));
const clampCoord = (v: number) => clamp(v, DYN_LIMITS.coord);

//#region 座標

/** 物体の中の座標 → 画面の座標 [m] */
export function toWorld(p: DynPose, x: number, y: number): Vec {
	return [p.x + p.c * x - p.s * y, p.y + p.s * x + p.c * y];
}

/** 画面の座標 [m] → 物体の中の座標 */
export function toLocal(p: DynPose, x: number, y: number): Vec {
	const dx = x - p.x;
	const dy = y - p.y;
	return [p.c * dx + p.s * dy, -p.s * dx + p.c * dy];
}

/** 向き [°]。−180 より大きく 180 以下 */
export function angleOf(p: { c: number; s: number }): number {
	const deg = dynAngle(p.c, p.s) * 180 / Math.PI;
	return deg <= -180 ? 180 : deg;
}

/** 90° の倍数は、ちょうどの 0・±1 にする */
export function rotationOf(deg: number): { c: number; s: number } {
	const turn = ((deg % 360) + 360) % 360;
	if (turn % 90 === 0) return [{ c: 1, s: 0 }, { c: 0, s: 1 }, { c: -1, s: 0 }, { c: 0, s: -1 }][turn / 90];
	const [c, r] = dynRotation(turn * Math.PI / 180);
	return { c, s: r };
}

export function findBody(doc: DynDoc, id: string | null): DynBody | null {
	return id == null ? null : doc.bodies.find(b => b.id === id) ?? null;
}

/** 取り付けた点の、画面の座標 */
export function anchorWorld(doc: DynDoc, a: { body: string | null; x: number; y: number }): Vec {
	const b = findBody(doc, a.body);
	return b == null ? [a.x, a.y] : toWorld(b, a.x, a.y);
}

/** 点が物体の中か。margin [m] だけ外側も含める */
export function containsPoint(b: DynBody, x: number, y: number, margin = 0): boolean {
	return shapeContains(b.shape, ...toLocal(b, x, y), margin);
}

//#endregion

//#region 指した所

/** 点の下の物体。動くものを先に、その中では小さいものを先に */
export function bodiesAt(doc: DynDoc, x: number, y: number, margin = 0): DynBody[] {
	return doc.bodies
		.filter(b => containsPoint(b, x, y, margin))
		.sort((a, b) => (a.fixed === b.fixed ? shapeArea(a.shape) - shapeArea(b.shape) : a.fixed ? 1 : -1));
}

function segmentDistance(x: number, y: number, p: Vec, q: Vec): number {
	const dx = q[0] - p[0];
	const dy = q[1] - p[1];
	const t = Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / (dx * dx + dy * dy || 1)));
	return Math.hypot(x - p[0] - t * dx, y - p[1] - t * dy);
}

export function findItem(doc: DynDoc, ref: DynRef): DynBody | DynSpring | DynRod | DynPin | DynForce | null {
	return (doc[LISTS[ref.kind]] as { id: string }[]).find(i => i.id === ref.id) as DynBody | undefined ?? null;
}

/**
 * 指した所にあるもの。小さいピン → 力 → 動く物体 → ばね・棒 → 固定の物体の順。
 * tip は、力の矢印の先（描く長さが画面の倍率で変わるので、呼ぶ側から渡す）
 */
export function hitTest(doc: DynDoc, x: number, y: number, tol: number, tip?: (f: DynForce) => Vec): DynRef | null {
	const nearest = <T extends { id: string }>(kind: DynItemKind, items: readonly T[], dist: (i: T) => number): DynRef | null => {
		let best: DynRef | null = null;
		let bestD = tol;
		for (const i of items) {
			const d = dist(i);
			if (d <= bestD) {
				best = { kind, id: i.id };
				bestD = d;
			}
		}
		return best;
	};
	const pin = nearest('pin', doc.pins, p => {
		const [px, py] = anchorWorld(doc, p.a);
		return Math.hypot(x - px, y - py);
	});
	if (pin != null) return pin;
	const force = nearest('force', doc.forces, f => {
		const p = anchorWorld(doc, f);
		return segmentDistance(x, y, p, tip?.(f) ?? p) * 1.5;
	});
	if (force != null) return force;
	const body = bodiesAt(doc, x, y).at(0);
	if (body != null && !body.fixed) return { kind: 'body', id: body.id };
	const link = (l: DynSpring | DynRod) => segmentDistance(x, y, anchorWorld(doc, l.a), anchorWorld(doc, l.b));
	const spring = nearest('spring', doc.springs, link);
	const rod = nearest('rod', doc.rods, link);
	if (spring != null || rod != null) return spring ?? rod;
	const near = body ?? bodiesAt(doc, x, y, tol).at(0);
	return near == null ? null : { kind: 'body', id: near.id };
}

/** 選んだばね・棒の端の、近いほう（どちらも離れていれば null） */
export function hitEnd(doc: DynDoc, ref: DynRef, x: number, y: number, tol: number): DynEnd | null {
	if (ref.kind !== 'spring' && ref.kind !== 'rod') return null;
	const l = findItem(doc, ref) as DynSpring | DynRod | null;
	if (l == null) return null;
	const [da, db] = [l.a, l.b].map(e => {
		const [px, py] = anchorWorld(doc, e);
		return Math.hypot(x - px, y - py);
	});
	if (Math.min(da, db) > tol) return null;
	return da < db ? 'a' : 'b';
}

/** 方眼に合わせる（割り算の端数を残さない） */
export function snap(v: number, grid: number): number {
	return Number((Math.round(v / grid) * grid).toPrecision(12));
}

/**
 * 取り付ける点を吸い付かせる: 近くの、すでに取り付けた点・物体の重心・辺の真ん中と角 → 方眼
 */
export function snapAnchor(doc: DynDoc, x: number, y: number, tol: number, grid: number): Vec {
	const points: Vec[] = [];
	for (const l of [...doc.springs, ...doc.rods]) points.push(anchorWorld(doc, l.a), anchorWorld(doc, l.b));
	for (const p of doc.pins) points.push(anchorWorld(doc, p.a));
	for (const b of doc.bodies) {
		points.push([b.x, b.y]);
		const v = shapePoints(b.shape);
		v?.forEach((p, i) => {
			const q = v[(i + 1) % v.length];
			points.push(toWorld(b, p[0], p[1]), toWorld(b, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2));
		});
	}
	let best: Vec | null = null;
	let bestD = tol;
	for (const p of points) {
		const d = Math.hypot(p[0] - x, p[1] - y);
		if (d < bestD) {
			best = p;
			bestD = d;
		}
	}
	return best ?? [clampCoord(snap(x, grid)), clampCoord(snap(y, grid))];
}

/** 物体の上なら物体に、何も無ければ地面に固定した点 */
export function makeAnchor(doc: DynDoc, x: number, y: number): DynAnchor {
	return anchorOn(bodiesAt(doc, x, y, EDGE).at(0) ?? null, x, y);
}

/** 辺の上の点が、割り算の端数で外に出ないように */
const EDGE = 1e-9;

function anchorOn(b: DynBody | null, x: number, y: number): DynAnchor {
	if (b == null) return { body: null, x, y };
	const [lx, ly] = toLocal(b, x, y);
	return { body: b.id, x: tidy(lx), y: tidy(ly) };
}

/** 引き算で出る 1e-17 などを 0 にする */
function tidy(v: number): number {
	return Math.abs(v) < 1e-12 ? 0 : v;
}

//#endregion

//#region 置く

/** 使っていない番号の名前（b1・s3 など。種類が違っても同じ名前は使えない） */
export function newDynId(doc: DynDoc, kind: DynItemKind): string {
	const used = new Set(Object.values(LISTS).flatMap(key => doc[key].map((i: { id: string }) => i.id)));
	for (let n = 1; ; n++) {
		const id = `${kind[0]}${n}`;
		if (!used.has(id)) return id;
	}
}

/** 次に置く物体の色（いちばん使っていない色のうち、番号の小さいもの） */
function nextColor(doc: DynDoc): number {
	const count = Array.from({ length: 8 }, (_, i) => doc.bodies.filter(b => b.color === i).length);
	return count.indexOf(Math.min(...count));
}

export type DynNewBody = { m: number; fixed: boolean };

export function addBody(doc: DynDoc, shape: DynShape, x: number, y: number, opts: DynNewBody): DynEdit {
	if (doc.bodies.length >= DYN_LIMITS.bodies) return fail('tooMany');
	if (!shapeOk(shape) || !inside(opts.m, ...DYN_LIMITS.mass)) return fail('range');
	const id = newDynId(doc, 'body');
	const body: DynBody = {
		id, shape, x: clampCoord(x), y: clampCoord(y), c: 1, s: 0, vx: 0, vy: 0, w: 0,
		m: opts.m, fixed: opts.fixed, mu: 0.3, e: 0.2, color: nextColor(doc),
	};
	return done({ ...doc, bodies: [...doc.bodies, body] }, { kind: 'body', id });
}

function shapeOk(shape: DynShape): boolean {
	const [lo, hi] = DYN_LIMITS.size;
	if (shape.kind === 'circle') return inside(shape.r, lo, hi);
	if (shape.kind === 'box') return inside(shape.w, lo, hi) && inside(shape.h, lo, hi);
	// 細すぎる形・小さすぎる形は、慣性モーメントと当たり判定が荒れる
	return shape.pts.length >= 3 && shape.pts.length <= DYN_LIMITS.vertices && shapeRadius(shape) <= hi && shapeArea(shape) >= lo * lo;
}

/**
 * 順に置いた点から、凸で反時計回りの多角形を作る（重なった点と、辺の途中の点は除く）。
 * 凸でない・交わっている・つぶれているときは null
 */
export function convexPolygon(points: readonly Vec[]): { pts: Vec[]; x: number; y: number } | null {
	const size = Math.max(0, ...points.map(p => Math.hypot(p[0] - points[0][0], p[1] - points[0][1])));
	const near = Math.max(1e-6 * size, 1e-3);
	let pts = points.filter((p, i) => {
		const q = points[(i + 1) % points.length];
		return Math.hypot(p[0] - q[0], p[1] - q[1]) > near;
	});
	pts = pts.filter((p, i) => {
		const o = pts[(i + pts.length - 1) % pts.length];
		const q = pts[(i + 1) % pts.length];
		const [ex, ey, fx, fy] = [p[0] - o[0], p[1] - o[1], q[0] - p[0], q[1] - p[1]];
		return Math.abs(ex * fy - ey * fx) > 1e-5 * Math.hypot(ex, ey) * Math.hypot(fx, fy);
	});
	if (pts.length < 3) return null;
	if (polygonProps(pts).area < 0) pts.reverse();
	if (!isConvexCcw(pts)) return null;
	const { x, y } = polygonProps(pts);
	return { pts: pts.map(p => [p[0] - x, p[1] - y]), x, y };
}

export function addPolygon(doc: DynDoc, points: readonly Vec[], opts: DynNewBody): DynEdit {
	const poly = convexPolygon(points);
	if (poly == null) return fail('concave');
	return addBody(doc, { kind: 'poly', pts: poly.pts }, poly.x, poly.y, opts);
}

const moves = (doc: DynDoc, a: DynAnchor) => findBody(doc, a.body)?.fixed === false;

/** 両端を決める。同じ物体どうしと、どちらも動かないものは断る */
function ends(doc: DynDoc, p: Vec, q: Vec): { a: DynAnchor; b: DynAnchor; length: number } | null {
	const a = makeAnchor(doc, p[0], p[1]);
	const b = makeAnchor(doc, q[0], q[1]);
	if (a.body === b.body || !moves(doc, a) && !moves(doc, b)) return null;
	return { a, b, length: Math.hypot(p[0] - q[0], p[1] - q[1]) };
}

export function addSpring(doc: DynDoc, p: Vec, q: Vec, opts: { k: number; c: number }): DynEdit {
	if (doc.springs.length >= DYN_LIMITS.springs) return fail('tooMany');
	const e = ends(doc, p, q);
	if (e == null) return fail('sameEnds');
	if (!inside(e.length, ...DYN_LIMITS.length)) return fail('range');
	const id = newDynId(doc, 'spring');
	return done({ ...doc, springs: [...doc.springs, { id, a: e.a, b: e.b, k: opts.k, c: opts.c, L0: tidyLength(e.length) }] }, { kind: 'spring', id });
}

/** 0.30000000000000004 のような端数を落とす。棒の長さには使わない（置いた点の距離とずれるため） */
function tidyLength(v: number): number {
	return Number(v.toPrecision(12));
}

/** これより短い棒は作れない（向きが決まらないため） */
export const DYN_ROD_MIN = 0.001;

export function addRod(doc: DynDoc, p: Vec, q: Vec): DynEdit {
	if (doc.rods.length + doc.pins.length >= DYN_LIMITS.joints) return fail('tooMany');
	const e = ends(doc, p, q);
	if (e == null) return fail('sameEnds');
	if (!inside(e.length, DYN_ROD_MIN, DYN_LIMITS.length[1])) return fail('range');
	const id = newDynId(doc, 'rod');
	return done({ ...doc, rods: [...doc.rods, { id, a: e.a, b: e.b, L: e.length }] }, { kind: 'rod', id });
}

/** ピン。物体が 2 つ重なっていればその 2 つを、1 つなら地面とつなぐ */
export function addPin(doc: DynDoc, p: Vec): DynEdit {
	if (doc.rods.length + doc.pins.length >= DYN_LIMITS.joints) return fail('tooMany');
	const under = bodiesAt(doc, p[0], p[1], EDGE).slice(0, 2);
	if (under.length === 0) return fail('needBody');
	if (under.every(b => b.fixed)) return fail('sameEnds');
	const b = under[0];
	const a = under.at(1) ?? null;
	const id = newDynId(doc, 'pin');
	return done({ ...doc, pins: [...doc.pins, { id, a: anchorOn(a, p[0], p[1]), b: anchorOn(b, p[0], p[1]), motor: null }] }, { kind: 'pin', id });
}

/** 力。置いたときは右向き 10 N */
export function addForce(doc: DynDoc, p: Vec): DynEdit {
	if (doc.forces.length >= DYN_LIMITS.forces) return fail('tooMany');
	const b = bodiesAt(doc, p[0], p[1], EDGE).find(i => !i.fixed);
	if (b == null) return fail('needBody');
	const id = newDynId(doc, 'force');
	const [x, y] = toLocal(b, p[0], p[1]);
	return done({ ...doc, forces: [...doc.forces, { id, body: b.id, x: tidy(x), y: tidy(y), fx: 10, fy: 0, follow: false }] }, { kind: 'force', id });
}

//#endregion

//#region 消す・動かす・回す

/** 消す。物体を消すと、つながるばね・棒・ピン・力も消える */
export function removeItem(doc: DynDoc, ref: DynRef): DynDoc {
	if (ref.kind !== 'body') {
		const key = LISTS[ref.kind];
		return { ...doc, [key]: (doc[key] as { id: string }[]).filter(i => i.id !== ref.id) };
	}
	const free = (l: { a: DynAnchor; b: DynAnchor }) => l.a.body !== ref.id && l.b.body !== ref.id;
	return {
		...doc,
		bodies: doc.bodies.filter(b => b.id !== ref.id),
		springs: doc.springs.filter(free),
		rods: doc.rods.filter(free),
		pins: doc.pins.filter(free),
		forces: doc.forces.filter(f => f.body !== ref.id),
	};
}

/** ピンでつながった物体のまとまり（start から、without を通らずに届くもの）。地面につながるかも返す */
function pinGroup(doc: DynDoc, start: string, without: string | null = null): { ids: Set<string>; grounded: boolean } {
	const ids = new Set([start]);
	let grounded = findBody(doc, start)?.fixed ?? false;
	for (let changed = true; changed;) {
		changed = false;
		for (const p of doc.pins) {
			const [a, b] = [p.a.body, p.b.body];
			if (a === without && a != null || b === without && b != null) continue;
			const hasA = a != null && ids.has(a);
			const hasB = b != null && ids.has(b);
			if (!hasA && !hasB) continue;
			if (a == null || b == null) {
				grounded = true;
			} else if (hasA !== hasB) {
				ids.add(hasA ? b : a);
				if (findBody(doc, hasA ? b : a)?.fixed) grounded = true;
				changed = true;
			}
		}
	}
	return { ids, grounded };
}

/** 動いた物体につながる棒の長さを、いまの距離に合わせる */
function fitRods(doc: DynDoc, moved: ReadonlySet<string>): DynDoc {
	if (!doc.rods.some(r => moved.has(r.a.body ?? '') || moved.has(r.b.body ?? ''))) return doc;
	return { ...doc, rods: doc.rods.map(r => {
		if (!moved.has(r.a.body ?? '') && !moved.has(r.b.body ?? '')) return r;
		const [p, q] = [anchorWorld(doc, r.a), anchorWorld(doc, r.b)];
		return { ...r, L: Math.min(DYN_LIMITS.length[1], Math.max(DYN_ROD_MIN, Math.hypot(p[0] - q[0], p[1] - q[1]))) };
	}) };
}

/** 物体を動かす。ピンでつながった物体と、そのピンの地面の側も一緒に動く。範囲の外には出さない */
export function moveBody(doc: DynDoc, id: string, dx: number, dy: number): DynDoc {
	if (findBody(doc, id) == null) return doc;
	const { ids } = pinGroup(doc, id);
	const lim = DYN_LIMITS.coord;
	const points = doc.bodies.filter(b => ids.has(b.id)).map((b): Vec => [b.x, b.y]);
	for (const p of doc.pins) {
		if (p.a.body == null && ids.has(p.b.body ?? '')) points.push([p.a.x, p.a.y]);
		if (p.b.body == null && ids.has(p.a.body ?? '')) points.push([p.b.x, p.b.y]);
	}
	for (const [x, y] of points) {
		dx = Math.max(-lim - x, Math.min(lim - x, dx));
		dy = Math.max(-lim - y, Math.min(lim - y, dy));
	}
	const slide = (a: DynAnchor, other: DynAnchor): DynAnchor => a.body == null && ids.has(other.body ?? '') ? { body: null, x: a.x + dx, y: a.y + dy } : a;
	return fitRods({
		...doc,
		bodies: doc.bodies.map(b => ids.has(b.id) ? { ...b, x: b.x + dx, y: b.y + dy } : b),
		pins: doc.pins.map(p => ({ ...p, a: slide(p.a, p.b), b: slide(p.b, p.a) })),
	}, ids);
}

/** ピンの位置を動かす（つなぐ物体は変えない） */
export function movePin(doc: DynDoc, id: string, x: number, y: number): DynDoc {
	const at: Vec = [clampCoord(x), clampCoord(y)];
	return { ...doc, pins: doc.pins.map(p => p.id === id ? { ...p, a: anchorOn(findBody(doc, p.a.body), ...at), b: anchorOn(findBody(doc, p.b.body), ...at) } : p) };
}

/** 力のかかる点を動かす（かかる物体は変えない） */
export function moveForce(doc: DynDoc, id: string, x: number, y: number): DynDoc {
	return { ...doc, forces: doc.forces.map(f => {
		const b = f.id === id ? findBody(doc, f.body) : null;
		if (b == null) return f;
		const [lx, ly] = toLocal(b, x, y);
		const lim = DYN_LIMITS.size[1];
		return { ...f, x: clamp(tidy(lx), lim), y: clamp(tidy(ly), lim) };
	}) };
}

/** ばね・棒の端を付け替える。棒の長さは、いまの距離に合わせる。ばねの自然長は変えない */
export function moveEnd(doc: DynDoc, ref: DynRef, end: DynEnd, x: number, y: number): DynEdit {
	const item = findItem(doc, ref) as DynSpring | DynRod | null;
	if (item == null || (ref.kind !== 'spring' && ref.kind !== 'rod')) return fail('range');
	const next = makeAnchor(doc, clampCoord(x), clampCoord(y));
	const other = end === 'a' ? item.b : item.a;
	if (next.body === other.body || !moves(doc, next) && !moves(doc, other)) return fail('sameEnds');
	const [ox, oy] = anchorWorld(doc, other);
	const length = Math.hypot(x - ox, y - oy);
	if (!inside(length, ref.kind === 'rod' ? DYN_ROD_MIN : DYN_LIMITS.length[0], DYN_LIMITS.length[1])) return fail('range');
	if (ref.kind === 'spring') return done({ ...doc, springs: doc.springs.map(s => s.id === ref.id ? { ...s, [end]: next } : s) }, ref);
	return done({ ...doc, rods: doc.rods.map(r => r.id === ref.id ? { ...r, [end]: next, L: length } : r) }, ref);
}

/** 選んだものを (dx, dy) だけ動かす（ドラッグとキーボードの両方から）。ばね・棒は、端を end で指す */
export function moveItem(doc: DynDoc, ref: DynRef, dx: number, dy: number, end: DynEnd | null = null): DynEdit {
	const item = findItem(doc, ref);
	if (item == null) return fail('range');
	if (ref.kind === 'body') return done(moveBody(doc, ref.id, dx, dy), ref);
	if (ref.kind === 'pin') {
		const [x, y] = anchorWorld(doc, (item as DynPin).a);
		return done(movePin(doc, ref.id, x + dx, y + dy), ref);
	}
	if (ref.kind === 'force') {
		const [x, y] = anchorWorld(doc, item as DynForce);
		return done(moveForce(doc, ref.id, x + dx, y + dy), ref);
	}
	if (end == null) return done(doc, ref);
	const [x, y] = anchorWorld(doc, (item as DynSpring)[end]);
	return moveEnd(doc, ref, end, x + dx, y + dy);
}

/**
 * 物体を deg [°] の向きにする。ピンでつながっていれば、地面につながる側のピンを中心に回し、
 * その先につながる物体は、ピンが離れないように位置だけ動かす。輪になっていれば回せない
 */
export function rotateBody(doc: DynDoc, id: string, deg: number): DynEdit {
	const body = findBody(doc, id);
	if (body == null || !Number.isFinite(deg)) return fail('range');
	const rot = rotationOf(deg);
	type Side = { pin: DynPin; local: DynAnchor; ids: Set<string>; grounded: boolean };
	const sides: Side[] = [];
	for (const pin of doc.pins) {
		const mine = pin.b.body === id ? pin.b : pin.a.body === id ? pin.a : null;
		if (mine == null) continue;
		const far = (mine === pin.b ? pin.a : pin.b).body;
		const group = far == null ? { ids: new Set<string>(), grounded: true } : pinGroup(doc, far, id);
		// 2 つのピンの先が同じまとまりなら、輪
		if (sides.some(s => [...group.ids].some(i => s.ids.has(i)))) return fail('loop');
		sides.push({ pin, local: mine, ...group });
	}
	const held = sides.filter(s => s.grounded);
	if (held.length > 1 || held.length === 1 && body.fixed) return fail('loop');
	const pivot = held.length === 1 ? held[0].local : { x: 0, y: 0 };
	const [px, py] = toWorld(body, pivot.x, pivot.y);
	const turned: DynBody = { ...body, ...rot, x: px - (rot.c * pivot.x - rot.s * pivot.y), y: py - (rot.s * pivot.x + rot.c * pivot.y) };
	const shift = new Map<string, Vec>();
	for (const s of sides) {
		if (s.grounded) continue;
		const from = toWorld(body, s.local.x, s.local.y);
		const to = toWorld(turned, s.local.x, s.local.y);
		for (const i of s.ids) shift.set(i, [to[0] - from[0], to[1] - from[1]]);
	}
	const bodies = doc.bodies.map(b => {
		if (b.id === id) return turned;
		const d = shift.get(b.id);
		return d == null ? b : { ...b, x: b.x + d[0], y: b.y + d[1] };
	});
	if (bodies.some(b => Math.abs(b.x) > DYN_LIMITS.coord || Math.abs(b.y) > DYN_LIMITS.coord)) return fail('range');
	return done(fitRods({ ...doc, bodies }, new Set([id, ...shift.keys()])), { kind: 'body', id });
}

//#endregion

//#region 値

type BodyValue = 'vx' | 'vy' | 'w' | 'm' | 'mu' | 'e';
const BODY_RANGE: Record<BodyValue, readonly [number, number]> = {
	vx: [-DYN_LIMITS.speed, DYN_LIMITS.speed],
	vy: [-DYN_LIMITS.speed, DYN_LIMITS.speed],
	w: [-DYN_LIMITS.spin, DYN_LIMITS.spin],
	m: DYN_LIMITS.mass,
	mu: [0, DYN_LIMITS.mu],
	e: [0, 1],
};

function patch<T extends { id: string }>(list: readonly T[], id: string, p: Partial<T>): T[] {
	return list.map(i => i.id === id ? { ...i, ...p } : i);
}

export function setBodyValue(doc: DynDoc, id: string, key: BodyValue, v: number): DynEdit {
	if (!inside(v, ...BODY_RANGE[key])) return fail('range');
	return done({ ...doc, bodies: patch(doc.bodies, id, { [key]: v }) }, { kind: 'body', id });
}

/** 位置を数で決める（つながった物体も一緒に動く） */
export function setBodyPosition(doc: DynDoc, id: string, x: number, y: number): DynEdit {
	const b = findBody(doc, id);
	const lim = DYN_LIMITS.coord;
	if (b == null || !inside(x, -lim, lim) || !inside(y, -lim, lim)) return fail('range');
	return done(moveBody(doc, id, x - b.x, y - b.y), { kind: 'body', id });
}

export function setBodyFixed(doc: DynDoc, id: string, fixed: boolean): DynDoc {
	return { ...doc, bodies: patch(doc.bodies, id, { fixed }) };
}

export function setBodyColor(doc: DynDoc, id: string, color: number): DynDoc {
	return { ...doc, bodies: patch(doc.bodies, id, { color }) };
}

export function setBodySize(doc: DynDoc, id: string, key: 'r' | 'w' | 'h', v: number): DynEdit {
	const b = findBody(doc, id);
	if (b == null || !(key in b.shape)) return fail('range');
	const shape = { ...b.shape, [key]: v } as DynShape;
	if (!shapeOk(shape)) return fail('range');
	return done({ ...doc, bodies: patch(doc.bodies, id, { shape }) }, { kind: 'body', id });
}

export function setSpringValue(doc: DynDoc, id: string, key: 'k' | 'c' | 'L0', v: number): DynEdit {
	const range = key === 'L0' ? DYN_LIMITS.length : [0, DYN_LIMITS[key]] as const;
	if (!inside(v, range[0], range[1])) return fail('range');
	return done({ ...doc, springs: patch(doc.springs, id, { [key]: v }) }, { kind: 'spring', id });
}

/** ばね・棒の、いまの長さ */
export function linkLength(doc: DynDoc, l: { a: DynAnchor; b: DynAnchor }): number {
	const [p, q] = [anchorWorld(doc, l.a), anchorWorld(doc, l.b)];
	return Math.hypot(p[0] - q[0], p[1] - q[1]);
}

/** 自然長を、いまの長さにする */
export function relaxSpring(doc: DynDoc, id: string): DynEdit {
	const s = doc.springs.find(i => i.id === id);
	return s == null ? fail('range') : setSpringValue(doc, id, 'L0', tidyLength(linkLength(doc, s)));
}

const RPM = 2 * Math.PI / 60;
export const toRpm = (w: number): number => w / RPM;

/** モーター。回転数 [rpm] とトルク [N·m]。null なら外す */
export function setPinMotor(doc: DynDoc, id: string, motor: { rpm: number; T: number } | null): DynEdit {
	const before = doc.pins.find(p => p.id === id);
	if (before == null) return fail('range');
	if (motor == null) return done({ ...doc, pins: patch(doc.pins, id, { motor: null }) }, { kind: 'pin', id });
	const w = motor.rpm * RPM;
	if (!inside(w, -DYN_LIMITS.motorSpeed, DYN_LIMITS.motorSpeed) || !inside(motor.T, 0, DYN_LIMITS.torque)) return fail('range');
	if (before.motor == null && doc.pins.filter(p => p.motor != null).length >= DYN_LIMITS.motors) return fail('tooMany');
	return done({ ...doc, pins: patch(doc.pins, id, { motor: { w, T: motor.T } }) }, { kind: 'pin', id });
}

/** 力の大きさ [N] と向き [°]。0 にすると向きが残らないので断る（要らなければ消す） */
export function setForce(doc: DynDoc, id: string, size: number, deg: number): DynEdit {
	if (!(size > 0) || !inside(size, 0, DYN_LIMITS.force) || !Number.isFinite(deg)) return fail('range');
	const r = rotationOf(deg);
	return done({ ...doc, forces: patch(doc.forces, id, { fx: size * r.c, fy: size * r.s }) }, { kind: 'force', id });
}

export function setForceFollow(doc: DynDoc, id: string, follow: boolean): DynDoc {
	return { ...doc, forces: patch(doc.forces, id, { follow }) };
}

export function setGravity(doc: DynDoc, gx: number, gy: number): DynEdit {
	const lim = DYN_LIMITS.gravity;
	if (!inside(gx, -lim, lim) || !inside(gy, -lim, lim)) return fail('range');
	return done({ ...doc, g: [gx, gy] }, null);
}

//#endregion

export function isEmptyDyn(doc: DynDoc): boolean {
	return doc.bodies.length === 0 && doc.springs.length === 0 && doc.rods.length === 0 && doc.pins.length === 0 && doc.forces.length === 0;
}
