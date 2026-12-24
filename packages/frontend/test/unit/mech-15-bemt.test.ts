/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2026.12.0-mech.8 の風車（$[windturbine]）とプロペラ（$[prop]）の計算

import { describe, expect, test } from 'vitest';
import type { Polar } from '@/utility/bemt.js';
import { airfoilCacheSize, airfoilTable, BETZ, BLADE_SECTIONS, bladesOverlap, idealTurbineCp, makeBlade, optimalShape, POLAR_CACHE_MAX, propIdealEfficiency, propPoint, turbinePoint } from '@/utility/bemt.js';
import { parseProp, PITCH_RATIO, PROP_RANGES, solveProp } from '@/utility/prop-bemt.js';
import { HUB_RATIO, parseWindturbine, solveWindturbine, WINDTURBINE_RANGES } from '@/utility/windturbine.js';
import { naca4Params } from '@/utility/naca4.js';
import { simpleAero, solveAirfoil } from '@/utility/panel.js';

const DEG = Math.PI / 180;

/** 薄翼の傾きで、抗力が無い翼型 */
const thin: Polar = (alpha, out) => {
	out.cl = 2 * Math.PI * alpha;
	out.cd = 0;
};

/** 種を決めた乱数（線形合同法） */
function lcg(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s * 1103515245 + 12345) % 2147483648;
		return s / 2147483648;
	};
}

function wind(src: string) {
	const p = parseWindturbine(src);
	if (p.kind === 'error') throw new Error(`${p.code} ${p.key}`);
	const r = solveWindturbine(p.input);
	if (typeof r === 'string') throw new Error(r);
	return { input: p.input, r };
}

function prop(src: string) {
	const p = parseProp(src);
	if (p.kind === 'error') throw new Error(`${p.code} ${p.key}`);
	const r = solveProp(p.input);
	if (typeof r === 'string') throw new Error(r);
	return { input: p.input, r };
}

/** 入れ子の中まで、数がすべて有限か */
function allFinite(v: unknown): boolean {
	if (typeof v === 'number') return Number.isFinite(v);
	if (v != null && typeof v === 'object') return Object.values(v).every(allFinite);
	return true;
}

/** 範囲いっぱいの乱数。端の値も混ぜ、範囲が広いときは対数で選ぶ */
function pick(rand: () => number, min: number, max: number): number {
	const u = rand();
	if (u < 0.08) return min;
	if (u > 0.92) return max;
	const t = rand();
	return min > 0 && max / min > 50 ? min * (max / min) ** t : min + (max - min) * t;
}

const FOILS = ['0006', '0009', '0012', '0015', '0018', '0021', '1408', '2409', '2412', '2415', '4409', '4412', '4415', '4418', '6409', '6412'];

describe('理想の風車', () => {
	// 教科書（Manwell ほか, Wind Energy Explained の後流の回転を入れた理想の風車の表）の値
	test.each([[1, 0.416], [2, 0.511], [5, 0.570], [10, 0.585]])('周速比 %d の出力係数', (tsr, cp) => {
		// 表は 3 桁なので、最後の桁の 1 つ分までの差は許す
		expect(Math.abs(idealTurbineCp(tsr) - cp)).toBeLessThan(0.001);
	});

	test('a を求めて半径方向に数値積分した値と合う', () => {
		for (const tsr of [0.5, 1, 3, 7, 20]) {
			const n = 4000;
			let sum = 0;
			for (let i = 0; i < n; i++) {
				const x = (i + 0.5) / n * tsr;
				let lo = 0.25;
				let hi = 1 / 3;
				for (let k = 0; k < 60; k++) {
					const a = (lo + hi) / 2;
					if ((1 - a) * (4 * a - 1) ** 2 < x * x * (1 - 3 * a)) lo = a;
					else hi = a;
				}
				const a = (lo + hi) / 2;
				sum += (1 - 3 * a) / (4 * a - 1) * (1 - a) * x ** 3 * tsr / n;
			}
			expect(idealTurbineCp(tsr)).toBeCloseTo(8 / tsr ** 2 * sum, 4);
		}
	});

	test('周速比を上げるとベッツの限界に近づき、超えない', () => {
		expect(BETZ).toBeCloseTo(0.592593, 6);
		let prev = 0;
		for (const tsr of [0.1, 0.5, 1, 2, 5, 10, 20, 40, 1000]) {
			const cp = idealTurbineCp(tsr);
			expect(cp).toBeGreaterThan(prev);
			expect(cp).toBeLessThan(BETZ);
			prev = cp;
		}
		expect(prev).toBeCloseTo(BETZ, 3);
	});
});

describe('風車の翼素運動量理論', () => {
	test.each([1, 2, 5, 10])('損失と抗力が無い最適な翼は、周速比 %d で理想の出力係数になる', (tsr) => {
		const alpha = 5 * DEG;
		const blade = makeBlade(3, 1e-3, optimalShape(3, tsr, 2 * Math.PI * alpha, alpha), 400);
		const p = turbinePoint(blade, thin, tsr, 0, { loss: false });
		expect(p).not.toBeNull();
		expect(p!.cp).toBeCloseTo(idealTurbineCp(tsr), 3);
		// 翼に沿って、x² = (1 − a)(4a − 1)²/(1 − 3a) を満たす
		for (const row of p!.rows) {
			const x = tsr * row.r;
			expect((1 - row.a) * (4 * row.a - 1) ** 2 / (1 - 3 * row.a) / (x * x)).toBeCloseTo(1, 4);
			expect(row.alpha).toBeCloseTo(alpha, 6);
		}
	});

	test('出力係数は、誘導速度から出した運動量の式と合う（損失なし）', () => {
		// Cp = Σ 8 a' (1 − a) λ² r³ dr。a' は tan φ = (1 − a)/(λr(1 + a')) から
		const table = airfoilTable('4412')!;
		const blade = makeBlade(3, 0.1, optimalShape(3, 7, table.best.cl, table.best.alpha));
		const p = turbinePoint(blade, table.polar, 7, 0, { loss: false })!;
		let cp = 0;
		let ct = 0;
		for (const { r, phi, a } of p.rows) {
			const ap = (1 - a) / (7 * r * Math.tan(phi)) - 1;
			cp += 8 * ap * (1 - a) * 49 * r ** 3 * blade.dr;
			ct += 8 * a * (1 - a) * r * blade.dr;
		}
		expect(p.cp).toBeCloseTo(cp, 6);
		expect(p.ct).toBeCloseTo(ct, 6);
	});

	test('乱数で選んだ翼でも解を必ず括れ、出力係数はベッツの限界を超えない', () => {
		const rand = lcg(15);
		const table = airfoilTable('4412')!;
		let solved = 0;
		for (let i = 0; i < 600; i++) {
			const c0 = 0.01 + rand() * 0.4;
			const c1 = 0.005 + rand() * 0.15;
			const t0 = (rand() * 60 - 10) * DEG;
			const t1 = (rand() * 30 - 10) * DEG;
			const blade = makeBlade(1 + Math.floor(rand() * 5), 0.05 + rand() * 0.3, r => ({ chord: c0 + (c1 - c0) * r, twist: t0 + (t1 - t0) * r }));
			const p = turbinePoint(blade, table.polar, 0.3 + rand() * 20);
			if (p == null) continue;
			solved++;
			expect(p.cp).toBeLessThan(BETZ);
		}
		expect(solved).toBe(600);
	});

	test('Buhl の式は、境目 a = 0.4 で運動量の式につながる', () => {
		// 翼弦を少しずつ広げて a が 0.4 をまたいでも、推力係数が跳ばない
		let prev: { a: number; ct: number } | null = null;
		let below = false;
		let above = false;
		for (let c = 0.02; c < 0.12; c += 0.0005) {
			const blade = makeBlade(3, 0.1, () => ({ chord: c, twist: 2 * DEG }));
			const p = turbinePoint(blade, thin, 7)!;
			const now = { a: p.rows[15].a, ct: p.ct };
			if (prev != null) {
				expect(Math.abs(now.a - prev.a)).toBeLessThan(0.02);
				expect(Math.abs(now.ct - prev.ct)).toBeLessThan(0.02);
			}
			if (now.a < 0.4) below = true;
			else above = true;
			prev = now;
		}
		expect(below && above).toBe(true);
	});
});

describe('$[windturbine]', () => {
	test('見本', () => {
		const { input, r } = wind('B=3 R=40 tsr=7 naca=4412');
		expect(input).toEqual({ B: 3, R: 40, tsr: 7, naca: '4412', pitch: 0, hub: 4, V: null, shape: null });
		// 別に作った試作の値（約 0.47）
		expect(r.cp).toBeCloseTo(0.47, 2);
		expect(r.rows).toHaveLength(BLADE_SECTIONS);
		expect(r.wind).toBeNull();
		expect(r.overlap).toBe(false);
		// 12 番目の点が書いた周速比
		expect(r.curve[11].tsr).toBeCloseTo(7, 12);
		expect(r.curve[11].cp).toBeCloseTo(r.cp, 12);
		for (const p of r.curve) {
			expect(p.cp).toBeLessThan(p.ideal);
			expect(p.ideal).toBeLessThan(BETZ);
		}
		expect(r.max!.cp).toBeGreaterThanOrEqual(Math.max(...r.curve.map(p => p.cp)));
	});

	test('自動の形は、書いた周速比での最適な翼弦とねじり', () => {
		const { r } = wind('B=3 R=40 tsr=7');
		// 先端で φ = (2/3) atan(1/7) = 5.420°、c = 8π·40(1 − cos φ)/(3 Cl)
		const phi = 5.42007 * DEG;
		expect(r.shape.twist[1]).toBeCloseTo(5.42007 - r.design!.alpha, 4);
		expect(r.shape.chord[1]).toBeCloseTo(8 * Math.PI * 40 * (1 - Math.cos(phi)) / (3 * r.design!.cl), 4);
		// 揚抗比が最大の迎角（抗力が cd0 + k·cl² なら cl = √(cd0/k) = √(0.0064/0.008) = 0.894、揚抗比は 1/(2√(cd0·k)) = 69.9）
		expect(r.design!.cl).toBeCloseTo(0.894, 1);
		expect(r.design!.ld).toBeCloseTo(69.9, 0);
	});

	test('風速を書くと、出力・推力・回転数を出す', () => {
		const { r } = wind('R=40 tsr=7 V=10');
		// ½·1.225·π·40²·10³ = 3,078.8 kW
		expect(r.wind!.power / r.cp / 1000).toBeCloseTo(3078.8, 0);
		expect(r.wind!.thrust / r.ct / 1000).toBeCloseTo(307.88, 1);
		// 7·10/40 = 1.75 rad/s = 16.711 min⁻¹
		expect(r.wind!.rpm).toBeCloseTo(16.711, 3);
		expect(r.wind!.tipSpeed).toBeCloseTo(70, 10);
	});

	test('形を書いたとき。長さを同じ倍率で変えても係数は同じ', () => {
		const a = wind('R=40 chord=3.5,1.2 twist=16,1').r;
		const b = wind('R=4 chord=0.35,0.12 twist=16,1').r;
		expect(a.design).toBeNull();
		expect(a.shape).toEqual({ chord: [3.5, expect.closeTo(1.2, 10)], twist: [expect.closeTo(16, 10), expect.closeTo(1, 10)] });
		expect(b.cp).toBeCloseTo(a.cp, 10);
		// pitch= はねじり角に足すのと同じ
		const c = wind('R=40 chord=3.5,1.2 twist=13,-2 pitch=3').r;
		expect(c.cp).toBeCloseTo(a.cp, 10);
	});

	test('読めない書き方は理由を返す', () => {
		const code = (src: string) => {
			const p = parseWindturbine(src);
			return p.kind === 'error' ? [p.code, p.key] : null;
		};
		expect(code('B=3 3')).toEqual(['syntax', undefined]);
		expect(code('B=3 B=4')).toEqual(['syntax', undefined]);
		expect(code('x=1')).toEqual(['option', 'x']);
		expect(code('constructor=1')).toEqual(['option', 'constructor']);
		expect(code('R=1/0')).toEqual(['option', 'R']);
		expect(code('R=Infinity')).toEqual(['option', 'R']);
		expect(code('R=0')).toEqual(['range', 'R']);
		expect(code('R=-3')).toEqual(['range', 'R']);
		expect(code('B=2.5')).toEqual(['range', 'B']);
		expect(code('tsr=1e9')).toEqual(['range', 'tsr']);
		expect(code('hub=0')).toEqual(['range', 'hub']);
		expect(code('R=10 hub=9')).toEqual(['hub', undefined]);
		expect(code('chord=3,1')).toEqual(['both', 'twist']);
		expect(code('twist=10,1')).toEqual(['both', 'chord']);
		expect(code('chord=3 twist=10,1')).toEqual(['pair', 'chord']);
		expect(code('chord=3,2,1 twist=10,1')).toEqual(['pair', 'chord']);
		expect(code('chord=0,1 twist=10,1')).toEqual(['range', 'chord']);
		expect(code('R=2 chord=3,1 twist=10,1')).toEqual(['chordRatio', undefined]);
		expect(code('naca=44')).toEqual(['naca', undefined]);
		expect(code('naca=23012')).toEqual(['naca', undefined]);
		expect(code('tsr=20 V=30')).toEqual(['sonic', undefined]);
		expect(code(`B=3 ${'x'.repeat(400)}`)).toEqual(['tooLong', undefined]);
		expect(code('')).toBeNull();
	});

	test('薄い翼型とピッチのどの組でも、線図は運転点まで届き、最大の出力係数は運転点以上', () => {
		for (const naca of FOILS) {
			for (let pitch = -5; pitch <= 5; pitch++) {
				const { r } = wind(`B=3 tsr=9 naca=${naca} pitch=${pitch}`);
				const top = Math.max(...r.curve.map(p => p.cp));
				if (r.cp > 0) {
					expect(r.curve.at(-1)!.tsr, `${naca} ${pitch}`).toBeGreaterThanOrEqual(9);
					expect(top, `${naca} ${pitch}`).toBeGreaterThanOrEqual(r.cp);
				}
				if (r.max != null) expect(r.max.cp, `${naca} ${pitch}`).toBeGreaterThanOrEqual(Math.max(r.cp, top));
				// 出力が正の点の後ろは 1 つだけ（書いた周速比までは残す）
				if (top > 0 && r.curve.at(-1)!.tsr > 9.01) expect(r.curve.slice(0, -1).at(-1)!.cp > 0 || Math.abs(r.curve.at(-2)!.tsr - 9) < 1e-9).toBe(true);
			}
		}
	}, 20000);

	test('書いた周速比で出力が負でも、線図はそこまで続く', () => {
		const { r } = wind('tsr=7 pitch=15');
		expect(r.cp).toBeLessThan(0);
		expect(r.curve.at(-1)!.tsr).toBeCloseTo(7, 9);
		expect(r.curve.at(-1)!.ct).toBeCloseTo(r.ct, 9);
	});

	test('低い周速比で出力が一度負になっても、線図を打ち切らない', () => {
		const { r } = wind('B=3 tsr=9 naca=0006');
		expect(r.curve.some((p, i) => p.cp < 0 && r.curve.slice(i).some(q => q.cp > 0.4))).toBe(true);
		expect(r.max!.cp).toBeGreaterThanOrEqual(r.cp);
		expect(r.max!.tsr).toBeGreaterThan(6);
	});

	test('山が 2 つに分かれても、最大の出力係数は線図の点より低くならない', () => {
		const { r } = wind('B=4 R=40 tsr=10.3 naca=0012 chord=2.6,0.8 twist=23,-1');
		expect(r.max!.cp).toBeGreaterThanOrEqual(Math.max(...r.curve.map(p => p.cp)));
	});

	test('翼の重なりは、ピッチを足した角度で見る。1 枚なら重ならない', () => {
		// 根元（中点は半径の 0.1225 倍 = 4.9 m）の間隔は 2π·4.9/3 = 10.3 m。翼弦 14 m は、回転面に平行なら重なり、60° ひねると幅 7 m
		expect(wind('R=40 chord=14,1 twist=0,0').r.overlap).toBe(true);
		expect(wind('R=40 chord=14,1 twist=0,0 pitch=60').r.overlap).toBe(false);
		expect(wind('R=40 chord=14,1 twist=60,60').r.overlap).toBe(false);
		expect(wind('R=40 chord=14,1 twist=60,60 pitch=-20').r.overlap).toBe(true);
		expect(wind('R=40 B=1 chord=40,40 twist=0,0').r.overlap).toBe(false);
	});

	test('自動の形で翼弦が半径より長くなれば知らせる', () => {
		const wide = wind('B=1 R=40 tsr=0.5').r;
		// 先端で φ = (2/3) atan(2) = 42.29°、c = 8π·40(1 − cos φ)/Cl で、Cl が 1 前後なら 200 m を超える
		expect(wide.shape.chord[1]).toBeGreaterThan(200);
		expect(wide.tooWide).toBe(true);
		expect(wide.overlap).toBe(false);
		expect(wind('').r.tooWide).toBe(false);
		// 書いた形は半径まで
		expect(wind('R=40 chord=40,40 twist=10,1').r.tooWide).toBe(false);
	});

	test('範囲いっぱいの乱数でも、値はすべて有限で、ベッツの限界を超えない', () => {
		const rand = lcg(2026);
		let solved = 0;
		for (let i = 0; i < 250; i++) {
			const g = WINDTURBINE_RANGES;
			const R = pick(rand, g.R.min, g.R.max);
			const words = [
				`B=${Math.round(pick(rand, g.B.min, g.B.max))}`,
				`R=${R}`,
				`tsr=${pick(rand, g.tsr.min, g.tsr.max)}`,
				`pitch=${pick(rand, g.pitch.min, g.pitch.max)}`,
				`hub=${R * pick(rand, HUB_RATIO.min, HUB_RATIO.max)}`,
				`naca=${FOILS[Math.floor(rand() * 8)]}`,
			];
			if (rand() < 0.5) words.push(`chord=${R * pick(rand, 1e-9, 1)},${R * pick(rand, 1e-9, 1)}`, `twist=${pick(rand, g.twist.min, g.twist.max)},${pick(rand, g.twist.min, g.twist.max)}`);
			if (rand() < 0.5) words.push(`V=${pick(rand, g.V.min, g.V.max)}`);
			const src = words.join(' ');
			const p = parseWindturbine(src);
			if (p.kind === 'error') {
				// 断ってよいのは、翼端が音速を超えるときだけ
				expect(p.code, src).toBe('sonic');
				continue;
			}
			const r = solveWindturbine(p.input);
			if (typeof r === 'string') continue;
			solved++;
			expect(allFinite(r), src).toBe(true);
			expect(r.cp, src).toBeLessThan(BETZ);
			for (const q of r.curve) expect(q.cp, src).toBeLessThan(BETZ);
			if (r.max != null) expect(r.max.cp, src).toBeGreaterThanOrEqual(Math.max(...r.curve.map(q => q.cp)));
		}
		expect(solved).toBeGreaterThan(150);
	}, 20000);

	test('風を受けられない角度では出力が出ない', () => {
		const { r } = wind('pitch=90');
		expect(r.cp).toBeLessThan(0);
		expect(r.max).toBeNull();
	});
});

describe('プロペラの翼素運動量理論', () => {
	// 試作（Python）と同じ翼型の式。翼弦 0.12R・ピッチ 0.7D・2 枚・根元 0.2R
	const rough: Polar = (alpha, out) => {
		out.cl = Math.max(-1.2, Math.min(1.2, 2 * Math.PI * alpha));
		out.cd = 0.01 + 0.01 * out.cl ** 2 + 1.5 * Math.max(0, Math.abs(alpha) - 0.19);
	};
	const blade = makeBlade(2, 0.2, r => ({ chord: 0.12, twist: Math.atan(0.7 / (Math.PI * r)) }), 30);

	// 別に作った Python の試作（1/(1 − κ) と (1 + κ') を使う別の形の式）の値
	test.each([
		[0, 0.090778, 0.034518],
		[0.2, 0.076347, 0.033987],
		[0.5, 0.035198, 0.022576],
	])('前進率 %d で、試作と合う', (J, ct, cp) => {
		const p = propPoint(blade, rough, J)!;
		expect(p.ct).toBeCloseTo(ct, 5);
		expect(p.cp).toBeCloseTo(cp, 5);
	});

	test('前進率 0 と 0.001 で推力係数がつながる（差は 0.5% 未満）', () => {
		const a = propPoint(blade, rough, 0)!;
		const b = propPoint(blade, rough, 0.001)!;
		expect(Math.abs(a.ct / b.ct - 1)).toBeLessThan(0.005);
		expect(Math.abs(a.cp / b.cp - 1)).toBeLessThan(0.005);
	});

	test('損失も抗力も無いとき、軸方向と回転方向の運動量の釣り合いを満たす', () => {
		const J = 0.4;
		const p = propPoint(blade, thin, J, { loss: false })!;
		let ct = 0;
		let cp = 0;
		for (const { r, phi, a } of p.rows) {
			// V = J/π、周速 = r（翼端の周速で割った値）。dT = 4πr V²(1 + a) a dr、dQ = 4πr² V(1 + a) (a' r) r dr
			const V = J / Math.PI;
			const ap = 1 - V * (1 + a) / (r * Math.tan(phi));
			ct += Math.PI ** 2 / 4 * 4 * Math.PI * r * V * V * (1 + a) * a * blade.dr;
			cp += Math.PI ** 3 / 4 * 4 * Math.PI * r ** 3 * V * (1 + a) * ap * blade.dr;
		}
		expect(p.ct).toBeCloseTo(ct, 8);
		expect(p.cp).toBeCloseTo(cp, 8);
	});

	test('運動量理論の上限: V = 10 m/s、a = 0.25 なら 0.8', () => {
		// a(1 + a) = 2 Ct/(πJ²)。a = 0.25 で Ct = 0.3125·πJ²/2、効率 1/(1 + a) = 0.8
		expect(propIdealEfficiency(0.3125 * Math.PI * 0.25 / 2, 0.5)).toBeCloseTo(0.8, 12);
		expect(propIdealEfficiency(0.1, 0)).toBe(0);
	});
});

describe('$[prop]', () => {
	test('見本。静止推力は、翼弦が半径の 0.12 倍と 0.20 倍で 7.9 N と 10.9 N（別に作った試作の値）', () => {
		expect(prop('D=0.25 pitch=0.11 B=2 n=8000 chord=0.015').r.still.thrust).toBeCloseTo(7.9, 1);
		const { input, r } = prop('D=0.25 pitch=0.11 B=2 n=8000');
		expect(input).toEqual({ D: 0.25, pitch: 0.11, B: 2, n: 8000, chord: 0.025, alt: 0, naca: '4412' });
		expect(r.still.thrust).toBeCloseTo(10.9, 1);
		// 翼端の周速 π·0.25·8000/60 = 104.72 m/s、音速 340.29 m/s
		expect(r.still.mach).toBeCloseTo(0.3077, 4);
		// 出力 = トルク × 角速度
		expect(r.still.torque * 8000 * 2 * Math.PI / 60).toBeCloseTo(r.still.power, 6);
	});

	test.each([
		'D=0.25 pitch=0.11 n=8000',
		'D=0.25 pitch=0.025 n=8000 naca=0012',
		'D=2 pitch=3 n=2000 B=3',
		'D=1 pitch=3 n=1000 B=6 chord=0.2',
	])('推力が正の範囲で、効率が運動量理論の上限を超えない（%s）', (src) => {
		const { r } = prop(src);
		expect(r.curve[0].J).toBe(0);
		expect(r.curve.length).toBe(24);
		for (const p of r.curve) {
			expect(p.ct).toBeGreaterThan(0);
			expect(p.eta).toBeLessThanOrEqual(p.ideal);
		}
		// 最後の点で推力がほぼ 0
		expect(r.curve[23].ct).toBeLessThan(r.curve[0].ct * 0.01);
		expect(r.best.eta).toBeGreaterThanOrEqual(Math.max(...r.curve.map(p => p.eta)) - 1e-6);
	});

	test('最大効率の点の翼端のマッハ数は、周速と前進速度を合わせた速さから', () => {
		const { r } = prop('D=0.25 pitch=0.7 n=20000');
		// 周速 π·0.25·20000/60 = 261.80 m/s、音速 340.29 m/s
		expect(r.still.mach).toBeCloseTo(0.7693, 3);
		expect(r.best.mach).toBeCloseTo(Math.hypot(261.80, r.best.V) / 340.29, 3);
		expect(r.best.mach).toBeGreaterThan(1);
	});

	test('範囲いっぱいの乱数でも、値はすべて有限で、効率は上限を超えない', () => {
		const rand = lcg(815);
		let solved = 0;
		for (let i = 0; i < 150; i++) {
			const g = PROP_RANGES;
			const D = pick(rand, g.D.min, g.D.max);
			// 翼端の周速が音速（高い所で 295 m/s ほど）を超えない回転数の上限
			const top = Math.min(g.n.max, 290 * 60 / (Math.PI * D));
			const src = [
				`D=${D}`,
				`pitch=${D * pick(rand, PITCH_RATIO.min, PITCH_RATIO.max)}`,
				`B=${Math.round(pick(rand, g.B.min, g.B.max))}`,
				`n=${pick(rand, g.n.min, top)}`,
				`chord=${Math.min(g.chord.max, D * pick(rand, 1e-9, 0.4))}`,
				`alt=${pick(rand, g.alt.min, g.alt.max)}`,
				`naca=${FOILS[8 + Math.floor(rand() * 8)]}`,
			].join(' ');
			const p = parseProp(src);
			if (p.kind === 'error') throw new Error(`${src}: ${p.code} ${p.key}`);
			const r = solveProp(p.input);
			if (typeof r === 'string') continue;
			solved++;
			expect(allFinite(r), src).toBe(true);
			for (const q of [...r.curve, r.best]) expect(q.eta, src).toBeLessThanOrEqual(q.ideal + 1e-9);
			expect(r.best.eta, src).toBeGreaterThanOrEqual(Math.max(...r.curve.map(q => q.eta)));
		}
		expect(solved).toBe(150);
	}, 20000);

	test('高度を上げると、密度の比だけ推力が減る', () => {
		const sea = prop('D=0.25 pitch=0.11 n=8000').r;
		const high = prop('D=0.25 pitch=0.11 n=8000 alt=5000').r;
		// 標準大気の 5,000 m の密度は 0.7364 kg/m³
		expect(high.rho).toBeCloseTo(0.7364, 3);
		expect(high.still.thrust / sea.still.thrust).toBeCloseTo(0.7364 / 1.225, 3);
		expect(high.still.mach).toBeGreaterThan(sea.still.mach);
	});

	test('読めない書き方は理由を返す', () => {
		const code = (src: string) => {
			const p = parseProp(src);
			return p.kind === 'error' ? [p.code, p.key] : null;
		};
		expect(code('')).toEqual(['need', 'D']);
		expect(code('D=0.25 n=8000')).toEqual(['need', 'pitch']);
		expect(code('D=0.25 pitch=0.11')).toEqual(['need', 'n']);
		expect(code('D=0.25 pitch=0.11 n=8000 hub=1')).toEqual(['option', 'hub']);
		expect(code('D=0.25 pitch=x n=8000')).toEqual(['option', 'pitch']);
		expect(code('D=0 pitch=0.11 n=8000')).toEqual(['range', 'D']);
		expect(code('D=0.25 pitch=-0.11 n=8000')).toEqual(['range', 'pitch']);
		expect(code('D=0.25 pitch=0.11 n=0')).toEqual(['range', 'n']);
		expect(code('D=0.25 pitch=0.11 n=8000 B=0')).toEqual(['range', 'B']);
		expect(code('D=0.25 pitch=0.11 n=8000 alt=1e5')).toEqual(['range', 'alt']);
		expect(code('D=0.25 pitch=0.01 n=8000')).toEqual(['pitchRatio', undefined]);
		expect(code('D=0.25 pitch=0.11 n=8000 chord=0.2')).toEqual(['chordRatio', undefined]);
		expect(code('D=0.25 pitch=0.11 n=8000 naca=abcd')).toEqual(['naca', undefined]);
		expect(code('D=0.25 pitch=0.11 n=30000')).toEqual(['sonic', undefined]);
		expect(code('D=0.25 D=0.3 pitch=0.11 n=8000')).toEqual(['syntax', undefined]);
	});
});

describe('翼型の表', () => {
	test('1° おきの点で、いまの翼型の計算と同じ値。360° で元に戻る', () => {
		const t = airfoilTable('2412')!;
		const sol = solveAirfoil(naca4Params('2412')!);
		const out = { cl: 0, cd: 0 };
		for (const deg of [-180, -90, -5, 0, 4, 12, 45, 90, 179]) {
			const want = simpleAero(sol, deg * DEG);
			for (const turn of [0, 1, -1]) {
				t.polar((deg + 360 * turn) * DEG, out);
				expect(out.cl).toBeCloseTo(want.cl, 6);
				expect(out.cd).toBeCloseTo(want.cd, 6);
			}
		}
	});

	test('同じ翼型は使い回し、取り置きの数には上限がある', () => {
		const first = airfoilTable('2415');
		expect(airfoilTable('2415')).toBe(first);
		for (let i = 0; i < POLAR_CACHE_MAX + 5; i++) airfoilTable(`00${String(10 + i)}`);
		expect(airfoilCacheSize()).toBe(POLAR_CACHE_MAX);
		expect(airfoilTable('2415')).not.toBe(first);
	});

	test('翼が重なる幅を見分ける', () => {
		// 半径 1 の所の間隔は 2π/3 = 2.09
		expect(bladesOverlap(makeBlade(3, 0.5, () => ({ chord: 0.9, twist: 0 })))).toBe(false);
		expect(bladesOverlap(makeBlade(3, 0.5, () => ({ chord: 1.2, twist: 0 })))).toBe(true);
		// 60° ひねると幅は半分。1 枚なら隣が無い
		expect(bladesOverlap(makeBlade(3, 0.5, () => ({ chord: 1.2, twist: 0 })), 60 * DEG)).toBe(false);
		expect(bladesOverlap(makeBlade(1, 0.5, () => ({ chord: 9, twist: 0 })))).toBe(false);
	});
});
