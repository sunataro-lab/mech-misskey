/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 力学の砂場（/mech-dynamics。Mech-Misskey で追加）の編集の操作・見る範囲・記録の試験

import { describe, expect, test, vi } from 'vitest';
import { addBody, addForce, addPin, addPolygon, addRod, addSpring, anchorWorld, angleOf, convexPolygon, findBody, hitEnd, hitTest, isEmptyDyn, moveBody, moveEnd, moveItem, newDynId, relaxSpring, removeItem, rotateBody, rotationOf, setBodySize, setBodyValue, setForce, setGravity, setPinMotor, setSpringValue, snap, snapAnchor, toLocal, toRpm, toWorld } from '@/utility/dyn-edit.js';
import type { DynEdit } from '@/utility/dyn-edit.js';
import { DYN_COLORS, drawDyn, fitView, followView, forceTip, fromScreen, gridStep, toScreen, zoomView } from '@/utility/dyn-draw.js';
import { emptyDyn, parseDyn, serializeDyn } from '@/utility/dyn-file.js';
import { DYN_FRAME, DYN_LIMITS } from '@/utility/dyn-model.js';
import type { DynDoc, DynShape, Vec } from '@/utility/dyn-model.js';
import { DynPlayer, DynRecorder } from '@/utility/dyn-play.js';
import { DYN_SAMPLES } from '@/utility/dyn-samples.js';

const free = { m: 1, fixed: false };
const circle = (r: number): DynShape => ({ kind: 'circle', r });
const box = (w: number, h: number): DynShape => ({ kind: 'box', w, h });

/** できたはずの編集の結果 */
function ok(r: DynEdit): DynDoc {
	if (!r.ok) throw new Error(r.reason);
	// 作った形は、いつも読み直せる
	expect(parseDyn(serializeDyn(r.doc))).toMatchObject({ ok: true });
	return r.doc;
}

const reason = (r: DynEdit) => r.ok ? null : r.reason;
const near = (a: Vec, b: Vec) => {
	expect(a[0]).toBeCloseTo(b[0], 12);
	expect(a[1]).toBeCloseTo(b[1], 12);
};

/** 円 b1 (0,0)・長方形 b2 (3,0)・床 b3 */
function scene(): DynDoc {
	let d = ok(addBody(emptyDyn(), circle(0.5), 0, 0, free));
	d = ok(addBody(d, box(1, 1), 3, 0, free));
	return ok(addBody(d, box(20, 1), 0, -3, { m: 1, fixed: true }));
}

describe('置く', () => {
	test('物体は、元の形を変えずに足す。色は使っていないものから', () => {
		const before = emptyDyn();
		const d = scene();
		expect(isEmptyDyn(before)).toBe(true);
		expect(d.bodies.map(b => [b.id, b.color, b.fixed])).toEqual([['b1', 0, false], ['b2', 1, false], ['b3', 2, true]]);
	});

	test('名前は、種類が違っても重ならない', () => {
		const d = { ...scene(), springs: [{ id: 'r1', a: { body: null, x: 0, y: 0 }, b: { body: 'b1', x: 0, y: 0 }, k: 1, c: 0, L0: 0 }] };
		expect(newDynId(d, 'rod')).toBe('r2');
		expect(newDynId(d, 'spring')).toBe('s1');
	});

	test('範囲の外の大きさと質量は断る', () => {
		for (const s of [circle(0.009), circle(50.1), circle(NaN), box(1, 0), box(51, 1)]) expect(reason(addBody(emptyDyn(), s, 0, 0, free))).toBe('range');
		expect(reason(addBody(emptyDyn(), circle(1), 0, 0, { m: 0, fixed: false }))).toBe('range');
		expect(ok(addBody(emptyDyn(), circle(1), 500, -500, free)).bodies[0]).toMatchObject({ x: 100, y: -100 });
	});

	test('多角形: 時計回りに置いても反時計回りになり、重心が原点になる', () => {
		// 直角二等辺三角形 (0,0)-(3,0)-(0,3) の重心は (1,1)
		const p = convexPolygon([[0, 3], [3, 0], [0, 0]])!;
		expect(p.x).toBeCloseTo(1, 12);
		expect(p.y).toBeCloseTo(1, 12);
		const area2 = p.pts.reduce((a, q, i) => a + q[0] * p.pts[(i + 1) % 3][1] - p.pts[(i + 1) % 3][0] * q[1], 0);
		expect(area2).toBeCloseTo(9, 12);
		// 遠くに置いても同じ形
		const far = convexPolygon([[90, 93], [93, 90], [90, 90]])!;
		far.pts.forEach((q, i) => {
			expect(q[0]).toBeCloseTo(p.pts[i][0], 9);
			expect(q[1]).toBeCloseTo(p.pts[i][1], 9);
		});
		ok(addPolygon(emptyDyn(), [[90, 93], [93, 90], [90, 90]], free));
	});

	test('多角形: 重なった点と辺の途中の点は除き、凸でない・交わる・つぶれた形は断る', () => {
		expect(convexPolygon([[0, 0], [1, 0], [1, 0], [2, 0], [2, 2], [0, 2]])!.pts).toHaveLength(4);
		const bad: Vec[][] = [
			[[0, 0], [2, 0], [0.5, 0.5], [0, 2]],
			[[0, 0], [1, 1], [1, 0], [0, 1]],
			[[0, 0], [1, 0], [2, 0]],
			[[0, 0], [1, 0]],
			[],
			// 五芒星（曲がる向きはどれも同じだが、2 周する）
			[0, 2, 4, 1, 3].map((k): Vec => [Math.cos(k * 2 * Math.PI / 5), Math.sin(k * 2 * Math.PI / 5)]),
		];
		for (const pts of bad) expect(reason(addPolygon(emptyDyn(), pts, free))).toBe('concave');
	});

	test('ばね・棒: 物体の上なら物体に、何も無ければ地面に付く', () => {
		const d = ok(addSpring(scene(), [0.25, 0], [-2, 0], { k: 100, c: 1 }));
		expect(d.springs[0]).toMatchObject({ a: { body: 'b1', x: 0.25, y: 0 }, b: { body: null, x: -2, y: 0 }, L0: 2.25 });
		const e = ok(addRod(d, [0, 0], [3, 0.5]));
		expect(e.rods[0]).toMatchObject({ a: { body: 'b1' }, b: { body: 'b2', x: 0, y: 0.5 } });
		expect(e.rods[0].L).toBeCloseTo(Math.sqrt(9.25), 12);
	});

	test('ばね・棒: 同じ物体どうし・地面どうし・床と地面は断る', () => {
		const d = scene();
		for (const [p, q] of [[[0, 0], [0.3, 0]], [[-5, 5], [5, 5]], [[0, -3], [0, 5]]] as [Vec, Vec][]) {
			expect(reason(addSpring(d, p, q, { k: 1, c: 0 }))).toBe('sameEnds');
			expect(reason(addRod(d, p, q))).toBe('sameEnds');
		}
	});

	test('ピン: 2 つ重なっていれば 2 つを、1 つなら地面とつなぐ', () => {
		const d = ok(addBody(scene(), box(2, 0.4), 0.5, 0, free));
		const e = ok(addPin(d, [0.25, 0.1]));
		expect([e.pins[0].a.body, e.pins[0].b.body].sort()).toEqual(['b1', 'b4']);
		near(anchorWorld(e, e.pins[0].a), [0.25, 0.1]);
		near(anchorWorld(e, e.pins[0].b), [0.25, 0.1]);
		expect(ok(addPin(d, [3, 0])).pins[0]).toMatchObject({ a: { body: null, x: 3, y: 0 }, b: { body: 'b2', x: 0, y: 0 } });
		expect(reason(addPin(d, [3, 8]))).toBe('needBody');
		expect(reason(addPin(d, [-5, -3]))).toBe('sameEnds');
	});

	test('力: 動く物体の上だけ', () => {
		expect(ok(addForce(scene(), [3, 0.25])).forces[0]).toMatchObject({ body: 'b2', x: 0, y: 0.25, fx: 10, fy: 0 });
		expect(reason(addForce(scene(), [0, -3]))).toBe('needBody');
	});

	test('数の上限ちょうどまで置け、1 つ上は断る', () => {
		let d = scene();
		while (d.bodies.length < DYN_LIMITS.bodies) d = ok(addBody(d, circle(0.1), 10, 10, free));
		expect(reason(addBody(d, circle(0.1), 0, 0, free))).toBe('tooMany');
		let s = scene();
		for (let i = 0; i < DYN_LIMITS.springs; i++) s = ok(addSpring(s, [0, 0], [3, 0], { k: 1, c: 0 }));
		expect(reason(addSpring(s, [0, 0], [3, 0], { k: 1, c: 0 }))).toBe('tooMany');
		// 棒とピンは合わせて数える
		let j = scene();
		for (let i = 0; i < DYN_LIMITS.joints; i++) j = ok(i % 2 === 0 ? addRod(j, [0, 0], [3, 0]) : addPin(j, [3, 0]));
		expect(reason(addRod(j, [0, 0], [3, 0]))).toBe('tooMany');
		expect(reason(addPin(j, [3, 0]))).toBe('tooMany');
		for (const p of j.pins.slice(0, DYN_LIMITS.motors)) j = ok(setPinMotor(j, p.id, { rpm: 60, T: 1 }));
		expect(reason(setPinMotor(j, j.pins[DYN_LIMITS.motors].id, { rpm: 60, T: 1 }))).toBe('tooMany');
		ok(setPinMotor(j, j.pins[0].id, { rpm: 30, T: 1 }));
		let f = scene();
		for (let i = 0; i < DYN_LIMITS.forces; i++) f = ok(addForce(f, [0, 0]));
		expect(reason(addForce(f, [0, 0]))).toBe('tooMany');
	});
});

describe('消す', () => {
	test('物体を消すと、つながるばね・棒・ピン・力も消える。ほかは残る', () => {
		let d = ok(addSpring(scene(), [0, 0], [3, 0], { k: 1, c: 0 }));
		d = ok(addSpring(d, [3, 0], [3, 5], { k: 1, c: 0 }));
		d = ok(addRod(d, [0, 0], [0, 5]));
		d = ok(addPin(d, [0, 0]));
		d = ok(addForce(d, [0, 0]));
		const e = removeItem(d, { kind: 'body', id: 'b1' });
		expect([e.bodies.length, e.springs.length, e.rods.length, e.pins.length, e.forces.length]).toEqual([2, 1, 0, 0, 0]);
		expect(parseDyn(serializeDyn(e)).ok).toBe(true);
		const f = removeItem(d, { kind: 'spring', id: 's1' });
		expect([f.bodies.length, f.springs.length, f.rods.length]).toEqual([3, 1, 1]);
		expect(d.springs).toHaveLength(2);
	});
});

describe('動かす・回す', () => {
	/** 地面のピン (0,0) から水平に 2 つの腕（長さ 2 と 1）。二重振り子の形 */
	function arms(): DynDoc {
		let d = ok(addBody(emptyDyn(), box(2, 0.1), 1, 0, free));
		d = ok(addBody(d, box(1, 0.1), 2.5, 0, free));
		d = ok(addPin(d, [0, 0]));
		return ok(addPin(d, [2, 0]));
	}

	test('ばねの自然長は変わらず、棒の長さは距離に合わせて変わる', () => {
		let d = ok(addSpring(scene(), [0, 0], [0, 4], { k: 1, c: 0 }));
		d = ok(addRod(d, [3, 0], [3, 4]));
		d = moveBody(moveBody(d, 'b1', 0, -1), 'b2', 3, 0);
		expect(d.springs[0].L0).toBe(4);
		expect(d.rods[0].L).toBeCloseTo(5, 12);
	});

	test('ピンでつながった物体と、地面のピンは一緒に動く。範囲の外には出ない', () => {
		const d = moveBody(arms(), 'b2', 1, 2);
		expect(d.bodies.map(b => [b.x, b.y])).toEqual([[2, 2], [3.5, 2]]);
		expect(d.pins[0].a).toEqual({ body: null, x: 1, y: 2 });
		const far = moveBody(arms(), 'b1', 1000, 0);
		expect(far.bodies.map(b => b.x)).toEqual([98.5, 100]);
		for (const p of far.pins) near(anchorWorld(far, p.a), anchorWorld(far, p.b));
	});

	test('二重振り子: 上の腕は支点を中心に回り、下の腕は向きを変えずに付いてくる', () => {
		const d = ok(rotateBody(arms(), 'b1', -90));
		// 上の腕の重心は支点の 1 m 下。下の腕は、上の腕の先 (0,−2) から水平のまま
		near([d.bodies[0].x, d.bodies[0].y], [0, -1]);
		near([d.bodies[1].x, d.bodies[1].y], [0.5, -2]);
		expect(angleOf(d.bodies[1])).toBe(0);
		for (const p of d.pins) near(anchorWorld(d, p.a), anchorWorld(d, p.b));
		// 下の腕は、上の腕とのピンを中心に回る
		const e = ok(rotateBody(d, 'b2', 90));
		near([e.bodies[1].x, e.bodies[1].y], [0, -1.5]);
		near([e.bodies[0].x, e.bodies[0].y], [0, -1]);
	});

	test('つながっていない物体は、重心を中心に回る', () => {
		const d = ok(rotateBody(scene(), 'b2', 30));
		expect([d.bodies[1].x, d.bodies[1].y]).toEqual([3, 0]);
		expect(angleOf(d.bodies[1])).toBeCloseTo(30, 12);
	});

	test('輪になったリンクは、1 つだけでは回せない', () => {
		const d = ok(addPin(arms(), [3, 0]));
		expect(reason(rotateBody(d, 'b1', 45))).toBe('loop');
		expect(reason(rotateBody(d, 'b2', 45))).toBe('loop');
	});

	test('ばね・棒の端を付け替える', () => {
		const d = ok(addRod(scene(), [0, 0], [0, 4]));
		const e = ok(moveEnd(d, { kind: 'rod', id: 'r1' }, 'b', 3, 0));
		expect(e.rods[0]).toMatchObject({ b: { body: 'b2', x: 0, y: 0 }, L: 3 });
		expect(reason(moveEnd(d, { kind: 'rod', id: 'r1' }, 'b', 0.2, 0))).toBe('sameEnds');
		// 動く物体の側を地面に付け替えると、両端とも動かなくなる
		expect(reason(moveEnd(d, { kind: 'rod', id: 'r1' }, 'a', 8, 8))).toBe('sameEnds');
		expect(hitEnd(d, { kind: 'rod', id: 'r1' }, 0.05, 3.98, 0.1)).toBe('b');
		expect(hitEnd(d, { kind: 'rod', id: 'r1' }, 0, 2, 0.1)).toBeNull();
	});

	test('ピンと力は、つなぐ物体を変えずに点だけ動く', () => {
		const d = ok(moveItem(arms(), { kind: 'pin', id: 'p2' }, -0.25, 0));
		expect([d.pins[1].a.body, d.pins[1].b.body]).toEqual(['b1', 'b2']);
		near(anchorWorld(d, d.pins[1].a), [1.75, 0]);
		near(anchorWorld(d, d.pins[1].b), [1.75, 0]);
		const f = ok(moveItem(ok(addForce(scene(), [3, 0])), { kind: 'force', id: 'f1' }, 0.25, 0.25));
		near(anchorWorld(f, f.forces[0]), [3.25, 0.25]);
	});
});

describe('値', () => {
	test('範囲の端は入り、外は断る', () => {
		const d = scene();
		expect(ok(setBodyValue(d, 'b1', 'mu', 2)).bodies[0].mu).toBe(2);
		for (const [key, v] of [['mu', 2.01], ['e', 1.01], ['e', -0.1], ['m', 0], ['vx', 101], ['w', -201], ['m', NaN]] as const) expect(reason(setBodyValue(d, 'b1', key, v))).toBe('range');
		expect(reason(setBodySize(d, 'b1', 'w', 1))).toBe('range');
		expect(ok(setBodySize(d, 'b2', 'w', 2)).bodies[1].shape).toEqual({ kind: 'box', w: 2, h: 1 });
		expect(reason(setGravity(d, 0, 101))).toBe('range');
	});

	test('自然長を、いまの長さにする', () => {
		const d = moveBody(ok(addSpring(scene(), [0, 0], [0, 4], { k: 1, c: 0 })), 'b1', 0, 1);
		expect(ok(relaxSpring(d, 's1')).springs[0].L0).toBe(3);
		expect(reason(setSpringValue(d, 's1', 'k', 1e7 + 1))).toBe('range');
	});

	test('モーターの回転数は rpm から rad/s に直す（60 rpm = 2π rad/s）', () => {
		const d = ok(setPinMotor(ok(addPin(scene(), [0, 0])), 'p1', { rpm: 60, T: 5 }));
		expect(d.pins[0].motor!.w).toBeCloseTo(6.283185307179586, 14);
		expect(toRpm(d.pins[0].motor!.w)).toBeCloseTo(60, 12);
		// 200 rad/s は 1909.86 rpm
		expect(reason(setPinMotor(d, 'p1', { rpm: 1910, T: 5 }))).toBe('range');
		expect(ok(setPinMotor(d, 'p1', { rpm: -1909, T: 5 })).pins[0].motor!.w).toBeLessThan(0);
	});

	test('力は大きさと向きで決める。0 にはできない', () => {
		const d = ok(setForce(ok(addForce(scene(), [0, 0])), 'f1', 20, 90));
		expect(d.forces[0]).toMatchObject({ fx: 0, fy: 20 });
		expect(reason(setForce(d, 'f1', 0, 90))).toBe('range');
	});

	test('90° の倍数は端数の無い向きになる', () => {
		expect([0, 90, 180, -90, 360].map(rotationOf)).toEqual([{ c: 1, s: 0 }, { c: 0, s: 1 }, { c: -1, s: 0 }, { c: 0, s: -1 }, { c: 1, s: 0 }]);
		expect(rotationOf(30).s).toBeCloseTo(0.5, 15);
	});
});

describe('指した所', () => {
	test('世界の座標と物体の中の座標は、行って戻ると同じ', () => {
		const p = { x: 2, y: -1, ...rotationOf(37) };
		near(toLocal(p, ...toWorld(p, 0.3, -0.7)), [0.3, -0.7]);
	});

	test('ピン → 動く物体 → ばね → 固定の物体の順に選ぶ', () => {
		let d = ok(addPin(scene(), [0, 0]));
		d = ok(addSpring(d, [3, 0], [3, -3], { k: 1, c: 0 }));
		expect(hitTest(d, 0.05, 0, 0.1)).toEqual({ kind: 'pin', id: 'p1' });
		expect(hitTest(d, 0.3, 0, 0.1)).toEqual({ kind: 'body', id: 'b1' });
		expect(hitTest(d, 3.05, -2.8, 0.1)).toEqual({ kind: 'spring', id: 's1' });
		expect(hitTest(d, 8, -3, 0.1)).toEqual({ kind: 'body', id: 'b3' });
		expect(hitTest(d, 8, 8, 0.1)).toBeNull();
	});

	test('取り付ける点は、近くの中心や角に吸い付き、離れていれば方眼に合わせる', () => {
		const d = scene();
		expect(snapAnchor(d, 3.03, -0.02, 0.1, 0.2)).toEqual([3, 0]);
		expect(snapAnchor(d, 3.52, 0.47, 0.1, 0.2)).toEqual([3.5, 0.5]);
		expect(snapAnchor(d, 7.13, 7.29, 0.1, 0.2)).toEqual([7.2, 7.2]);
		expect(snap(0.30000000000000004, 0.1)).toBe(0.3);
	});
});

describe('見る範囲と絵', () => {
	test('画面と世界の座標: 上が正で、行って戻ると同じ。拡大しても指した点は動かない', () => {
		const v = { cx: 1, cy: 2, scale: 50, w: 400, h: 300 };
		expect(toScreen(v, 1, 2)).toEqual([200, 150]);
		expect(toScreen(v, 2, 3)).toEqual([250, 100]);
		near(fromScreen(v, 250, 100), [2, 3]);
		const z = zoomView(v, 2, [2, 3]);
		expect(z.scale).toBe(100);
		near(toScreen(z, 2, 3), [250, 100]);
	});

	test('方眼の目は 12 px 以上で、1・2・5 × 10ⁿ', () => {
		for (let s = 0.5; s < 20000; s *= 1.37) {
			const { minor, major } = gridStep(s);
			expect(minor * s).toBeGreaterThanOrEqual(12 * (1 - 1e-6));
			expect(minor * s).toBeLessThan(12 * 2.6);
			expect(['1', '2', '5']).toContain(minor.toExponential()[0]);
			expect(['1', '5']).toContain(major.toExponential()[0]);
			expect(Number.isInteger(Number((major / minor).toPrecision(9)))).toBe(true);
		}
	});

	test('全体を見る: 動く物体が全部入る。長い床に引きずられない', () => {
		const d = ok(addBody(scene(), box(50, 1), 0, -5, { m: 1, fixed: true }));
		const v = fitView(d, 600, 400);
		for (const b of d.bodies.filter(i => !i.fixed)) {
			const [x, y] = toScreen(v, b.x, b.y);
			expect(x > 0 && x < 600 && y > 0 && y < 400).toBe(true);
		}
		expect(50 * v.scale).toBeGreaterThan(600);
		expect(Number.isFinite(fitView(emptyDyn(), 600, 400).scale)).toBe(true);
	});

	test('全体を見る: 振り子は、振れる先まで入る', () => {
		// 支点 (0,0)、長さ 2 の棒で、右に水平に近い所（少し上）に置いた円
		const high = ok(addRod(ok(addBody(emptyDyn(), circle(0.1), 1.9, 0.5, free)), [0, 0], [1.9, 0.5]));
		const v = fitView(high, 600, 400);
		for (const [x, y] of [[-2, 0], [2, 0], [0, 2], [0, -2]]) {
			const [px, py] = toScreen(v, x, y);
			expect(px > 0 && px < 600 && py > 0 && py < 400).toBe(true);
		}
		// 支点より下から放すものは、上の半分を空けない
		const low = fitView(ok(addRod(ok(addBody(emptyDyn(), circle(0.1), 1, -1, free)), [0, 0], [1, -1])), 600, 400);
		expect(toScreen(low, 0, 1)[1]).toBeLessThan(0);
	});

	test('全体を見る: モーターで回す腕は、1 周するぶん入る', () => {
		// 支点 (0,0) から上に 1 m の腕
		const arm = ok(addPin(ok(addBody(emptyDyn(), box(0.1, 1), 0, 0.5, free)), [0, 0]));
		const v = fitView(ok(setPinMotor(arm, 'p1', { rpm: 60, T: 1 })), 600, 400);
		for (const [x, y] of [[0, -1], [1, 0], [-1, 0], [0, 1]]) {
			const [px, py] = toScreen(v, x, y);
			expect(px > 0 && px < 600 && py > 0 && py < 400).toBe(true);
		}
	});

	test('追いかける: 真ん中の辺りにいる間は動かず、端に近づいた分だけずれる', () => {
		const v = { cx: 0, cy: 0, scale: 100, w: 600, h: 400 };
		expect(followView(v, 2, 1)).toBe(v);
		// 横は真ん中から 35%（2.1 m）まで
		expect(followView(v, 5, 0).cx).toBeCloseTo(2.9, 12);
		expect(followView(v, 0, -9).cy).toBeCloseTo(-7.6, 12);
	});

	test('物体の色は 8 色で、白い面と暗い面の両方に 3 以上の明るさの比がある', () => {
		const lum = (hex: string) => {
			const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
			return 0.2126 * r + 0.7152 * g + 0.0722 * b;
		};
		const ratio = (a: string, b: string) => {
			const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
			return (x + 0.05) / (y + 0.05);
		};
		expect(new Set(DYN_COLORS).size).toBe(8);
		for (const c of DYN_COLORS) for (const bg of ['#ffffff', '#2d2d2d']) expect(ratio(c, bg)).toBeGreaterThan(3);
	});

	test('物体と一緒に回る力は、矢印も回る', () => {
		let d = ok(addForce(scene(), [0, 0]));
		d = ok(rotateBody(d, 'b1', 90));
		const still = forceTip(d, d.forces[0], 1);
		const turned = forceTip(d, { ...d.forces[0], follow: true }, 1);
		expect([still[0] > 1, Math.abs(still[1]) < 1e-9]).toEqual([true, true]);
		expect([Math.abs(turned[0]) < 1e-9, turned[1] > 1]).toEqual([true, true]);
	});

	test('全部の種類の部品を描いても、数でない座標を渡さない', () => {
		let d = ok(addSpring(scene(), [0, 0], [3, 0], { k: 100, c: 5 }));
		d = ok(addSpring(d, [0, 0], [0, 4], { k: 0, c: 5 }));
		d = ok(addRod(d, [3, 0], [3, 4]));
		d = ok(setPinMotor(ok(addPin(d, [0, 0])), 'p1', { rpm: -60, T: 5 }));
		d = ok(addPolygon(ok(addForce(d, [3, 0])), [[5, 0], [6, 0], [5, 1]], free));
		const bad: unknown[] = [];
		let calls = 0;
		const ctx = new Proxy({} as Record<string, unknown>, {
			get: (t, key: string) => key in t ? t[key] : (...args: unknown[]) => {
				calls++;
				if (args.some(a => typeof a === 'number' && !Number.isFinite(a))) bad.push([key, args]);
			},
			set: (t, key: string, v) => {
				t[key] = v;
				return true;
			},
		}) as unknown as CanvasRenderingContext2D;
		const theme = { fg: '#111', panel: '#fff', accent: '#0a0', warn: '#c60', font: 'sans-serif' };
		const samples = DYN_SAMPLES.map(s => s.make());
		for (const doc of [emptyDyn(), d, ...samples]) {
			drawDyn(ctx, doc, fitView(doc, 600, 400), { theme, selected: { kind: 'body', id: 'b1' }, ghost: { shape: circle(1), x: 0, y: 0 }, draft: [[0, 0], [1, 1]], cursor: [0, 0] });
		}
		expect(bad).toEqual([]);
		expect(calls).toBeGreaterThan(100);
	});
});

/** 等速で動く 1 つの物体（1 コマの計算に cost [ms] かかる） */
function fakeSim(cost = 0, failAt = Infinity) {
	let k = 0;
	const sim = {
		t: 0,
		status: 'ok' as 'ok' | 'fast',
		step() {
			k++;
			sim.t = k * DYN_FRAME;
			clock += cost;
			if (k >= failAt) sim.status = 'fast';
		},
		body: () => ({ x: k, y: 0, c: 1, s: 0, vx: 3, vy: 4, w: 0, ax: 0, ay: 0, turn: k * 0.1 }),
	};
	return sim;
}

let clock = 0;

/** 画面のコマを手で進める */
function frames() {
	let next: FrameRequestCallback | null = null;
	clock = 0;
	vi.spyOn(performance, 'now').mockImplementation(() => clock);
	vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
		next = cb;
		return 1;
	});
	vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {
		next = null;
	});
	return {
		run(n: number, dt: number) {
			for (let i = 0; i < n && next != null; i++) {
				const cb: FrameRequestCallback = next;
				next = null;
				clock = Math.max(clock, i === 0 ? clock : clock + dt);
				cb(clock);
			}
		},
		waiting: () => next != null,
	};
}

describe('再生', () => {
	const hooks = { onStep: () => {}, onFrame: () => {} };

	test('描く回数が違っても、同じ時間に同じ回数だけ進める', () => {
		for (const hz of [30, 60, 144]) {
			const f = frames();
			const sim = fakeSim();
			const p = new DynPlayer(sim, 1, hooks);
			p.play();
			f.run(hz * 2 + 1, 1000 / hz);
			// 2 秒で 120 回（始めの 1 コマと端数で 2 回まで違ってよい）
			expect(Math.abs(sim.t * 60 - 120)).toBeLessThanOrEqual(2);
			p.pause();
			expect(f.waiting()).toBe(false);
			vi.restoreAllMocks();
		}
	});

	test('0.25 倍なら 4 分の 1 だけ進み、描く位置は間をつなぐ', () => {
		const f = frames();
		const sim = fakeSim();
		const p = new DynPlayer(sim, 1, hooks);
		p.speed = 0.25;
		p.play();
		f.run(241, 1000 / 60);
		expect(Math.abs(sim.t * 60 - 60)).toBeLessThanOrEqual(2);
		const seen = new Set<number>();
		for (let i = 0; i < 8; i++) {
			f.run(2, 1000 / 60);
			seen.add(Math.round(p.pose(0).x * 4) / 4);
		}
		expect(seen.size).toBeGreaterThanOrEqual(6);
		vi.restoreAllMocks();
	});

	test('計算が遅ければ、1 コマ 25 ms までで切り上げ、続けば知らせる', () => {
		const f = frames();
		// 1 回に 30 ms かかる端末。50 ms ごとに描くと 3 回進めたいが、1 回で上限を超える
		const sim = fakeSim(30);
		const p = new DynPlayer(sim, 1, hooks);
		p.play();
		f.run(5, 50);
		expect(p.slow).toBe(false);
		f.run(30, 50);
		expect(p.slow).toBe(true);
		// 1 コマに 1 回は進む（止まらない）
		expect(sim.t * 60).toBeGreaterThan(30);
		p.pause();
		expect(p.slow).toBe(false);
		vi.restoreAllMocks();
	});

	test('計算が止まったら、再生も止まる', () => {
		const f = frames();
		const p = new DynPlayer(fakeSim(0, 10), 1, hooks);
		p.play();
		f.run(100, 1000 / 60);
		expect([p.playing, f.waiting(), p.sim.t * 60]).toEqual([false, false, 10]);
		p.play();
		expect(p.playing).toBe(false);
		vi.restoreAllMocks();
	});
});

describe('記録', () => {
	test('60 秒で止まり、間引いても山と谷が残る', () => {
		let k = 0;
		const rec = new DynRecorder(2);
		// 2 つ目の物体の x だけ、1,234 コマ目に 1 コマの山
		const sim = { body: (i: number) => ({ x: i === 1 && k === 1234 ? 9 : i, y: 0, c: 0, s: 1, vx: 3, vy: 4, w: 0, ax: 0, ay: -9.8, turn: k / 100 }) };
		for (; k < 4000; k++) rec.push(sim);
		expect([rec.count, rec.full]).toEqual([3601, true]);
		const s = rec.series(1, 'x');
		expect(s.length).toBeLessThanOrEqual(400);
		expect(Math.max(...s.map(p => p[1]))).toBe(9);
		expect(s.every((p, i) => i === 0 || p[0] > s[i - 1][0])).toBe(true);
		expect(rec.value(0, 'speed', 5)).toBe(5);
		expect(rec.value(0, 'accel', 5)).toBeCloseTo(9.8, 12);
		// 始めの向き 90° に、回った分を足す
		expect(rec.value(0, 'angle', 0)).toBeCloseTo(90, 10);
		expect(rec.value(0, 'angle', 100)).toBeCloseTo(90 + 180 / Math.PI, 10);
		expect(rec.series(5, 'x')).toEqual([]);
	});

	test('CSV は 1 行目が列の名前で、1 コマ 1 行', () => {
		const rec = new DynRecorder(1);
		const sim = { body: () => ({ x: 1 / 3, y: 0, c: 1, s: 0, vx: 3, vy: 4, w: 2, ax: 0, ay: 0, turn: 0 }) };
		rec.push(sim);
		rec.push(sim);
		const lines = rec.csv(0).trimEnd().split('\r\n');
		expect(lines).toHaveLength(3);
		expect(lines[0].split(',')).toHaveLength(11);
		expect(lines[1]).toBe('0,0.3333333,0,3,4,5,0,0,0,0,2');
		expect(lines[2].split(',')[0]).toBe('0.01666667');
	});
});

test('見本は、どれも読み直せて、物体の名前が引ける', () => {
	expect(DYN_SAMPLES.map(s => s.key)).toEqual(['mass', 'coupled', 'absorber', 'pendulum', 'slope', 'cradle', 'fourbar', 'cart']);
	for (const s of DYN_SAMPLES) {
		const d = s.make();
		expect(parseDyn(serializeDyn(d)).ok).toBe(true);
		for (const p of d.pins) expect(findBody(d, p.b.body) ?? findBody(d, p.a.body)).not.toBeNull();
	}
});
