/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// $[quartercar]（1/4 車モデル）と $[tire]（タイヤの摩擦円）の計算の試験（Mech-Misskey 2026.12.0-mech.8）

import { describe, expect, test } from 'vitest';
import type { QuartercarInput, QuartercarStep } from '@/utility/quartercar.js';
import type { TireInput } from '@/utility/tire.js';
import { QUARTERCAR_MAX_STEPS, QUARTERCAR_RANGES, invariantPoints, naturalFrequencies, parseQuartercar, quartercarGain, rmsOf, roadVelocityPsd, solveQuartercar, staticLoad, stepResponse } from '@/utility/quartercar.js';
import { TIRE_RANGES, fiala, frictionArc, lateralLimit, parseTire, slideAngle, solveTire } from '@/utility/tire.js';

const SAMPLE = 'ms=350 mu=40 ks=20 cs=1.5 kt=200';

function car(source: string): QuartercarInput {
	const p = parseQuartercar(source);
	if (p.kind !== 'ok') throw new Error(`読めない: ${source} (${p.code} ${p.key ?? ''})`);
	return p.input;
}

function tire(source: string): TireInput {
	const p = parseTire(source);
	if (p.kind !== 'ok') throw new Error(`読めない: ${source} (${p.code} ${p.key ?? ''})`);
	return p.input;
}

function codeOf(p: { kind: string; code?: string; key?: string }): string {
	return p.kind === 'error' ? `${p.code}${p.key != null ? `:${p.key}` : ''}` : 'ok';
}

function expectRel(actual: number, expected: number, tol: number) {
	expect(Math.abs(actual / expected - 1), `${actual} と ${expected}`).toBeLessThanOrEqual(tol);
}

type C = [number, number];
const mul = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const sub = (a: C, b: C): C => [a[0] - b[0], a[1] - b[1]];
const div = (a: C, b: C): C => {
	const d = b[0] ** 2 + b[1] ** 2;
	return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
};
const abs = (a: C) => Math.hypot(a[0], a[1]);

/** 運動方程式の 2 元の連立方程式をクラメルの公式で解いた周波数応答（実装の、展開した分母の式とは別の道） */
function direct(i: QuartercarInput, w: number) {
	const link: C = [i.ks, i.cs * w];
	const a11: C = [i.ks - i.ms * w * w, i.cs * w];
	const a22: C = [i.ks + i.kt - i.mu * w * w, i.cs * w];
	const det = sub(mul(a11, a22), mul(link, link));
	const zs = div(mul(link, [i.kt, 0]), det);
	const zu = div(mul(a11, [i.kt, 0]), det);
	return { accel: w * w * abs(zs), stroke: abs(sub(zs, zu)), load: i.kt * abs(sub([1, 0], zu)) };
}

/** 路面の高さ 1 の段差を、4 次のルンゲ・クッタ法で解く（実装の行列の指数関数とは別の道） */
function rk4(i: QuartercarInput, tEnd: number, dt: number) {
	const f = (x: number[]) => {
		const s = i.ks * (x[0] - x[2]) + i.cs * (x[1] - x[3]);
		return [x[1], -s / i.ms, x[3], (s - i.kt * (x[2] - 1)) / i.mu];
	};
	let x = [0, 0, 0, 0];
	let bodyMax = 0;
	let strokeMax = 0;
	let wheelMax = 0;
	const at = (k: number[], h: number) => x.map((v, j) => v + h * k[j]);
	for (let n = 0; n < Math.round(tEnd / dt); n++) {
		const k1 = f(x);
		const k2 = f(at(k1, dt / 2));
		const k3 = f(at(k2, dt / 2));
		const k4 = f(at(k3, dt));
		x = x.map((v, j) => v + dt / 6 * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]));
		bodyMax = Math.max(bodyMax, x[0]);
		strokeMax = Math.max(strokeMax, Math.abs(x[0] - x[2]));
		wheelMax = Math.max(wheelMax, x[2]);
	}
	return { x, bodyMax, strokeMax, unload: i.kt * (wheelMax - 1) };
}

function stepOk(i: QuartercarInput): QuartercarStep {
	const s = stepResponse(i);
	if (typeof s === 'string') throw new Error(s);
	return s;
}

describe('quartercar の読み方', () => {
	test('単位を SI に直す。bump を書かなければ 10 mm', () => {
		expect(car(SAMPLE)).toEqual({ ms: 350, mu: 40, ks: 20000, cs: 1500, kt: 200000, bump: 0.01, road: null });
		const i = car(`${SAMPLE} bump=50 gd=16 v=20`);
		expect(i.bump).toBeCloseTo(0.05, 15);
		expect(i.road!.gd).toBeCloseTo(16e-6, 15);
		expect(i.road!.v).toBe(20);
	});

	test('要る値が無い・0・負・無限大・範囲の外・知らない名前・片方だけ', () => {
		const code = (s: string) => codeOf(parseQuartercar(s));
		expect(code('')).toBe('missing:ms');
		expect(code('ms=350 mu=40 ks=20 cs=1.5')).toBe('missing:kt');
		for (const key of ['ms', 'mu', 'ks', 'cs', 'kt'] as const) {
			for (const v of ['0', '-1', '1e30']) expect(code(SAMPLE.replace(new RegExp(`${key}=\\S+`), `${key}=${v}`))).toBe(`range:${key}`);
			for (const v of ['Infinity', 'NaN', 'abc', '']) expect(code(SAMPLE.replace(new RegExp(`${key}=\\S+`), `${key}=${v}`))).toBe(`option:${key}`);
		}
		expect(code(`${SAMPLE} bump=0`)).toBe('range:bump');
		expect(code(`${SAMPLE} gd=16`)).toBe('pair');
		expect(code(`${SAMPLE} v=20`)).toBe('pair');
		expect(code(`${SAMPLE} c=1`)).toBe('option:c');
		expect(code(`${SAMPLE} ms=1`)).toBe('syntax');
		expect(code(`350 ${SAMPLE}`)).toBe('syntax');
		expect(code(`${SAMPLE} ${' '.repeat(400)}`)).toBe('tooLong');
		expect(code(undefined as unknown as string)).toBe('tooLong');
	});
});

describe('quartercar の周波数応答', () => {
	test('運動方程式を直接解いたものと合う', () => {
		const i = car(SAMPLE);
		for (const w of [0.1, 3, 7.2, 20, 74, 300, 5000]) {
			const g = quartercarGain(i, w);
			const d = direct(i, w);
			expectRel(g.accel, d.accel, 1e-9);
			expectRel(g.stroke, d.stroke, 1e-9);
			// 遅い所の接地荷重は、比べる側の 1 − Zu/Zr が桁落ちする
			expectRel(g.load, d.load, 1e-6);
		}
	});

	test('固有振動数は、減衰の無い連立方程式の行列式を 0 にする', () => {
		const i = car(SAMPLE);
		const [w1, w2] = naturalFrequencies(i);
		expect(w1).toBeLessThan(w2);
		for (const w of [w1, w2]) {
			const det = (i.ks - i.ms * w * w) * (i.ks + i.kt - i.mu * w * w) - i.ks ** 2;
			expect(Math.abs(det) / (i.ks * i.kt)).toBeLessThan(1e-9);
		}
		// タイヤがとても硬く車輪が軽いと、車体だけの 1 自由度の √(ks/ms) に近づく
		const hard = car('ms=350 mu=1 ks=20 cs=1.5 kt=100000');
		expectRel(naturalFrequencies(hard)[0], Math.sqrt(20000 / 350), 2e-4);
	});

	test('不変点: ばねとダンパを変えても、√(kt/mu) で加速度は kt/ms、√(kt/(ms+mu)) でストロークは (ms+mu)/ms', () => {
		for (const src of [SAMPLE, 'ms=350 mu=40 ks=5 cs=0.2 kt=200', 'ms=350 mu=40 ks=80 cs=9 kt=200']) {
			const i = car(src);
			expectRel(quartercarGain(i, Math.sqrt(200000 / 40)).accel, 200000 / 350, 1e-9);
			expectRel(quartercarGain(i, Math.sqrt(200000 / 390)).stroke, 390 / 350, 1e-9);
			const inv = invariantPoints(i);
			expectRel(inv.accel.w, Math.sqrt(5000), 1e-12);
			expectRel(inv.stroke.gain, 390 / 350, 1e-12);
		}
	});
});

describe('quartercar の実効値', () => {
	test('閉じた式が、周波数応答の 2 乗の数値積分と合う', () => {
		for (const src of [SAMPLE, 'ms=200 mu=60 ks=90 cs=0.4 kt=150', 'ms=0.35 mu=0.05 ks=0.5 cs=0.005 kt=5']) {
			const i = car(src);
			const g = 0.01;
			const sum = { accel: 0, stroke: 0, load: 0 };
			const n = 40000;
			const [lo, hi] = [Math.log(1e-3), Math.log(1e7)];
			for (let k = 0; k < n; k++) {
				const w = Math.exp(lo + (hi - lo) * (k + 0.5) / n);
				const d = direct(i, w);
				// 路面の速度に対する応答は、変位に対する応答の 1/w
				for (const q of ['accel', 'stroke', 'load'] as const) sum[q] += (d[q] / w) ** 2 * w * (hi - lo) / n;
			}
			const r = rmsOf(i, g);
			// 片側の密度 g [/Hz] の白色雑音: σ² = g ∫₀^∞ |H|² dω/(2π)
			for (const q of ['accel', 'stroke', 'load'] as const) expectRel(r[q], Math.sqrt(g * sum[q] / (2 * Math.PI)), 2e-4);
		}
	});

	test('路面の速度のパワースペクトル密度は 4π² Gd n0² v', () => {
		// 4π² × 16e-6 × 0.01 × 20 = 1.2633e-4
		expectRel(roadVelocityPsd({ gd: 16e-6, v: 20 }), 1.26331e-4, 1e-5);
	});

	test('実効値の 3 倍が静的な荷重を超えたら知らせる', () => {
		expect(solveQuartercar(car(`${SAMPLE} gd=16 v=20`))!.rms!.lift).toBe(false);
		const rough = solveQuartercar(car(`${SAMPLE} gd=1024 v=30`))!;
		expect(3 * rough.rms!.load).toBeGreaterThan(staticLoad(car(SAMPLE)));
		expect(rough.rms!.lift).toBe(true);
		expect(solveQuartercar(car(SAMPLE))!.rms).toBeNull();
	});
});

describe('quartercar の段差', () => {
	test('ルンゲ・クッタ法と合う', () => {
		for (const src of [SAMPLE, 'ms=0.35 mu=0.05 ks=0.5 cs=0.005 kt=5', 'ms=350 mu=40 ks=20 cs=20 kt=200']) {
			const i = car(src);
			const s = stepOk(i);
			const r = rk4(i, s.tEnd, s.tEnd / 40000);
			expectRel(s.bodyMax, r.bodyMax, 1e-3);
			expectRel(s.strokeMax, r.strokeMax, 2e-3);
			expectRel(s.unload, r.unload, 5e-3);
			expect(Math.abs(s.body[s.body.length - 1][1] - r.x[0])).toBeLessThan(1e-6);
			expect(s.settled).toBe(true);
		}
	});

	test('見本の車は約 54 mm の段差でタイヤが離れる', () => {
		const r = solveQuartercar(car(`${SAMPLE} bump=53`))!;
		expect(r.liftBump! * 1000).toBeGreaterThan(53.5);
		expect(r.liftBump! * 1000).toBeLessThan(54.5);
		expect(r.bumpLift).toBe(false);
		expect(solveQuartercar(car(`${SAMPLE} bump=55`))!.bumpLift).toBe(true);
	});

	test('減衰が小さいと、見ている時間の中では整定しない', () => {
		expect(stepOk(car('ms=350 mu=40 ks=20 cs=0.01 kt=200')).settled).toBe(false);
	});

	test('図の点は 600 個ほどまでに減らし、山は残す', () => {
		const s = stepOk(car('ms=25818 mu=9009 ks=1 cs=0.0118 kt=700'));
		expect(s.body.length).toBeLessThanOrEqual(602);
		expect(Math.max(...s.body.map(p => p[1]))).toBe(s.bodyMax);
		for (let k = 1; k < s.wheel.length; k++) expect(s.wheel[k][0]).toBeGreaterThan(s.wheel[k - 1][0]);
	});

	test('速い応答と遅い応答の差が大きくても、段差の最後の高さに届く。大きすぎるものは描かない', () => {
		// 車体の遅い時定数 cs/ks = 500 s と、車輪の速い cs/mu = 2e5 /s。遅い応答の残りは (ks ms/cs²)e⁻⁵ で 1e-6 より小さいので、差は丸めの誤差
		const s = stepOk(car('ms=50 mu=0.005 ks=0.002 cs=1 kt=100'));
		expect(s.tEnd).toBeGreaterThan(2400);
		expect(s.settled).toBe(true);
		expect(Math.abs(s.body[s.body.length - 1][1] - 1)).toBeLessThan(1e-5);
		expect(stepResponse(car('ms=1 mu=0.005 ks=0.001 cs=5000 kt=100000'))).toBe('stiff');
	});

	test('範囲の端のどの組み合わせでも、有限の数で終わり、段の数は上限まで', () => {
		const R = QUARTERCAR_RANGES;
		for (let bits = 0; bits < 32; bits++) {
			const src = (['ms', 'mu', 'ks', 'cs', 'kt'] as const).map((k, j) => `${k}=${(bits >> j) & 1 ? R[k].max : R[k].min}`).join(' ');
			const r = solveQuartercar(car(`${src} bump=${R.bump.max} gd=${R.gd.max} v=${R.v.max}`));
			expect(r, src).not.toBeNull();
			expect(r!.freqs.every(f => Number.isFinite(f) && f > 0), src).toBe(true);
			expect([r!.rms!.accel, r!.rms!.stroke, r!.rms!.load].every(v => Number.isFinite(v) && v > 0), src).toBe(true);
			expect(r!.sweep.every(p => Object.values(p.gain).every(v => Number.isFinite(v) && v > 0)), src).toBe(true);
			expect(r!.stepNone === null || r!.stepNone === 'stiff', src).toBe(true);
			if (r!.step != null) expect(r!.step.body.every(p => p.every(Number.isFinite)), src).toBe(true);
		}
		expect(QUARTERCAR_MAX_STEPS).toBeLessThanOrEqual(20000);
	});
});

describe('tire の読み方', () => {
	test('見本と、書かないときの値', () => {
		expect(tire('Fz=4000 C=60 mu=0.9 Fx=0,1500,3000')).toEqual({ Fz: 4000, C: 60, mu: 0.9, Fx: [0, 1500, 3000] });
		expect(tire('Fz=4000 C=60')).toEqual({ Fz: 4000, C: 60, mu: 0.9, Fx: [0] });
		expect(tire('Fz=4000 C=60 Fx=-2000,-0').Fx).toEqual([-2000, 0]);
	});

	test('読めない入力', () => {
		const code = (s: string) => codeOf(parseTire(s));
		expect(code('')).toBe('missing:Fz');
		expect(code('Fz=4000')).toBe('missing:C');
		expect(code('Fz=0 C=60')).toBe('range:Fz');
		expect(code('Fz=4000 C=-60')).toBe('range:C');
		expect(code('Fz=4000 C=60 mu=0')).toBe('range:mu');
		expect(code('Fz=Infinity C=60')).toBe('option:Fz');
		expect(code('Fz=4000 C=60 fx=0')).toBe('option:fx');
		expect(code('Fz=4000 C=60 Fx=0,,1')).toBe('option:Fx');
		expect(code('Fz=4000 C=60 Fx=')).toBe('option:Fx');
		expect(code('Fz=4000 C=60 Fx=0,1,2,3,4')).toBe('ok');
		expect(code('Fz=4000 C=60 Fx=0,1,2,3,4,5')).toBe('count:Fx');
		expect(code('Fz=4000 C=60 Fz=3000')).toBe('syntax');
		expect(code('Fz=4000 C=60 4000')).toBe('syntax');
		expect(code('Fz=4000 C=60 Fx=' + '1,'.repeat(300))).toBe('tooLong');
	});

	test('縦の力が摩擦の限界以上なら断る（ちょうどでも、制動でも）', () => {
		for (const fx of ['4000', '4500', '-4000']) {
			const p = parseTire(`Fz=4000 C=60 mu=1 Fx=0,${fx}`);
			expect(p).toEqual({ kind: 'error', code: 'limit', key: 'Fx', value: 4000 });
		}
		expect(parseTire('Fz=4000 C=60 mu=1 Fx=3999.999').kind).toBe('ok');
	});
});

describe('tire の計算', () => {
	/** 原典の形（展開したままの 3 次式） */
	const original = (alpha: number, c: number, f: number) => {
		const t = Math.tan(alpha);
		return c * t - c ** 2 * Math.abs(t) * t / (3 * f) + c ** 3 * t ** 3 / (27 * f ** 2);
	};

	test('展開した形と合う。小さい滑り角での傾きはコーナリングパワー', () => {
		for (const a of [-0.1, 0.01, 0.05, 0.12, 0.17]) expectRel(fiala(a, 60000, 3600), original(a, 60000, 3600), 1e-12);
		expectRel(fiala(1e-6, 60000, 3600) / 1e-6, 60000, 1e-4);
		expect(fiala(-0.05, 60000, 3600)).toBe(-fiala(0.05, 60000, 3600));
	});

	test('滑り始めの角で摩擦の限界につながり、その先は一定', () => {
		// tan α = 3 × 3600 / 60000 = 0.18 → 10.204°
		const a = slideAngle(60000, 3600);
		expect(a * 180 / Math.PI).toBeCloseTo(10.204, 3);
		expectRel(fiala(a, 60000, 3600), 3600, 1e-12);
		expectRel(fiala(a - 1e-6, 60000, 3600), 3600, 1e-9);
		expect(fiala(a + 0.2, 60000, 3600)).toBe(3600);
		// 滑り始めの半分の tan では 1 − (1/2)³ = 7/8
		expectRel(fiala(Math.atan(0.09), 60000, 3600), 3600 * 7 / 8, 1e-12);
	});

	test('縦の力があるときの横力の最大は、摩擦円の上', () => {
		// 3-4-5 の直角三角形
		expectRel(lateralLimit({ Fz: 5000, mu: 1 }, 3000), 4000, 1e-12);
		expectRel(lateralLimit({ Fz: 5000, mu: 1 }, -3000), 4000, 1e-12);
		const r = solveTire(tire('Fz=4000 C=60 mu=0.9 Fx=0,1500,3000'));
		expect(r.limit).toBeCloseTo(3600, 9);
		for (const c of r.curves) {
			expectRel(Math.hypot(c.fx, c.fMax), 3600, 1e-12);
			expect(Math.max(...c.points.map(p => p[1]))).toBeCloseTo(c.fMax, 6);
			for (let k = 1; k < c.points.length; k++) {
				expect(c.points[k][0]).toBeGreaterThanOrEqual(c.points[k - 1][0]);
				expect(c.points[k][1]).toBeGreaterThanOrEqual(c.points[k - 1][1] - 1e-9);
			}
		}
		for (const [x, y] of frictionArc(3600)) expectRel(Math.hypot(x, y), 3600, 1e-12);
	});

	test('範囲の端でも有限の数で、横力は 0 以上で最大を超えない', () => {
		const R = TIRE_RANGES;
		for (const Fz of [R.Fz.min, R.Fz.max]) for (const C of [R.C.min, R.C.max]) for (const mu of [R.mu.min, R.mu.max]) {
			const near = Fz * mu * (1 - 1e-12);
			const r = solveTire(tire(`Fz=${Fz} C=${C} mu=${mu} Fx=0,${near},${-near}`));
			expect(r.alphaMax).toBeGreaterThan(0);
			expect(r.alphaMax).toBeLessThan(Math.PI / 2);
			for (const c of r.curves) {
				expect(c.fMax).toBeGreaterThan(0);
				expect(c.points.length).toBeLessThan(140);
				expect(c.points.every(([a, f]) => Number.isFinite(a) && f >= 0 && f <= c.fMax * (1 + 1e-12))).toBe(true);
			}
		}
	});
});
