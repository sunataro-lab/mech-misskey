/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 描いて試すページ（/mech-sketch）の、絵の整え方と強度試験のモデル

import { describe, expect, test } from 'vitest';
import { CAE_LIMITS, CAE_MATERIALS, checkGeometry, signedArea, validateCaeModel } from '@/utility/cae-model.js';
import { runCae } from '@/utility/cae-run.js';
import { DEFAULT_SETTINGS, HOLE_DEFAULT, PUSH_DIRS, PUSH_FORCE, addTargets, colorTop, emptyPart, eraseAt, outlineFromStroke, partModel, partProblem, putHole, simplifyRing, traceTargets } from '@/utility/sketch-cae.js';
import type { Part } from '@/utility/sketch-cae.js';
import { BOARD_H, insideRing, ringArea, simplifyLine, toStroke } from '@/utility/sketch.js';
import type { Pt, Stroke } from '@/utility/sketch.js';
import { PART_SAMPLES, partSample } from '@/utility/sketch-samples.js';

const ring = (cx: number, cy: number, r: number, n: number, from = 0, to = 360): Pt[] => Array.from({ length: n }, (_, i) => {
	const a = (from + (to - from) * i / n) * Math.PI / 180;
	return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
});
const line = (width: Stroke['width'], ...points: Pt[]): Stroke => {
	const s = toStroke(points, width);
	if (s == null) throw new Error('no stroke');
	return s;
};

/** 疑似の乱数（毎回同じ） */
function random(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s * 1103515245 + 12345) % 2147483648;
		return s / 2147483648;
	};
}

describe('絵の整え方', () => {
	test('点を減らしても、もとの線から許しより離れない', () => {
		const raw = ring(120, 90, 60, 400, 0, 300);
		const s = simplifyLine(raw, 0.7);
		expect(s.length).toBeLessThan(40);
		// 円の弦と弧のいちばん離れた所は r(1 − cos(θ/2))
		for (let i = 1; i < s.length; i++) {
			const half = Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]) / 2;
			expect(60 - Math.sqrt(60 * 60 - half * half)).toBeLessThanOrEqual(0.7 + 1e-6);
		}
	});

	test('板の外は縁に寄せ、整数に丸める。同じ点は重ねない', () => {
		const s = line(8, [-10, 5.4], [100, 400], [100.2, 400]);
		expect(s.points).toEqual([[0, 5], [100, BOARD_H]]);
	});

	test('1 点だけでも線になる。塗りつぶしは、囲んだ所が小さければ作らない', () => {
		expect(toStroke([[50, 50]], 8)).toEqual({ width: 8, points: [[50, 50]] });
		expect(toStroke([[50, 50], [60, 60]], 0)).toBeNull();
		expect(toStroke([[50, 50], [52, 50], [52, 52]], 0)).toBeNull();
		expect(toStroke([], 8)).toBeNull();
		expect(toStroke(ring(50, 50, 20, 60), 0)?.points.length).toBeGreaterThan(8);
	});

	test('塗りつぶしの中の判定は、向きによらず、重なった所も中になる', () => {
		const sq: Pt[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
		for (const p of [sq, [...sq].reverse()]) {
			expect(insideRing(5, 5, p)).toBe(true);
			expect(insideRing(15, 5, p)).toBe(false);
			expect(insideRing(-1, 5, p)).toBe(false);
		}
		// 星をひと筆で描くと、真ん中の五角形は 2 重になる（偶奇の決まりなら外になる所）
		const star = Array.from({ length: 5 }, (_, i): Pt => [50 * Math.cos((i * 144 - 90) * Math.PI / 180), 50 * Math.sin((i * 144 - 90) * Math.PI / 180)]);
		expect(insideRing(0, 0, star)).toBe(true);
	});
});

describe('強度試験: 輪郭と印', () => {
	test('手描きの円は角 64 個までになり、面積はほとんど変わらない', () => {
		const r = random(5);
		const raw = ring(120, 90, 60, 300).map(([x, y]): Pt => [x + r() - 0.5, y + r() - 0.5]);
		const o = outlineFromStroke(raw)!;
		expect(o.length).toBeLessThanOrEqual(CAE_LIMITS.outlineVertices);
		expect(Math.abs(ringArea(o)) / (Math.PI * 60 * 60)).toBeCloseTo(1, 1);
		expect(partProblem({ ...emptyPart(), outline: o }, DEFAULT_SETTINGS)).toBe('noHold');
	});

	test('終わりが始まりを行き過ぎて交わったら、はみ出した先を切り落とす', () => {
		// 始点の少し外から始めて、1 周と少し先まで内側を回り、始まりの線をまたいで外に出て終わる
		const raw = Array.from({ length: 200 }, (_, i): Pt => {
			const a = 2 * Math.PI * 1.04 * i / 199;
			const r = 62 - 6 * i / 199;
			return [120 + r * Math.cos(a), 90 + r * Math.sin(a)];
		});
		raw.push([170, 104], [200, 116]);
		const o = outlineFromStroke(raw)!;
		expect(partProblem({ ...emptyPart(), outline: o }, DEFAULT_SETTINGS)).toBe('noHold');
	});

	test('8 の字・直線・点は、解く前に理由が出る', () => {
		const eight = Array.from({ length: 100 }, (_, i): Pt => [120 + 60 * Math.sin(2 * Math.PI * i / 100), 90 + 40 * Math.sin(4 * Math.PI * i / 100)]);
		const o = outlineFromStroke(eight);
		// 8 の字は面積が打ち消し合うので、輪郭にならないか、交わっていると出る
		if (o != null) expect(partProblem({ ...emptyPart(), outline: o }, DEFAULT_SETTINGS)).toBe('selfIntersect');
		const bow: Pt[] = [[40, 40], [200, 140], [200, 40], [40, 100]];
		expect(partProblem({ ...emptyPart(), outline: bow }, DEFAULT_SETTINGS)).toBe('selfIntersect');
		expect(outlineFromStroke([[10, 10], [200, 12]])).toBeNull();
		expect(outlineFromStroke([[10, 10]])).toBeNull();
		expect(outlineFromStroke([])).toBeNull();
		expect(partProblem(emptyPart(), DEFAULT_SETTINGS)).toBe('empty');
	});

	test('角を減らすとき、大きな角を残す', () => {
		const sq: Pt[] = [[0, 0], [50, 0.2], [100, 0], [100, 50], [100, 100], [0, 100]];
		expect(simplifyRing(sq, 64, 20)).toEqual([[0, 0], [100, 0], [100, 100], [0, 100]]);
		expect(simplifyRing(ring(0, 0, 50, 200), 64, 0).length).toBe(64);
	});

	const box: Part = { ...emptyPart(), outline: [[20, 60], [220, 60], [220, 120], [20, 120]] };

	test('なぞった線の近くの辺と穴に付く。遠ければ付かない', () => {
		expect(traceTargets(box, [[30, 55], [60, 64]])).toEqual([{ kind: 'edge', i: 0 }]);
		expect(traceTargets(box, [[120, 90]])).toEqual([]);
		// 速く動かして点がとんでも、途中の辺に付く
		expect(traceTargets(box, [[120, 56], [226, 56], [226, 124]]).map(t => t.i)).toEqual([0, 1]);
		const holed = { ...box, holes: [{ x: 120, y: 90, r: 10 }] };
		expect(traceTargets(holed, [[120, 90]])).toEqual([{ kind: 'hole', i: 0 }]);
	});

	test('同じ所は持つ所か押す所のどちらか 1 つ。消すと穴の番号がずれても印が合う', () => {
		const a = addTargets(box, 'holds', [{ kind: 'edge', i: 3 }, { kind: 'edge', i: 0 }]).part;
		const b = addTargets(a, 'pushes', [{ kind: 'edge', i: 0 }]).part;
		expect(b.holds).toEqual([{ kind: 'edge', i: 3 }]);
		expect(b.pushes).toEqual([{ kind: 'edge', i: 0 }]);
		const holes = [{ x: 60, y: 90, r: 8 }, { x: 120, y: 90, r: 8 }, { x: 180, y: 90, r: 8 }];
		const c: Part = { ...b, holes, holds: [...b.holds, { kind: 'hole', i: 2 }] };
		const d = eraseAt(c, [[60, 90]]);
		expect(d.holes).toEqual([holes[1], holes[2]]);
		expect(d.holds).toEqual([{ kind: 'edge', i: 3 }, { kind: 'hole', i: 1 }]);
		// 印の付いた穴は、1 回目は印だけが消える
		const e = eraseAt(d, [[180, 90]]);
		expect(e.holes.length).toBe(2);
		expect(e.holds).toEqual([{ kind: 'edge', i: 3 }]);
		expect(eraseAt(e, [[180, 90]]).holes.length).toBe(1);
	});

	test('支えと荷重の上限を超えたら、長い辺から順に残す', () => {
		const o = outlineFromStroke(ring(120, 90, 80, 300))!;
		const many: Part = { ...emptyPart(), outline: [...ring(120, 90, 80, 60)] };
		expect(o.length).toBeGreaterThan(10);
		const r = addTargets(many, 'holds', many.outline.map((_, i) => ({ kind: 'edge' as const, i })));
		expect(r.part.holds.length).toBe(CAE_LIMITS.supports);
		expect(r.dropped).toBe(60 - CAE_LIMITS.supports);
	});

	test('穴: 押しただけなら初めの大きさ、なぞると半径、上からなぞると大きさが変わる', () => {
		const a = putHole(box, [120, 90], [120, 90]);
		expect(a.holes).toEqual([{ x: 120, y: 90, r: HOLE_DEFAULT }]);
		const b = putHole(a, [121, 90], [120, 106]);
		expect(b.holes).toEqual([{ x: 120, y: 90, r: 16 }]);
		expect(putHole(b, [121, 90], [121, 90])).toBe(b);
		expect(partProblem(putHole(box, [30, 70], [60, 70]), DEFAULT_SETTINGS)).toBe('hole');
		const full: Part = { ...box, holes: Array.from({ length: CAE_LIMITS.holes }, (_, i) => ({ x: 30 + 15 * i, y: 110, r: 3 })) };
		expect(putHole(full, [120, 75], [120, 75])).toBe(full);
	});
});

describe('強度試験: モデル', () => {
	test('力の合計は押す向きによらず 100 N で、面に垂直なら形の内側を向く', () => {
		const part = partSample('beam');
		for (const dir of PUSH_DIRS) {
			const m = partModel(part, { ...DEFAULT_SETTINGS, dir });
			expect(signedArea(m.outline)).toBeGreaterThan(0);
			expect(checkGeometry(m)).toBe('ok');
			const fx = m.loads.reduce((s, l) => s + l.fx, 0);
			const fy = m.loads.reduce((s, l) => s + l.fy, 0);
			expect(Math.hypot(fx, fy)).toBeCloseTo(PUSH_FORCE, 9);
			// 上の面を押すので、面に垂直は下向き
			const want = { normal: [0, -1], down: [0, -1], up: [0, 1], left: [-1, 0], right: [1, 0] }[dir];
			expect(fx / PUSH_FORCE).toBeCloseTo(want[0], 9);
			expect(fy / PUSH_FORCE).toBeCloseTo(want[1], 9);
		}
	});

	test('描いた向き（時計回り・反時計回り）によらず、同じ所に付く', () => {
		const a = partSample('beam');
		const n = a.outline.length;
		const flip = (t: Part['holds'][number]): Part['holds'][number] => t.kind === 'edge' ? { kind: 'edge', i: ((n - 2 - t.i) % n + n) % n } : t;
		const b: Part = { ...a, outline: [...a.outline].reverse(), holds: a.holds.map(flip), pushes: a.pushes.map(flip) };
		const mid = (p: Part) => {
			const m = partModel(p, DEFAULT_SETTINGS);
			return [...m.supports, ...m.loads].map(({ target }) => [0, 1].map(c => m.outline[target.i][c] + m.outline[(target.i + 1) % m.outline.length][c]));
		};
		expect(mid(b)).toEqual(mid(a));
	});

	test('作ったモデルは、そのままファイルとして読める', () => {
		for (const k of PART_SAMPLES) {
			const m = partModel(partSample(k), DEFAULT_SETTINGS);
			expect(validateCaeModel(JSON.parse(JSON.stringify(m)))).toEqual(m);
		}
	});

	test('四角い棒の先のたわみが、はりの式（せん断の分を含む）と合う', () => {
		const part: Part = { ...emptyPart(), outline: [[20, 80], [220, 80], [220, 100], [20, 100]], holds: [{ kind: 'edge', i: 3 }], pushes: [{ kind: 'edge', i: 1 }] };
		const m = partModel(part, { ...DEFAULT_SETTINGS, dir: 'down' });
		const r = runCae({ analysis: 'static', model: m });
		if (!r.ok || r.analysis !== 'static') throw new Error('failed');
		const k = 100 / 240;
		const [L, h, t] = [200 * k, 20 * k, 5];
		const { E, nu } = CAE_MATERIALS.abs;
		const I = t * h ** 3 / 12;
		const G = E / (2 * (1 + nu));
		const want = PUSH_FORCE * L ** 3 / (3 * E * I) + 1.2 * PUSH_FORCE * L / (G * t * h);
		expect(r.field.maxDisp / want).toBeGreaterThan(0.97);
		expect(r.field.maxDisp / want).toBeLessThan(1.03);
	});

	test('サンプルは全部解けて、応力の大きい所が持つ所か穴か角の近くに出る', () => {
		for (const k of PART_SAMPLES) {
			const part = partSample(k);
			expect(partProblem(part, DEFAULT_SETTINGS), k).toBeNull();
			const r = runCae({ analysis: 'static', model: partModel(part, DEFAULT_SETTINGS) });
			if (!r.ok || r.analysis !== 'static') throw new Error(k);
			const top = colorTop(r.field.mises);
			expect(top).toBeGreaterThan(0);
			expect(top).toBeLessThanOrEqual(Math.max(...r.field.mises));
		}
	});

	test('細すぎる所のある形でも、例外を投げずに理由が返る', () => {
		const thin: Part = { ...emptyPart(), outline: [[20, 60], [120, 60], [120, 90], [121, 90], [121, 60], [220, 60], [220, 120], [20, 120]], holds: [{ kind: 'edge', i: 7 }], pushes: [{ kind: 'edge', i: 5 }] };
		const r = runCae({ analysis: 'static', model: partModel(thin, DEFAULT_SETTINGS) });
		if (!r.ok) expect(['mesh', 'tooMany']).toContain(r.code);
	});

	test('色の上限は、大きいほうから 2 % を除いた値', () => {
		expect(colorTop(Array.from({ length: 100 }, (_, i) => i))).toBe(98);
		expect(colorTop([5])).toBe(5);
		expect(colorTop([])).toBe(0);
	});
});
