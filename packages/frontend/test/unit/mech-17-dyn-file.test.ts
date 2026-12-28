/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 力学の砂場のファイル（dyn-file.ts）・形の計算（dyn-geometry.ts）・当たり判定（dyn-collide.ts）・見本（dyn-samples.ts）

import { describe, expect, test } from 'vitest';
import type { DynBody, DynDoc, DynShape, Vec } from '@/utility/dyn-model.js';
import { DYN_LIMITS } from '@/utility/dyn-model.js';
import { DYN_FILE_BYTES, emptyDyn, parseDyn, serializeDyn, validateDyn } from '@/utility/dyn-file.js';
import { dynAngle, dynRotation, isConvexCcw, makePolygon, polygonProps, shapeArea, shapeContains, shapeHalfThickness, shapeInertia, shapePoints, shapeRadius } from '@/utility/dyn-geometry.js';
import { collide, newManifold } from '@/utility/dyn-collide.js';
import type { Collider } from '@/utility/dyn-collide.js';
import { DYN_SAMPLES } from '@/utility/dyn-samples.js';
import { DynSim, dynProblems } from '@/utility/dyn-solver.js';

const body = (id: string, o: Partial<DynBody> = {}): DynBody => ({ id, shape: { kind: 'circle', r: 0.1 }, x: 0, y: 0, c: 1, s: 0, vx: 0, vy: 0, w: 0, m: 1, fixed: false, mu: 0.5, e: 0, color: 0, ...o });
const octagon = (r: number): Vec[] => Array.from({ length: 8 }, (_, i): Vec => [r * Math.cos(i * Math.PI / 4), r * Math.sin(i * Math.PI / 4)]);

/** 部品を上限ちょうどまで入れたもの */
function full(): DynDoc {
	const bodies = Array.from({ length: DYN_LIMITS.bodies }, (_, i) => {
		const [c, s] = dynRotation(0.1 + i);
		return body(`body-number-${100 + i}`, { shape: { kind: 'poly', pts: octagon(1 / 3 + i / 7) }, x: -100 / 3 + i / 7, y: 100 / 7 + i / 3, c, s, vx: -1 / 3, vy: 1 / 7, w: 10 / 3, m: 1 / 3, mu: 1 / 3, e: 1 / 7, color: 7 });
	});
	const a = (i: number) => ({ body: bodies[i % 40].id, x: -1 / 3 - i / 7, y: 1 / 7 + i / 3 });
	return {
		type: 'mech-dynamics', version: 1, title: '題'.repeat(DYN_LIMITS.title), g: [1 / 3, -9.8], bodies,
		springs: Array.from({ length: DYN_LIMITS.springs }, (_, i) => ({ id: `spring-number-${i}`, a: a(i), b: a(i + 1), k: 1000 / 3, c: 10 / 3, L0: 1 / 3 })),
		rods: Array.from({ length: 20 }, (_, i) => ({ id: `rod-number-${i}`, a: a(i), b: a(i + 1), L: 1 / 3 })),
		pins: Array.from({ length: 20 }, (_, i) => ({ id: `pin-number-${i}`, a: a(i), b: { body: null, x: 1 / 3, y: 1 / 7 }, motor: i < DYN_LIMITS.motors ? { w: 100 / 3, T: 1 / 3 } : null })),
		forces: Array.from({ length: DYN_LIMITS.forces }, (_, i) => ({ id: `force-number-${i}`, body: a(i).body, x: 1 / 3, y: 1 / 7, fx: 1 / 3, fy: -1 / 7, follow: i % 2 === 0 })),
	};
}

/** 元を書き換えた写し。知らない形にもするので、型は見ない */
function edit(d: DynDoc, change: (raw: any) => void): unknown {
	const raw = JSON.parse(JSON.stringify(d));
	change(raw);
	return raw;
}

const reason = (raw: unknown): string => {
	const r = validateDyn(raw);
	return r.ok ? 'ok' : r.reason;
};

describe('ファイル', () => {
	test('書いて読むと同じ。上限ちょうどでも大きさに収まる', () => {
		for (const d of [emptyDyn(), full(), ...DYN_SAMPLES.map(s => s.make())]) {
			const json = serializeDyn(d);
			expect(new TextEncoder().encode(json).length).toBeLessThanOrEqual(DYN_FILE_BYTES);
			const r = parseDyn(json);
			expect(r).toEqual({ ok: true, doc: d });
			if (r.ok) expect(serializeDyn(r.doc)).toBe(json);
			// BOM の付いたもの
			expect(parseDyn('\uFEFF' + json).ok).toBe(true);
		}
	});

	test('新しいオブジェクトに写し、知らない項目は落とす', () => {
		const raw = edit(DYN_SAMPLES[0].make(), v => {
			v.extra = 1;
			v.bodies[0].extra = 1;
			v.bodies[0].shape.extra = 1;
			v.springs[0].a.extra = 1;
		});
		const r = validateDyn(raw);
		expect(r).toEqual({ ok: true, doc: DYN_SAMPLES[0].make() });
		if (r.ok) expect(r.doc.bodies[0]).not.toBe((raw as DynDoc).bodies[0]);
	});

	test('上限の 1 つ上は limit', () => {
		expect(reason(edit(full(), v => v.bodies.push({ ...v.bodies[0], id: 'x' })))).toBe('limit');
		expect(reason(edit(full(), v => v.springs.push({ ...v.springs[0], id: 'x' })))).toBe('limit');
		expect(reason(edit(full(), v => v.rods.push({ ...v.rods[0], id: 'x' })))).toBe('limit');
		expect(reason(edit(full(), v => v.pins.push({ ...v.pins[19], id: 'x' })))).toBe('limit');
		expect(reason(edit(full(), v => v.forces.push({ ...v.forces[0], id: 'x' })))).toBe('limit');
		expect(reason(edit(full(), v => {
			v.pins[8].motor = { w: 1, T: 1 };
		}))).toBe('limit');
		const json = serializeDyn(emptyDyn());
		expect(parseDyn(json + ' '.repeat(DYN_FILE_BYTES - json.length)).ok).toBe(true);
		expect(parseDyn(json + ' '.repeat(DYN_FILE_BYTES - json.length + 1))).toEqual({ ok: false, reason: 'limit' });
		// 文字の数は足りていても、UTF-8 で超えるもの
		expect(parseDyn(`{"title":"${'あ'.repeat(DYN_FILE_BYTES / 2)}"}`)).toEqual({ ok: false, reason: 'limit' });
	});

	test('値の範囲の端は読めて、少しでも超えると断る', () => {
		const L = DYN_LIMITS;
		const cases: [string, (v: any, x: number) => void, number, number][] = [
			['x', (v, x) => { v.bodies[0].x = x; }, -L.coord, L.coord],
			['vx', (v, x) => { v.bodies[0].vx = x; }, -L.speed, L.speed],
			['w', (v, x) => { v.bodies[0].w = x; }, -L.spin, L.spin],
			['m', (v, x) => { v.bodies[0].m = x; }, L.mass[0], L.mass[1]],
			['mu', (v, x) => { v.bodies[0].mu = x; }, 0, L.mu],
			['e', (v, x) => { v.bodies[0].e = x; }, 0, 1],
			['r', (v, x) => { v.bodies[0].shape = { kind: 'circle', r: x }; }, L.size[0], L.size[1]],
			['h', (v, x) => { v.bodies[0].shape = { kind: 'box', w: 1, h: x }; }, L.size[0], L.size[1]],
			['k', (v, x) => { v.springs[0].k = x; }, 0, L.k],
			['c', (v, x) => { v.springs[0].c = x; }, 0, L.c],
			['L0', (v, x) => { v.springs[0].L0 = x; }, L.length[0], L.length[1]],
			['L', (v, x) => { v.rods[0].L = x; }, L.length[0], L.length[1]],
			['motor w', (v, x) => { v.pins[0].motor.w = x; }, -L.motorSpeed, L.motorSpeed],
			['motor T', (v, x) => { v.pins[0].motor.T = x; }, 0, L.torque],
			['fy', (v, x) => { v.forces[0].fy = x; }, -L.force, L.force],
			['g', (v, x) => { v.g[1] = x; }, -L.gravity, L.gravity],
		];
		for (const [name, set, lo, hi] of cases) {
			for (const x of [lo, hi]) expect([name, x, reason(edit(full(), v => set(v, x)))]).toEqual([name, x, 'ok']);
			for (const x of [lo - 1e-6 * Math.max(1, Math.abs(lo)), hi * (1 + 1e-6), null, '1', true]) expect([name, x, reason(edit(full(), v => set(v, x as number)))]).toEqual([name, x, 'broken']);
			for (const x of [Number.NaN, Infinity]) {
				const raw = structuredClone(full());
				set(raw, x);
				expect(reason(raw)).toBe('broken');
			}
		}
	});

	test('id の重なり・参照の先・向き・色', () => {
		const bad: ((v: any) => void)[] = [
			v => { v.bodies[1].id = v.bodies[0].id; },
			v => { v.springs[0].id = v.bodies[0].id; },
			v => { v.bodies[0].id = 'a b'; },
			v => { v.bodies[0].id = ''; },
			v => { v.springs[0].a.body = 'nobody'; },
			v => { v.springs[0].a.body = v.springs[1].id; },
			v => { delete v.pins[0].b.body; },
			v => { v.forces[0].body = null; },
			v => { v.bodies[0].c = 1; v.bodies[0].s = 1; },
			v => { v.bodies[0].c = 0; v.bodies[0].s = 0; },
			v => { v.bodies[0].color = 8; },
			v => { v.bodies[0].color = 1.5; },
			v => { v.bodies[0].fixed = 0; },
			v => { v.title = 'a'.repeat(101); },
			v => { v.title = 3; },
			v => { v.g = [0]; },
			v => { v.bodies = {}; },
			v => { delete v.forces; },
			v => { v.bodies[0] = null; },
			v => { v.type = 'mech-notebook'; },
			v => { v.version = 0; },
			v => { v.version = '1'; },
		];
		for (const change of bad) expect([String(change), reason(edit(full(), change))]).toEqual([String(change), 'broken']);
		// 桁を減らして書いた向きは、長さ 1 に直して読む
		const r = validateDyn(edit(full(), v => {
			v.bodies[0].c = 0.6004;
			v.bodies[0].s = 0.7999;
		}));
		if (!r.ok) throw new Error(r.reason);
		expect(Math.hypot(r.doc.bodies[0].c, r.doc.bodies[0].s)).toBeCloseTo(1, 14);
	});

	test('多角形は、凸・反時計回り・重心が原点・頂点が重ならないものだけ', () => {
		const shape = (pts: unknown) => reason(edit(full(), v => {
			v.bodies[0].shape = { kind: 'poly', pts };
		}));
		const square: Vec[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
		expect(shape(square)).toBe('ok');
		expect(shape([...square].reverse())).toBe('broken');
		expect(shape(square.map(([x, y]) => [x + 0.01, y]))).toBe('broken');
		expect(shape([[-1, -1], [-1, -1], [1, -1], [1, 1], [-1, 1]])).toBe('broken');
		expect(shape([[-1, -1], [0, -1], [1, -1], [1, 1], [-1, 1]])).toBe('broken');
		expect(shape([[-1, 0], [1, 0]])).toBe('broken');
		expect(shape(octagon(1).map((_, i) => octagon(1)[(i * 3) % 8]))).toBe('broken');
		expect(shape([...octagon(1), [2, 0]])).toBe('broken');
		expect(shape([[-1, -1e-4], [1, -1e-4], [1, 1e-4], [-1, 1e-4]])).toBe('broken');
		expect(shape([[-1, -1], [1, -1], [1, '1'], [-1, 1]])).toBe('broken');
		expect(shape(null)).toBe('broken');
		// へこんだ形
		expect(shape([[-1, -1], [1, -1], [0.1, 0], [1, 1], [-1, 1]])).toBe('broken');
	});

	test('壊れた JSON・__proto__・知らない版', () => {
		for (const text of ['', '{', 'null', '[]', '3', '"a"', serializeDyn(full()).slice(0, 2000)]) expect(parseDyn(text)).toEqual({ ok: false, reason: 'broken' });
		expect(parseDyn('{"type":"mech-dynamics","version":2}')).toEqual({ ok: false, reason: 'version' });
		expect(parseDyn('{"type":"mech-dynamics","version":1.5}')).toEqual({ ok: false, reason: 'broken' });
		const json = serializeDyn(DYN_SAMPLES[0].make());
		const r = parseDyn(json.replace('{', '{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}},').replace('"shape":{', '"shape":{"__proto__":{"polluted":1},'));
		if (!r.ok) throw new Error(r.reason);
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
		expect((r.doc as Record<string, unknown>).polluted).toBeUndefined();
		expect(Object.getPrototypeOf(r.doc.bodies[0].shape)).toBe(Object.prototype);
		// 中身を継承だけで持たせたもの（JSON.parse は __proto__ を自分の項目にするので、足りない項目として断る）
		expect(parseDyn(`{"__proto__":${json}}`)).toEqual({ ok: false, reason: 'broken' });
		// id が __proto__ でも、ふつうの名前として扱う
		const named = parseDyn(json.replaceAll('"m"', '"__proto__"').replaceAll('"__proto__":', '"m":'));
		if (!named.ok) throw new Error(named.reason);
		expect(named.doc.bodies[0].id).toBe('__proto__');
		const sim = new DynSim(named.doc);
		sim.step();
		expect(sim.springState(0).length).toBeGreaterThan(1);
	});
});

describe('形', () => {
	test('向きの多項式が三角関数と合う', () => {
		for (let a = -20; a <= 20; a += 0.0371) {
			const [c, s] = dynRotation(a);
			expect(c).toBeCloseTo(Math.cos(a), 14);
			expect(s).toBeCloseTo(Math.sin(a), 14);
		}
		expect(dynRotation(0)).toEqual([1, 0]);
		expect(dynRotation(Math.PI / 2)[1]).toBe(1);
		expect(dynAngle(...dynRotation(2.5))).toBeCloseTo(2.5, 14);
	});

	test('面積・重心・慣性モーメント', () => {
		const m = 3;
		expect(shapeInertia({ kind: 'circle', r: 0.2 }, m)).toBeCloseTo(m * 0.04 / 2, 14);
		expect(shapeInertia({ kind: 'box', w: 0.3, h: 0.5 }, m)).toBeCloseTo(m * 0.34 / 12, 14);
		// 同じ長方形を多角形として
		expect(shapeInertia({ kind: 'poly', pts: shapePoints({ kind: 'box', w: 0.3, h: 0.5 })! }, m)).toBeCloseTo(m * 0.34 / 12, 14);
		// 直角三角形（辺 a・b）: 面積 ab/2、重心は (a/3, b/3)、重心まわり m(a² + b²)/18
		const [a, b] = [0.6, 0.9];
		const tri: Vec[] = [[100, 50], [100 + a, 50], [100, 50 + b]];
		const p = polygonProps(tri);
		expect(p.area).toBeCloseTo(a * b / 2, 12);
		expect(p.x).toBeCloseTo(100 + a / 3, 12);
		expect(p.y).toBeCloseTo(50 + b / 3, 12);
		expect(p.polar / p.area).toBeCloseTo((a * a + b * b) / 18, 12);
		// 正 n 角形（外接円 R）: m R²/2 · (1 − (2/3) sin²(π/n))
		expect(shapeInertia({ kind: 'poly', pts: octagon(0.7) }, m)).toBeCloseTo(m * 0.49 / 2 * (1 - 2 / 3 * Math.sin(Math.PI / 8) ** 2), 12);
		expect(shapeArea({ kind: 'poly', pts: octagon(1) })).toBeCloseTo(2 * Math.SQRT2, 12);
		expect(shapeHalfThickness({ kind: 'box', w: 0.3, h: 0.5 })).toBeCloseTo(0.15, 14);
		expect(shapeRadius({ kind: 'box', w: 0.3, h: 0.4 })).toBeCloseTo(0.25, 14);
	});

	test('打った点から多角形を作る', () => {
		// 時計回りでも、途中の点や重なった点があっても、重心が原点の凸な形になる
		const made = makePolygon([[1, 3], [3, 3], [3, 1], [1, 1], [2, 1], [3, 3], [2, 2]])!;
		expect(made.pts.length).toBe(4);
		expect([made.x, made.y]).toEqual([2, 2]);
		expect(isConvexCcw(made.pts)).toBe(true);
		expect(validateDyn({ ...emptyDyn(), bodies: [body('a', { shape: { kind: 'poly', pts: made.pts } })] }).ok).toBe(true);
		expect(makePolygon([[0, 0], [1, 1]])).toBeNull();
		expect(makePolygon([[0, 0], [1, 1], [2, 2], [3, 3]])).toBeNull();
		expect(makePolygon([[1, 1], [1, 1], [1, 1]])).toBeNull();
		// 乱雑な点でも、作った形はいつもファイルに書ける
		let seed = 7;
		const rnd = () => (seed = seed * 48271 % 2147483647) / 2147483647;
		for (let i = 0; i < 300; i++) {
			const pts = Array.from({ length: 3 + i % 6 }, (): Vec => [rnd() * 4 - 2, rnd() * 4 - 2]);
			const q = makePolygon(pts);
			if (q == null || shapeHalfThickness({ kind: 'poly', pts: q.pts }) < 0.01) continue;
			expect(validateDyn({ ...emptyDyn(), bodies: [body('a', { shape: { kind: 'poly', pts: q.pts } })] }).ok).toBe(true);
			for (const [x, y] of pts) expect(shapeContains({ kind: 'poly', pts: q.pts }, x - q.x, y - q.y, 1e-5)).toBe(true);
		}
	});

	test('点が形の中か', () => {
		const box: DynShape = { kind: 'box', w: 2, h: 1 };
		expect(shapeContains(box, 0.99, 0.49)).toBe(true);
		expect(shapeContains(box, 1.01, 0)).toBe(false);
		expect(shapeContains(box, 1.01, 0, 0.02)).toBe(true);
		expect(shapeContains({ kind: 'circle', r: 1 }, 0.8, 0.7)).toBe(false);
		expect(shapeContains({ kind: 'circle', r: 1 }, 0.6, 0.7)).toBe(true);
	});
});

describe('当たり判定', () => {
	const place = (shape: DynShape, x: number, y: number, angle = 0): Collider => {
		const [c, s] = [Math.cos(angle), Math.sin(angle)];
		const pts = shapePoints(shape);
		if (pts == null) return { n: 0, r: (shape as { r: number }).r, local: new Float64Array(), normal: new Float64Array(), p: Float64Array.of(x, y), q: new Float64Array(), x0: 0, y0: 0, x1: 0, y1: 0 };
		const p = pts.map(([a, b]): Vec => [x + c * a - s * b, y + s * a + c * b]);
		const q = p.flatMap(([a, b], i) => {
			const [d, e] = p[(i + 1) % p.length];
			const len = Math.hypot(d - a, e - b);
			return [(e - b) / len, (a - d) / len];
		});
		return { n: p.length, r: 0, local: new Float64Array(), normal: new Float64Array(), p: Float64Array.from(p.flat()), q: Float64Array.from(q), x0: 0, y0: 0, x1: 0, y1: 0 };
	};
	const hit = (a: Collider, b: Collider, margin = 0) => {
		const m = newManifold();
		collide(a, b, margin, m);
		return m;
	};
	const box = (w: number, h: number): DynShape => ({ kind: 'box', w, h });

	test('円と円、円と多角形（辺・角・中に入ったとき・順番を入れ替えたとき）', () => {
		const m = hit(place({ kind: 'circle', r: 1 }, 0, 0), place({ kind: 'circle', r: 0.5 }, 0.6, 0.8), 0);
		expect([m.n, m.nx, m.ny]).toEqual([1, 0.6, 0.8]);
		expect(m.sep[0]).toBeCloseTo(-0.5, 14);
		const plate = place(box(2, 1), 0, 0);
		const top = hit(plate, place({ kind: 'circle', r: 0.3 }, 0.2, 0.7));
		expect([top.n, top.nx, top.ny, top.x[0]]).toEqual([1, 0, 1, 0.2]);
		expect(top.sep[0]).toBeCloseTo(-0.1, 14);
		const corner = hit(place({ kind: 'circle', r: 0.6 }, 1.3, 0.9), plate);
		expect(corner.nx).toBeCloseTo(-0.6, 14);
		expect(corner.ny).toBeCloseTo(-0.8, 14);
		expect(corner.sep[0]).toBeCloseTo(-0.1, 14);
		// 角の近くは、辺の延長までの距離ではなく、角までの距離で見る
		expect(hit(place({ kind: 'circle', r: 0.45 }, 1.3, 0.9), plate).n).toBe(0);
		const inside = hit(plate, place({ kind: 'circle', r: 0.1 }, 0.9, 0));
		expect([inside.nx, inside.ny]).toEqual([1, 0]);
		expect(inside.sep[0]).toBeCloseTo(-0.2, 14);
	});

	test('多角形どうし（面で 2 点・角で 1 点・すき間・横に外れたとき）', () => {
		const plate = place(box(4, 1), 0, 0);
		const flat = hit(plate, place(box(1, 1), 0.3, 0.95));
		expect([flat.n, flat.nx, flat.ny]).toEqual([2, 0, 1]);
		expect([...flat.x].sort((a, b) => a - b).map(v => +v.toFixed(12))).toEqual([-0.2, 0.8]);
		for (const s of flat.sep) expect(s).toBeCloseTo(-0.05, 14);
		// 上下を入れ替えると法線が逆になる
		expect(hit(place(box(1, 1), 0.3, 0.95), plate).ny).toBe(-1);
		// 端からはみ出した分は切りそろえる
		expect(Math.max(...hit(plate, place(box(1, 1), 1.8, 0.95)).x)).toBeCloseTo(2, 12);
		const tip = hit(plate, place(box(1, 1), 0, 0.5 + Math.SQRT1_2 - 0.02, Math.PI / 4));
		expect(tip.n).toBe(1);
		expect(tip.x[0]).toBeCloseTo(0, 12);
		expect(tip.sep[0]).toBeCloseTo(-0.02, 12);
		// すき間は margin の中だけ返す
		expect(hit(plate, place(box(1, 1), 0, 1.01), 0.005).n).toBe(0);
		expect(hit(plate, place(box(1, 1), 0, 1.01), 0.02).sep[0]).toBeCloseTo(0.01, 12);
		// 上にも横にも離れた角どうしは、margin の中でも当たりにしない
		expect(hit(plate, place(box(1, 1), 2.505, 1.005), 0.02).n).toBe(0);
	});
});

describe('見本', () => {
	test.each(DYN_SAMPLES.map(s => s.key))('%s: 始められて、20 秒動き続け、棒とピンがずれない', key => {
		const d = DYN_SAMPLES.find(s => s.key === key)!.make();
		expect(validateDyn(d)).toEqual({ ok: true, doc: d });
		expect(dynProblems(d)).toEqual([]);
		const sim = new DynSim(d);
		const path = d.bodies.map(() => 0);
		let gap = 0;
		for (let i = 0; i < 1200; i++) {
			const before = d.bodies.map((_, k) => sim.body(k));
			sim.step();
			d.bodies.forEach((_, k) => {
				const b = sim.body(k);
				path[k] += Math.hypot(b.x - before[k].x, b.y - before[k].y);
			});
			for (const [k, r] of d.rods.entries()) {
				const j = sim.jointState('rod', k);
				gap = Math.max(gap, Math.abs(Math.hypot(j.bx - j.ax, j.by - j.ay) / r.L - 1));
			}
			for (const k of d.pins.keys()) {
				const j = sim.jointState('pin', k);
				gap = Math.max(gap, Math.hypot(j.bx - j.ax, j.by - j.ay));
			}
		}
		expect(sim.status).toBe('ok');
		expect(gap).toBeLessThan(2e-4);
		// 斜面で止まっている箱のほかは、どの物体も動く
		d.bodies.forEach((b, k) => {
			if (b.fixed || b.id === 'stay') expect(path[k]).toBeLessThan(1e-3);
			else expect(path[k]).toBeGreaterThan(0.3);
		});
	});

	const sample = (key: string) => DYN_SAMPLES.find(s => s.key === key)!.make();
	/** t0〜t1 秒の値の幅 */
	const swing = (d: DynDoc, t0: number, t1: number, value: (sim: DynSim) => number): number => {
		const sim = new DynSim(d);
		let lo = Infinity;
		let hi = -Infinity;
		while (sim.t < t1) {
			sim.step();
			if (sim.t < t0) continue;
			lo = Math.min(lo, value(sim));
			hi = Math.max(hi, value(sim));
		}
		return hi - lo;
	};

	test('連成振動は振れが相手に移り、動吸振器の付いた方だけが止まる', () => {
		// うなり: 2 つの固有角振動数は √40 と √52。振れが移りきるのは π/(√52 − √40) = 3.5 s
		const t = Math.PI / (Math.sqrt(52) - Math.sqrt(40));
		expect(t).toBeCloseTo(3.54, 2);
		const d = sample('coupled');
		expect(swing(d, 0, 1, s => s.body(0).x)).toBeGreaterThan(5 * swing(d, t - 0.5, t + 0.5, s => s.body(0).x));
		expect(swing(d, t - 0.5, t + 0.5, s => s.body(1).x)).toBeGreaterThan(0.75);
		const a = sample('absorber');
		expect(swing(a, 9, 11, s => s.body(0).y)).toBeGreaterThan(0.45);
		expect(swing(a, 9, 11, s => s.body(1).y)).toBeLessThan(0.02);
	});

	test('四節リンクはクランクが回り続け、てこが揺れる。台車は段差を越えて進む', () => {
		const d = sample('fourbar');
		const sim = new DynSim(d);
		for (let i = 0; i < 1200; i++) sim.step();
		expect(sim.body(0).turn).toBeCloseTo(60, 1);
		// てこの振れ角は、クランクと連接棒が一直線になる 2 つの位置（1.8 ± 0.5）の間（余弦定理）
		const at = (r: number) => Math.acos((4 + 1.44 - r * r) / (2 * 2 * 1.2));
		expect(swing(d, 1, 8, s => s.body(2).turn)).toBeCloseTo(at(2.3) - at(1.3), 2);

		const cart = sample('cart');
		const chassis = cart.bodies.findIndex(b => b.id === 'chassis');
		const drive = new DynSim(cart);
		for (let i = 0; i < 1080; i++) drive.step();
		// 車輪 0.25 m × 4 rad/s = 1 m/s で 18 秒
		expect(drive.body(chassis).x + 9).toBeGreaterThan(17);
		expect(Math.abs(drive.body(chassis).turn)).toBeLessThan(0.05);
	});
});
