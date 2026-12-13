/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した航空宇宙の MFM（mech.7: atm・orbit・rocket・nozzle・aircraft・wing）の試験。教科書の式と公表の表と比べる

import { describe, expect, test } from 'vitest';
import {
	BODIES, atmosphere, atmosphereAtGeopotential, areaRatio, ellipse, hohmann, machFromArea, normalShock,
	parseAircraft, parseAtm, parseNozzle, parseOrbit, parseRocket, parseWing, rocketDeltaV, solveAircraft, solveNozzle,
	solveWing, stagingCurve, tsiolkovsky,
} from '@/utility/aerospace.js';

const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe('標準大気（U.S. Standard Atmosphere 1976）', () => {
	test('層の境目の気温と気圧が表の値と合う（ジオポテンシャル高度で引く）', () => {
		// 表の値: 高さ [m]、温度 [K]、気圧 [Pa]
		const table: [number, number, number][] = [
			[0, 288.15, 101325],
			[11000, 216.65, 22632.06],
			[20000, 216.65, 5474.889],
			[32000, 228.65, 868.0187],
			[47000, 270.65, 110.9063],
			[51000, 270.65, 66.93887],
			[71000, 214.65, 3.956420],
		];
		for (const [H, T, p] of table) {
			const s = atmosphereAtGeopotential(H)!;
			expect(s.T).toBeCloseTo(T, 6);
			expect(rel(s.p, p)).toBeLessThan(2e-5);
		}
	});

	test('海面の密度と音速、86 km（幾何高度）の値', () => {
		const s0 = atmosphere(0)!;
		expect(s0.rho).toBeCloseTo(1.225, 3);
		expect(s0.a).toBeCloseTo(340.29, 1);
		const s86 = atmosphere(86000)!;
		expect(s86.T).toBeCloseTo(186.946, 2);
		expect(rel(s86.p, 0.37338)).toBeLessThan(1e-3);
		expect(rel(s86.rho, 6.958e-6)).toBeLessThan(2e-3);
		// 11 km の幾何高度はジオポテンシャル高度で約 10981 m（まだ対流圏）
		const s11 = atmosphere(11000)!;
		expect(s11.layer).toBe(0);
		expect(s11.T).toBeCloseTo(216.77, 1);
	});

	test('書き方と範囲の外', () => {
		expect(parseAtm('10000')?.z).toBe(10000);
		expect(parseAtm('10km')?.z).toBe(10000);
		expect(parseAtm('h=500')?.z).toBe(500);
		expect(parseAtm('')?.z).toBe(0);
		expect(parseAtm('90km')).toBeNull();
		expect(parseAtm('-1')).toBeNull();
		expect(parseAtm('abc')).toBeNull();
		expect(parseAtm('1 2')).toBeNull();
		expect(atmosphere(86001)).toBeNull();
	});
});

describe('軌道', () => {
	test('低軌道（300 km）から静止軌道へのホーマン遷移', () => {
		const mu = BODIES.earth.mu;
		const h = hohmann(mu, 6678, 42164);
		expect(h.v1).toBeCloseTo(Math.sqrt(mu / 6678), 9);
		// 教科書の値: Δv1 ≈ 2.43 km/s、Δv2 ≈ 1.46 km/s、合わせて ≈ 3.89 km/s、約 5.3 時間
		expect(h.dv1).toBeCloseTo(2.43, 1);
		expect(h.dv2).toBeCloseTo(1.46, 1);
		expect(h.dv1 + h.dv2).toBeCloseTo(3.89, 1);
		expect(h.tof / 3600).toBeCloseTo(5.27, 1);
		// 内へ移るときも大きさは同じ
		const back = hohmann(mu, 42164, 6678);
		expect(back.dv1 + back.dv2).toBeCloseTo(h.dv1 + h.dv2, 9);
	});

	test('楕円軌道の周期と、近点・遠点の速さ（角運動量が保たれる）', () => {
		const el = ellipse(BODIES.earth.mu, 7000, 20000);
		expect(el.vp * 7000).toBeCloseTo(el.va * 20000, 6);
		expect(el.e).toBeCloseTo(13000 / 27000, 9);
		const circ = ellipse(BODIES.earth.mu, 42164, 42164);
		expect(circ.period / 3600).toBeCloseTo(23.93, 1);
	});

	test('書き方', () => {
		expect(parseOrbit('r1=6678 r2=42164')).toEqual({ kind: 'hohmann', body: 'earth', r1: 6678, r2: 42164 });
		const h = parseOrbit('h1=100 h2=1000 body=moon');
		expect(h?.kind).toBe('hohmann');
		expect(h?.body).toBe('moon');
		expect(parseOrbit('rp=7000 ra=20000')?.kind).toBe('ellipse');
		// 星の中・遠すぎる・知らない星・2 度書き・半径と高さの両方
		expect(parseOrbit('r1=6000 r2=42164')).toBeNull();
		expect(parseOrbit('r1=6678 r2=1e9')).toBeNull();
		expect(parseOrbit('body=pluto')).toBeNull();
		expect(parseOrbit('r1=6678 r1=7000')).toBeNull();
		expect(parseOrbit('r1=6678 h1=300')).toBeNull();
		expect(parseOrbit('r1=6678 rp=7000')).toBeNull();
		expect(parseOrbit('foo=1')).toBeNull();
	});
});

describe('ロケット方程式', () => {
	test('1 段はツィオルコフスキーの式', () => {
		expect(tsiolkovsky(300, Math.E)).toBeCloseTo(300 * 9.80665, 9);
		const r = rocketDeltaV(parseRocket('isp=300,350 mr=4,3')!);
		expect(r.stages[0]).toBeCloseTo(300 * 9.80665 * Math.log(4), 6);
		expect(r.total).toBeCloseTo(r.stages[0] + r.stages[1], 9);
	});

	test('同じ段に分けると、段が増えるほど Δv は増えるが、増え方は減る', () => {
		const c = stagingCurve(300, 0.1, 0.02);
		for (let i = 1; i < c.length; i++) expect(c[i][1]).toBeGreaterThan(c[i - 1][1]);
		expect(c[1][1] - c[0][1]).toBeGreaterThan(c[2][1] - c[1][1]);
		// 1 段: 質量比 = 1 / (ε + (1 − ε) π)
		expect(c[0][1]).toBeCloseTo(300 * 9.80665 * Math.log(1 / (0.1 + 0.9 * 0.02)), 6);
	});

	test('書き方', () => {
		expect(parseRocket('isp=300 mr=4,3,2')?.isp).toEqual([300, 300, 300]);
		expect(parseRocket('isp=300,350 eps=0.1 pay=0.02')?.kind).toBe('split');
		expect(parseRocket('isp=300,350 mr=4')).toBeNull();
		expect(parseRocket('mr=0.5')).toBeNull();
		expect(parseRocket('mr=1,2,3,4,5,6')).toBeNull();
		expect(parseRocket('mr=4 eps=0.1')).toBeNull();
		expect(parseRocket('pay=1')).toBeNull();
		expect(parseRocket('isp=300 foo=1')).toBeNull();
	});
});

describe('ノズル', () => {
	test('面積比とマッハ数（表の値）', () => {
		// γ = 1.4: M = 2 で A/A* = 1.6875、M = 0.5 で 1.3398
		expect(areaRatio(2, 1.4)).toBeCloseTo(1.6875, 4);
		expect(machFromArea(1.6875, 1.4, true)).toBeCloseTo(2, 5);
		expect(machFromArea(1.33984, 1.4, false)).toBeCloseTo(0.5, 4);
	});

	test('垂直衝撃波（表の値: M1 = 2 で M2 = 0.5774、p2/p1 = 4.5、p02/p01 = 0.7209）', () => {
		const s = normalShock(2, 1.4);
		expect(s.M2).toBeCloseTo(0.5774, 4);
		expect(s.p2p1).toBeCloseTo(4.5, 9);
		expect(s.p02p01).toBeCloseTo(0.7209, 4);
	});

	test('出口のマッハ数と、衝撃波の後ろは亜音速', () => {
		const r = solveNozzle(parseNozzle('area=1.6875')!);
		expect(r.Me).toBeCloseTo(2, 4);
		expect(r.pe).toBeCloseTo(1 / 7.824, 3);
		const sh = solveNozzle(parseNozzle('area=4 shock=2')!);
		expect(sh.shock).not.toBeNull();
		expect(sh.Me).toBeLessThan(1);
		const sub = solveNozzle(parseNozzle('area=4 sub')!);
		expect(Math.max(...sub.M.map(m => m[1]))).toBeLessThan(1);
	});

	test('書き方', () => {
		expect(parseNozzle('area=1')).toBeNull();
		expect(parseNozzle('area=4 shock=5')).toBeNull();
		expect(parseNozzle('area=4 shock=2 sub')).toBeNull();
		expect(parseNozzle('Ae/At=4')).toBeNull();
		expect(parseNozzle('area=4 gamma=2')).toBeNull();
	});
});

describe('飛行機の性能', () => {
	test('最大の揚抗比と、そのときの速さ', () => {
		const p = parseAircraft('W=50000 S=30 CD0=0.025 AR=8 e=0.8')!;
		const r = solveAircraft(p);
		const k = 1 / (Math.PI * 0.8 * 8);
		expect(r.LDmax).toBeCloseTo(1 / (2 * Math.sqrt(k * 0.025)), 9);
		// 抗力が最小の速さで、形の抗力と誘導抗力が等しい
		const q = 0.5 * 1.225 * r.Vmd ** 2 * 30;
		expect(q * 0.025).toBeCloseTo(k * 50000 ** 2 / q, 6);
		expect(r.Tmin).toBeCloseTo(50000 / r.LDmax, 6);
		// ジェットの航続距離が最大のとき L/D = (√3 / 2)·(L/D)max
		expect(r.LDcruise).toBeCloseTo(Math.sqrt(3) / 2 * r.LDmax, 9);
		expect(r.range).toBeGreaterThan(0);
	});

	test('高さを書くと標準大気の密度を使う', () => {
		expect(parseAircraft('h=11000')!.rho).toBeCloseTo(atmosphere(11000)!.rho, 9);
		expect(parseAircraft('h=1000 rho=1')).toBeNull();
		expect(parseAircraft('W=0')).toBeNull();
		expect(parseAircraft('fuel=0.9')).toBeNull();
		// 桁の小さい値は読まない（速さや航続距離が何十桁にもならない）
		expect(parseAircraft('S=1e-300')).toBeNull();
		expect(parseAircraft('CD0=1e-300')).toBeNull();
		expect(parseAircraft('W=1e-300')).toBeNull();
		expect(parseAircraft('W=1 S=0.01 CD0=0.001')).not.toBeNull();
	});
});

describe('翼の平面形（揚力線理論）', () => {
	test('テーパー比 0.4 ほどで楕円に近く、e は 1 に近い', () => {
		const w = solveWing(parseWing('AR=8 taper=0.4 aoa=5')!)!;
		expect(w.e).toBeGreaterThan(0.98);
		expect(w.e).toBeLessThanOrEqual(1);
		// 楕円翼の揚力傾斜 a = a0 / (1 + a0 / (π AR)) に近い
		const aEll = 2 * Math.PI / (1 + 2 / 8);
		expect(rel(w.CL, aEll * 5 * Math.PI / 180)).toBeLessThan(0.02);
		expect(w.CDi).toBeCloseTo(w.CL ** 2 / (Math.PI * w.e * 8), 9);
	});

	test('矩形翼ととがった翼は、中くらいのテーパーより e が小さい', () => {
		const mid = solveWing(parseWing('AR=8 taper=0.4')!)!.e;
		expect(solveWing(parseWing('AR=8 taper=1')!)!.e).toBeLessThan(mid);
		expect(solveWing(parseWing('AR=8 taper=0.05')!)!.e).toBeLessThan(mid);
	});

	test('迎角がゼロ揚力角と同じでも、e と揚力傾斜は出せて、CL は 0', () => {
		const zero = solveWing(parseWing('AR=8 taper=0.4 aoa=0')!)!;
		const five = solveWing(parseWing('AR=8 taper=0.4 aoa=5')!)!;
		expect(zero.CL).toBe(0);
		expect(zero.CDi).toBe(0);
		expect(zero.e).toBeCloseTo(five.e, 12);
		expect(zero.a).toBeCloseTo(five.a, 12);
		expect(five.CL).toBeCloseTo(five.a * 5 * Math.PI / 180, 12);
		expect(zero.load.every(([, v]) => Number.isFinite(v))).toBe(true);
		const shifted = solveWing(parseWing('AR=8 taper=0.4 aoa=-2 alpha0=-2')!)!;
		expect(shifted.CL).toBe(0);
		expect(shifted.e).toBeCloseTo(five.e, 12);
	});

	test('揚力の分布の面積は CL に合う（平均が 1）', () => {
		const w = solveWing(parseWing('AR=6 taper=1')!)!;
		let area = 0;
		for (let i = 1; i < w.load.length; i++) {
			area += (w.load[i][0] - w.load[i - 1][0]) * (w.load[i][1] + w.load[i - 1][1]) / 2;
		}
		expect(area).toBeCloseTo(1, 2);
	});

	test('書き方', () => {
		expect(parseWing('n=30')).toBeNull();
		expect(parseWing('n=6.5')).toBeNull();
		expect(parseWing('sweep=30')).toBeNull();
		expect(parseWing('AR=0.5')).toBeNull();
	});
});
