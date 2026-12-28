/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 力学の砂場の見本（Mech-Misskey で追加）。題は画面が key から出す

import { emptyDyn } from '@/utility/dyn-file.js';
import { dynRotation } from '@/utility/dyn-geometry.js';
import type { DynAnchor, DynBody, DynDoc, DynShape } from '@/utility/dyn-model.js';

type BodyOptions = Partial<Omit<DynBody, 'id' | 'shape'>>;

function body(id: string, shape: DynShape, x: number, y: number, rest: BodyOptions = {}): DynBody {
	return { id, shape, x, y, c: 1, s: 0, vx: 0, vy: 0, w: 0, m: 1, fixed: false, mu: 0.5, e: 0, color: 0, ...rest };
}

const circle = (r: number): DynShape => ({ kind: 'circle', r });
const box = (w: number, h: number): DynShape => ({ kind: 'box', w, h });
/** 画面に固定した点 */
const point = (x: number, y: number): DynAnchor => ({ body: null, x, y });
const on = (id: string, x = 0, y = 0): DynAnchor => ({ body: id, x, y });

/** 点 p から q まで届く細長い板（両端の中央の点が、物体の中の座標で (∓長さ/2, 0)） */
function link(id: string, p: [number, number], q: [number, number], h: number, rest: BodyOptions = {}): { body: DynBody; half: number } {
	const dx = q[0] - p[0];
	const dy = q[1] - p[1];
	const len = Math.sqrt(dx * dx + dy * dy);
	return { body: body(id, box(len, h), (p[0] + q[0]) / 2, (p[1] + q[1]) / 2, { c: dx / len, s: dy / len, ...rest }), half: len / 2 };
}

/** 周期 2π√(m/k) ≒ 1 s。つり合いの位置から 0.3 m 下げて放す */
function mass(): DynDoc {
	return {
		...emptyDyn(),
		bodies: [body('m', box(0.4, 0.3), 0, -1.545)],
		springs: [{ id: 'k', a: point(0, 0), b: on('m', 0, 0.15), k: 40, c: 0, L0: 0.85 }],
	};
}

/** 弱いばねでつないだ 2 つの質量。つり合いの位置は -0.6 と 1.1。片方だけ 0.4 m ずらすと、振れが 2 つの間を行き来する */
function coupled(): DynDoc {
	const shape = box(0.3, 0.3);
	return {
		...emptyDyn(),
		g: [0, 0],
		bodies: [body('m1', shape, -0.2, 0, { color: 0 }), body('m2', shape, 1.1, 0, { color: 1 })],
		springs: [
			{ id: 'k1', a: point(-1.5, 0), b: on('m1', -0.15), k: 40, c: 0, L0: 0.6 },
			{ id: 'k2', a: on('m1', 0.15), b: on('m2', -0.15), k: 6, c: 0, L0: 0.4 },
			{ id: 'k3', a: on('m2', 0.15), b: point(2, 0), k: 40, c: 0, L0: 0.6 },
		],
	};
}

/**
 * 同じ質量とばねを 2 組並べ、右だけに動吸振器（質量比 0.1）を付ける。
 * ばねとダンパは最適調整の式（ω 比 1/(1+μ)、ζ² = 3μ/(8(1+μ)³)）に近い値
 */
function absorber(): DynDoc {
	const main = box(0.6, 0.35);
	const y = -1.7;
	return {
		...emptyDyn(),
		bodies: [
			body('a', main, -0.6, y, { m: 2, color: 0 }),
			body('b', main, 0.6, y, { m: 2, color: 0 }),
			body('t', box(0.25, 0.15), 0.6, y - 1.0, { m: 0.2, color: 1 }),
		],
		springs: [
			{ id: 'k1', a: point(-0.6, 0), b: on('a', 0, 0.175), k: 80, c: 0, L0: 1 },
			{ id: 'k2', a: point(0.6, 0), b: on('b', 0, 0.175), k: 80, c: 0, L0: 1 },
			{ id: 'k3', a: on('b', 0, -0.175), b: on('t', 0, 0.075), k: 6.6, c: 0.39, L0: 0.4 },
		],
	};
}

function pendulum(): DynDoc {
	const [c1, s1] = dynRotation(2);
	const [c2, s2] = dynRotation(2.6);
	// 角度は真下から測る
	const x = s1;
	const y = -c1;
	return {
		...emptyDyn(),
		bodies: [body('m1', circle(0.1), x, y, { color: 0 }), body('m2', circle(0.1), x + s2, y - c2, { color: 1 })],
		rods: [{ id: 'r1', a: point(0, 0), b: on('m1'), L: 1 }, { id: 'r2', a: on('m1'), b: on('m2'), L: 1 }],
	};
}

/** 傾き 20°（tan 20° = 0.364）の斜面。摩擦係数は斜面が 0.5 で、組にした値は相乗平均の 0.5・0.316・0.1 */
function slope(): DynDoc {
	const [c, s] = dynRotation(-20 * Math.PI / 180);
	/** 斜面の表面に沿って u、表面から v だけ離れた点 */
	const at = (u: number, v: number): [number, number] => [c * u - s * v, s * u + c * v];
	const put = (id: string, shape: DynShape, u: number, v: number, mu: number, color: number): DynBody => {
		const [x, y] = at(u, v);
		return body(id, shape, x, y, { c, s, mu, color });
	};
	const [rx, ry] = at(0, -0.1);
	const floor = at(4, 0)[1];
	return {
		...emptyDyn(),
		bodies: [
			body('ramp', box(8, 0.2), rx, ry, { c, s, fixed: true, color: 7 }),
			body('floor', box(8, 0.2), at(4, 0)[0] + 3.9, floor - 0.1, { fixed: true, color: 7 }),
			body('wall', box(0.2, 1), at(4, 0)[0] + 7.8, floor + 0.5, { fixed: true, color: 7 }),
			put('stay', box(0.5, 0.3), -3.4, 0.15, 0.5, 0),
			put('slide', box(0.5, 0.3), -2.4, 0.15, 0.2, 1),
			put('slip', box(0.5, 0.3), -1.4, 0.15, 0.02, 2),
			put('ball', circle(0.18), -0.6, 0.18, 0.5, 3),
		],
	};
}

/** 球の間は 0.5 mm あける */
function cradle(): DynDoc {
	const r = 0.1;
	const pitch = 2 * r + 0.0005;
	const [c, s] = dynRotation(0.65);
	const spots = [0, 1, 2, 3, 4].map(i => (i - 2) * pitch);
	return {
		...emptyDyn(),
		bodies: spots.map((x, i) => body(`b${i}`, circle(r), i === 0 ? x - s : x, i === 0 ? -c : -1, { mu: 0, e: 1, color: i === 0 ? 1 : 0 })),
		rods: spots.map((x, i) => ({ id: `r${i}`, a: point(x, 0), b: on(`b${i}`), L: 1 })),
	};
}

/** 四節リンク（てこクランク機構）。クランク 0.5、連接棒 1.8、てこ 1.2、固定節 2 [m] */
function fourbar(): DynDoc {
	const crank: [number, number] = [0, 0.5];
	const base: [number, number] = [2, 0];
	// 連接棒とてこの交点（2 つの円の交点の上側）
	const dx = base[0] - crank[0];
	const dy = base[1] - crank[1];
	const d = Math.sqrt(dx * dx + dy * dy);
	const along = (1.8 * 1.8 - 1.2 * 1.2 + d * d) / (2 * d);
	const up = Math.sqrt(1.8 * 1.8 - along * along);
	const top: [number, number] = [crank[0] + (dx * along - dy * up) / d, crank[1] + (dy * along + dx * up) / d];
	const a = link('crank', [0, 0], crank, 0.08, { color: 1 });
	const b = link('rod', crank, top, 0.06, { color: 0 });
	const c = link('lever', base, top, 0.08, { color: 2 });
	return {
		...emptyDyn(),
		bodies: [a.body, b.body, c.body],
		pins: [
			{ id: 'p1', a: point(0, 0), b: on('crank', -a.half), motor: { w: 3, T: 100 } },
			{ id: 'p2', a: on('crank', a.half), b: on('rod', -b.half), motor: null },
			{ id: 'p3', a: on('rod', b.half), b: on('lever', c.half), motor: null },
			{ id: 'p4', a: point(...base), b: on('lever', -c.half), motor: null },
		],
	};
}

/** 前後の腕をばねとダンパで支え、車輪をモーターで回して、段差を越える */
function cart(): DynDoc {
	const x0 = -9;
	const side = (name: string, dir: number, color: number): Pick<DynDoc, 'bodies' | 'springs' | 'pins'> => {
		const arm = link(`arm${name}`, [x0 + dir * 0.2, 0.65], [x0 + dir * 0.75, 0.25], 0.06, { m: 1, color: 5 });
		return {
			bodies: [arm.body, body(`wheel${name}`, circle(0.25), x0 + dir * 0.75, 0.25, { m: 2, mu: 1, color })],
			springs: [{ id: `s${name}`, a: on('chassis', dir * 0.75, -0.15), b: on(`arm${name}`, arm.half), k: 1500, c: 60, L0: 0.52 }],
			pins: [
				{ id: `h${name}`, a: on('chassis', dir * 0.2, -0.2), b: on(`arm${name}`, -arm.half), motor: null },
				{ id: `w${name}`, a: on(`arm${name}`, arm.half), b: on(`wheel${name}`), motor: { w: -4, T: 15 } },
			],
		};
	};
	const rear = side('r', -1, 1);
	const front = side('f', 1, 1);
	const bump = (id: string, x: number, h: number): DynBody => body(id, { kind: 'poly', pts: [[-0.45, -h * 5 / 12], [0.45, -h * 5 / 12], [0.15, h * 7 / 12], [-0.15, h * 7 / 12]] }, x, h * 5 / 12, { fixed: true, mu: 1, color: 7 });
	return {
		...emptyDyn(),
		bodies: [
			body('ground', box(24, 0.4), 0, -0.2, { fixed: true, mu: 1, color: 7 }),
			body('stop', box(0.4, 1.5), 11.8, 0.75, { fixed: true, color: 7 }),
			bump('bump1', -5, 0.08),
			bump('bump2', -2, 0.12),
			bump('bump3', -0.9, 0.12),
			bump('bump4', 3, 0.16),
			body('chassis', box(1.9, 0.3), x0, 0.85, { m: 20, color: 0 }),
			...rear.bodies,
			...front.bodies,
		],
		springs: [...rear.springs, ...front.springs],
		pins: [...rear.pins, ...front.pins],
	};
}

export type DynSampleKey = 'mass' | 'coupled' | 'absorber' | 'pendulum' | 'slope' | 'cradle' | 'fourbar' | 'cart';

export const DYN_SAMPLES: { key: DynSampleKey; make(): DynDoc }[] = [
	{ key: 'mass', make: mass },
	{ key: 'coupled', make: coupled },
	{ key: 'absorber', make: absorber },
	{ key: 'pendulum', make: pendulum },
	{ key: 'slope', make: slope },
	{ key: 'cradle', make: cradle },
	{ key: 'fourbar', make: fourbar },
	{ key: 'cart', make: cart },
];
