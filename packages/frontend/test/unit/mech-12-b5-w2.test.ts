/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey mech.12 の仕上げの試験（材料・機械要素・流体・熱・航空・信頼性・countdown・unit）

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import { parseCountdownTime } from '@@/js/mfm-extra.js';
import { parseCountdownTime as parseCountdownTimeBackend } from '../../../backend/src/misc/mech-mfm.js';
import type { Lamina, V3 } from '@/utility/composite.js';
import { failureIndex, loadFactor } from '@/utility/composite.js';
import { BeamSpacingError, parseBeam, solveBeam } from '@/utility/beam.js';
import { parseTruss, solveTruss } from '@/utility/truss.js';
import { complexVelocity, cylinderLift, noOperatingPoint, operatingPoint, parseFlow, parsePump, pipeOutOfRange } from '@/utility/fluid.js';
import { effectiveness, FIN_BI_MAX, parseFin, parseHeat, parseHx, solveFin, solveHx } from '@/utility/heat-transfer.js';
import { solveGoodman } from '@/utility/fracture.js';
import { parseAircraft, parseWing, solveAircraft, solveWing } from '@/utility/aerospace.js';
import { surfaceAt, trySolveAirfoil } from '@/utility/panel.js';
import { naca4Params } from '@/utility/naca4.js';
import { formatReliability, parseRbd, rbdQ, rbdR } from '@/utility/reliability.js';
import { convertUnitSource } from '@/utility/unit.js';
import { fmt } from '@/utility/mech-expr.js';

const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe('countdown: 暦に無い日', () => {
	const TABLE: [string, number | null][] = [
		['2026-02-28T00:00:00Z', Date.UTC(2026, 1, 28)],
		['2026-02-29T00:00:00Z', null],
		['2026-02-30T00:00:00Z', null],
		['2026-02-31T00:00:00Z', null],
		['2028-02-29T00:00:00Z', Date.UTC(2028, 1, 29)],
		['2028-02-30T00:00:00Z', null],
		['2000-02-29T00:00:00Z', Date.UTC(2000, 1, 29)],
		['2100-02-29T00:00:00Z', null],
		['2026-04-30T00:00:00Z', Date.UTC(2026, 3, 30)],
		['2026-04-31T00:00:00Z', null],
		['2026-06-31T00:00:00Z', null],
		['2026-09-31T00:00:00Z', null],
		['2026-11-31T00:00:00Z', null],
		['2026-12-31T23:59:59Z', Date.UTC(2026, 11, 31, 23, 59, 59)],
		['2026-12-32T00:00:00Z', null],
		['2026-13-01T00:00:00Z', null],
		['2026-00-01T00:00:00Z', null],
		['2026-01-00T00:00:00Z', null],
		['2026-01-01T24:00:00Z', null],
		// 時差
		['2026-03-01T08:00+09:00', Date.UTC(2026, 1, 28, 23)],
		['2026-01-01T00:00+14:00', Date.UTC(2025, 11, 31, 10)],
		['2026-01-01T00:00-12:00', Date.UTC(2026, 0, 1, 12)],
		['2026-01-01T00:00+23:59', Date.UTC(2025, 11, 31, 0, 1)],
		['2026-01-01T00:00+24:00', null],
		['2026-01-01T00:00+09:60', null],
		['2026-01-01T00:00-99:99', null],
		['2026-01-01T00:00', null],
		['2026-01-01 00:00:00.5z', Date.UTC(2026, 0, 1, 0, 0, 0, 500)],
		['1796904000', 1796904000_000],
		['', null],
	];
	test.each(TABLE)('%s', (src, expected) => {
		expect(parseCountdownTime(src)).toBe(expected);
		// 連合向けの HTML を作る backend の写しも同じ結果になる
		expect(parseCountdownTimeBackend(src)).toBe(expected);
	});
});

describe('beam', () => {
	const solve = (src: string) => solveBeam(parseBeam(src)!);

	test('張り出し: 先端の集中荷重（支点の外 a = 2、支点の間 l = 6）', () => {
		const r = solve('simple L=8 at=0,6 P=10@8');
		// 反力 −Pa/l、P(l + a)/l。曲げモーメントは支点の上で −Pa
		expect(r.reactions[0].force).toBeCloseTo(-10 / 3, 6);
		expect(r.reactions[1].force).toBeCloseTo(40 / 3, 6);
		expect(r.maxMoment.x).toBeCloseTo(6, 9);
		expect(r.maxMoment.v).toBeCloseTo(-20, 6);
		// 先端のたわみ −P a²(l + a)/(3EI)、支点の間は上へ P a l²/(9√3 EI)（x = l/√3）
		expect(rel(r.deflection[r.deflection.length - 1][1], -10 * 4 * 8 / 3)).toBeLessThan(1e-6);
		const up = Math.max(...r.deflection.map(([, v]) => v));
		expect(rel(up, 10 * 2 * 36 / (9 * Math.sqrt(3)))).toBeLessThan(1e-3);
	});

	test('部分の分布荷重: 左の半分だけ', () => {
		const r = solve('simple L=6 w=2@0-3');
		// 反力 3wl/8、wl/8。M の最大は x = 3l/8 で 9wl²/128、中央のたわみは 5wl⁴/(768EI)
		expect(r.reactions.map(q => q.force)).toEqual([expect.closeTo(4.5, 6), expect.closeTo(1.5, 6)]);
		expect(rel(r.maxMoment.v, 9 * 2 * 36 / 128)).toBeLessThan(1e-3);
		expect(Math.abs(r.maxMoment.x - 2.25)).toBeLessThan(0.03);
		const mid = r.deflection.find(([x]) => Math.abs(x - 3) < 1e-9)!;
		expect(rel(mid[1], -5 * 2 * 1296 / 768)).toBeLessThan(1e-6);
	});

	test('点どうしが長さの 1/10000 より近いと、専用の誤りにする（同じ位置と、それより離れた点は解く）', () => {
		expect(() => solve('simple L=6 P=10@2,10@2.0001')).toThrow(BeamSpacingError);
		expect(() => solve('cantilever L=1 P=10@0.99999')).toThrow(BeamSpacingError);
		expect(solve('simple L=6 P=10@2,10@2').reactions[0].force).toBeCloseTo(40 / 3, 6);
		// 近い 2 点でも、反力はつり合いの式と 4 桁合う
		const r = solve('simple L=6 P=10@2,10@2.0006');
		expect(rel(r.reactions[0].force, 10 * (4 + 3.9994) / 6)).toBeLessThan(2e-4);
	});
});

describe('truss: 斜材と垂直材の符号', () => {
	// 4 格間、支間 12、高さ 3（格間 3 なので斜材は 45°）、下弦の 3 節点に 10 ずつ。反力 15、2 番目の格間のせん断力 5
	const forceOf = (kind: string) => {
		const m = parseTruss(`${kind} panels=4 span=12 h=3 P=10`)!;
		const r = solveTruss(m);
		return (a: [number, number], b: [number, number]) => {
			const same = (i: number, p: [number, number]) => m.nodes[i][0] === p[0] && m.nodes[i][1] === p[1];
			return r.forces[m.members.findIndex(([i, j]) => (same(i, a) && same(j, b)) || (same(i, b) && same(j, a)))];
		};
	};
	test('プラット: 斜材は引張、垂直材は中央で 0', () => {
		const f = forceOf('pratt');
		expect(f([3, 3], [6, 0])).toBeCloseTo(5 * Math.SQRT2, 6);
		expect(f([9, 3], [6, 0])).toBeCloseTo(5 * Math.SQRT2, 6);
		expect(f([6, 0], [6, 3])).toBeCloseTo(0, 6);
		expect(f([3, 0], [3, 3])).toBeCloseTo(10, 6);
		expect(f([0, 0], [3, 3])).toBeCloseTo(-15 * Math.SQRT2, 6);
	});
	test('ハウ: 斜材は圧縮、垂直材は引張', () => {
		const f = forceOf('howe');
		expect(f([3, 0], [6, 3])).toBeCloseTo(-5 * Math.SQRT2, 6);
		expect(f([9, 0], [6, 3])).toBeCloseTo(-5 * Math.SQRT2, 6);
		expect(f([6, 0], [6, 3])).toBeCloseTo(10, 6);
		expect(f([3, 0], [3, 3])).toBeCloseTo(15, 6);
	});
});

describe('Tsai-Wu の二軸', () => {
	const lamina = (Xt: number, Xc: number, Yt: number, Yc: number): Lamina => ({ E1: 1e5, E2: 1e4, G12: 5e3, nu12: 0.3, a1: 0, a2: 0, Xt, Xc, Yt, Yc, S: 70, t: 0.1 });
	const zero: V3 = [0, 0, 0];
	test('引張と圧縮の強度が同じなら (σ1/X)² + (σ2/Y)² + 2 f12 (σ1/X)(σ2/Y) = 1', () => {
		const l = lamina(1000, 1000, 50, 50);
		expect(loadFactor(zero, [1000, 50, 0], l, 'tsaiwu', -0.5)).toBeCloseTo(1, 9);
		expect(loadFactor(zero, [1000, -50, 0], l, 'tsaiwu', -0.5)).toBeCloseTo(1 / Math.sqrt(3), 9);
		expect(loadFactor(zero, [1000, 50, 0], l, 'tsaiwu', 0)).toBeCloseTo(Math.SQRT1_2, 9);
	});
	test('強度が違うとき（Xt 1800、Xc 690、Yt 40、Yc 140、σ1 : σ2 = 10 : 1）', () => {
		const l = lamina(1800, 690, 40, 140);
		// 手計算: a = 100F11 + F22 + 20F12 = 1.3918e-4、b = 10F1 + F2 = 8.9199e-3、aR² + bR = 1 → R = 58.57
		const r = loadFactor(zero, [10, 1, 0], l, 'tsaiwu', -0.5);
		expect(rel(r, 58.57)).toBeLessThan(1e-3);
		expect(failureIndex([10 * r, r, 0], l, 'tsaiwu', -0.5)).toBeCloseTo(1, 9);
	});
});

describe('揚力の符号', () => {
	test('風洞: 対称翼の Cl は迎角と同じ符号で、正負で対称', () => {
		const sol = trySolveAirfoil(naca4Params('0012')!)!;
		const cl = (deg: number) => surfaceAt(sol, deg * Math.PI / 180).cl;
		expect(cl(4)).toBeGreaterThan(0.4);
		expect(cl(-4)).toBeCloseTo(-cl(4), 6);
		// 上に反った翼は迎角 0 でも正
		expect(surfaceAt(trySolveAirfoil(naca4Params('2412')!)!, 0).cl).toBeGreaterThan(0.2);
	});
	test('翼: 零揚力角より小さい迎角では CL が負、誘導抗力はいつも正', () => {
		const wing = (src: string) => solveWing(parseWing(src)!)!;
		expect(wing('aoa=5').CL).toBeGreaterThan(0);
		expect(wing('aoa=-5').CL).toBeCloseTo(-wing('aoa=5').CL, 12);
		expect(wing('aoa=-3 alpha0=-2').CL).toBeLessThan(0);
		expect(wing('aoa=-5').CDi).toBeGreaterThan(0);
	});
	test('円柱: 表面の圧力を積分した揚力と −UΓ が合う（反時計回りの循環で下向き）', () => {
		const f = parseFlow('cylinder U=2 R=1 G=3')!;
		const N = 3600;
		let lift = 0;
		for (let i = 0; i < N; i++) {
			const th = 2 * Math.PI * (i + 0.5) / N;
			const v = complexVelocity(f, 1.0000001 * Math.cos(th), 1.0000001 * Math.sin(th))!;
			// p/ρ = 定数 − v²/2、外向きの法線に逆らって押すので L = −∮ p n_y ds
			lift += (v.u ** 2 + v.v ** 2) / 2 * Math.sin(th) * 2 * Math.PI / N;
		}
		expect(rel(lift, -6)).toBeLessThan(1e-5);
		expect(cylinderLift(2, 3)).toBe(-6);
	});
});

describe('熱', () => {
	test('熱交換器: NTU が小さい端と大きい端', () => {
		for (const flow of ['counter', 'parallel'] as const) {
			for (const cr of [0, 0.5, 1]) expect(rel(effectiveness(1e-6, cr, flow), 1e-6)).toBeLessThan(1e-5);
		}
		// NTU → ∞: 向流は 1、並流は 1/(1 + Cr)
		expect(effectiveness(1e6, 0.5, 'counter')).toBe(1);
		expect(effectiveness(1e6, 1, 'counter')).toBeCloseTo(1, 5);
		expect(effectiveness(1e6, 0.5, 'parallel')).toBeCloseTo(2 / 3, 12);
		// Cr が 1 に近づいても NTU/(1 + NTU) につながる
		expect(effectiveness(3, 1 - 1e-8, 'counter')).toBeCloseTo(0.75, 6);
	});
	test.each([
		['Ch=2000 Cc=4000 UA=1e9', 20, 85], // 高温側が低温の入口まで冷える。低温側は 20 + 130·2000/4000
		['Ch=4000 Cc=2000 UA=1e9', 85, 150],
	])('向流で NTU が大きいとき（%s）、出口の温度と分布の端', (src, thOut, tcOut) => {
		const r = solveHx(parseHx(`Th=150 Tc=20 ${src} flow=counter`)!);
		expect(r.ThOut).toBeCloseTo(thOut, 6);
		expect(r.TcOut).toBeCloseTo(tcOut, 6);
		const [first, last] = [r.profile[0], r.profile[r.profile.length - 1]];
		expect([first[1], first[2], last[1], last[2]]).toEqual([expect.closeTo(150, 6), expect.closeTo(tcOut, 6), expect.closeTo(thOut, 6), expect.closeTo(20, 6)]);
		// 高温側はどこでも低温側より低くならない
		expect(r.profile.every(([, th, tc]) => Number.isFinite(th) && Number.isFinite(tc) && th >= tc - 1e-9)).toBe(true);
	});
	test('フィンのビオ数: 板は厚さの半分、ピンは半径', () => {
		expect(solveFin(parseFin('t=2 h=25 k=200')!).bi).toBeCloseTo(1.25e-4, 12);
		expect(solveFin(parseFin('d=20 h=100 k=5')!).bi).toBeCloseTo(0.2, 12);
		expect(solveFin(parseFin('')!).bi).toBeLessThan(FIN_BI_MAX);
	});
	test('heat: mat= と一緒に書いた値を控える', () => {
		expect(parseHeat('mat=al k=100')).toMatchObject({ matName: 'Al', k: 100, rho: 2700, overrides: ['k'] });
		expect(parseHeat('mat=al')).toMatchObject({ matName: 'Al', overrides: [] });
		expect(parseHeat('k=100')).toMatchObject({ matName: null, overrides: [] });
	});
});

describe('ポンプと管', () => {
	test('作動点を出せない理由', () => {
		const reason = (src: string, s?: number) => noOperatingPoint(parsePump(src)!, s);
		expect(reason('H0=30 Hs=40')).toBe('shutoff');
		expect(reason('H0=30 Hs=20', 0.5)).toBe('shutoff');
		// 実揚程 −20 で抵抗が小さい: Q0 = 0.02 での抵抗曲線は −20 + 20000·0.0004 = −12 < 0
		expect(reason('H0=30 Q0=0.02 Hs=-20 K=20000')).toBe('beyond');
		expect(operatingPoint(parsePump('H0=30 Q0=0.02 Hs=-20 K=20000')!)).toBeNull();
		// 抵抗が大きければ、実揚程が負でも交わる
		expect(reason('H0=30 Q0=0.02 Hs=-5 K=20000')).toBeNull();
		expect(reason('')).toBeNull();
	});
	test('実揚程も抵抗も 0 なら、作動点は最大の流量', () => {
		for (const s of [0.3, 0.7, 1, 1.1]) {
			expect(rel(operatingPoint(parsePump('H0=30 Q0=0.02 Hs=0 K=0')!, s)!.Q, 0.02 * s)).toBeLessThan(1e-9);
		}
	});
	test('コールブルックの式の範囲: Re は 1e8 まで、e/D は 0.05 まで（層流では粗さを見ない）', () => {
		expect(pipeOutOfRange(1e5, 0.05)).toBe(false);
		expect(pipeOutOfRange(1e5, 0.06)).toBe(true);
		expect(pipeOutOfRange(1000, 0.06)).toBe(false);
		expect(pipeOutOfRange(1.1e8, 0)).toBe(true);
	});
});

describe('goodman: ガーバーの安全率', () => {
	const g = { Su: 400, Se: 200, Sy: 0, sn: null, N: 1e6, seGiven: true };
	test('放物線の式を満たす', () => {
		const n = solveGoodman({ ...g, sm: 100, sa: 80 }).nGerber!;
		expect(n * 80 / 200 + (n * 100 / 400) ** 2).toBeCloseTo(1, 12);
	});
	test('振幅や平均応力がとても小さくても数になる', () => {
		// σa → 0 で Su/σm、σm → 0 で Se/σa に近づく（前は NaN と 0 になっていた）
		expect(solveGoodman({ ...g, sm: 100, sa: 1e-300 }).nGerber).toBeCloseTo(4, 12);
		expect(solveGoodman({ ...g, sm: 1e-9, sa: 80 }).nGerber).toBeCloseTo(2.5, 12);
		expect(solveGoodman({ ...g, sm: 0, sa: 80 }).nGerber).toBeCloseTo(2.5, 12);
	});
});

describe('aircraft: 軽い模型', () => {
	test('W は 0.01 N まで。最小の推力は W/(L/D)max', () => {
		const p = parseAircraft('W=0.05 S=0.03')!;
		const r = solveAircraft(p);
		expect(r.Tmin).toBeCloseTo(0.05 / r.LDmax, 12);
		// 水平に飛ぶ速さ √(2W/(ρ S CL))、CL = √(π e AR CD0)
		expect(rel(r.Vmd, Math.sqrt(2 * 0.05 / (1.225 * 0.03 * Math.sqrt(Math.PI * 0.8 * 8 * 0.025))))).toBeLessThan(1e-12);
		expect(parseAircraft('W=0.001')).toBeNull();
	});
});

describe('rbd: 1 にごく近い信頼度', () => {
	const q = (src: string) => rbdQ(parseRbd(src)!.root);
	test('故障する確率を桁落ちなしで出す', () => {
		// 並列は積、直列はほぼ和
		expect(rel(q('parallel(0.999,0.999,0.999,0.999,0.999,0.999)'), 1e-18)).toBeLessThan(1e-9);
		expect(rel(q('series(parallel(0.999,0.999,0.999,0.999,0.999,0.999),parallel(0.999,0.999,0.999,0.999,0.999,0.999))'), 2e-18)).toBeLessThan(1e-9);
		// 2-out-of-3 は 3q² − 2q³
		expect(rel(q('kofn(2,3,0.999)'), 3e-6 - 2e-9)).toBeLessThan(1e-9);
		// 待機冗長 n = 3、λt = 0.01: ほぼ (λt)³/3!·(1 − 3λt/4)
		expect(rel(q('standby(3,0.01)'), 1e-6 / 6 * (1 - 0.0075))).toBeLessThan(1e-4);
	});
	test('ふつうの値では 1 − R と合う', () => {
		for (const src of ['0.9', 'series(0.95,parallel(0.9,0.9),kofn(2,3,0.98))', 'standby(3,1)', 'standby(24,100)', 'kofn(12,24,0.5)', 'series(0,0.9)', 'series(1,1)', 'parallel(1,0.5)']) {
			expect(Math.abs(q(src) - (1 - rbdR(parseRbd(src)!.root))), src).toBeLessThan(1e-12);
		}
	});
	test('表示: 壊れうる系を 1 と出さない', () => {
		expect(formatReliability(0.9, 0.1, 3)).toBe('0.9');
		expect(formatReliability(0.9999, 1 - 0.9999, 3)).toBe('0.9999');
		expect(formatReliability(1, 1e-18, 6)).toBe('1 − 1.00e-18');
		expect(formatReliability(1 - 4e-8, 4e-8, 6)).toBe('1 − 4.00e-8');
		expect(formatReliability(1, 0, 6)).toBe('1');
		expect(formatReliability(0, 1, 3)).toBe('0');
	});
});

describe('unit: Hz と rad/s の取り決め', () => {
	test('両方が並んだときだけ印を付ける', () => {
		expect(convertUnitSource('50 Hz to=rad/s')).toMatchObject({ hzNote: true, results: [{ value: fmt(100 * Math.PI) }] });
		expect(convertUnitSource('100 rad/s to=kHz').hzNote).toBe(true);
		expect(convertUnitSource('360 deg/s to=Hz')).toMatchObject({ hzNote: true, results: [{ value: '1' }] });
		expect(convertUnitSource('50 Hz to=rpm')).toMatchObject({ hzNote: false, results: [{ value: '3000' }] });
		expect(convertUnitSource('10 rad/s to=rpm').hzNote).toBe(false);
		expect(convertUnitSource('20 °C').hzNote).toBe(false);
	});
});

describe('sandglass: 見えているときだけ時刻を進める', () => {
	afterEach(() => {
		cleanup();
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});
	test('画面の外・裏のタブでは止まり、見えたら残りの時間が追いつく', async () => {
		vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], now: Date.UTC(2026, 0, 1) });
		const observers: { root: Element; notify: (v: boolean) => void }[] = [];
		vi.stubGlobal('IntersectionObserver', class {
			constructor(private cb: (entries: { isIntersecting: boolean }[]) => void) {}
			observe(root: Element) { observers.push({ root, notify: v => this.cb([{ isIntersecting: v }]) }); }
			disconnect() {}
		});
		vi.stubGlobal('matchMedia', () => ({ matches: false }));
		const { default: MkMfmSandglass } = await import('@/components/MkMfmSandglass.vue');
		// 砂時計のタイマー（250 ms ごと）だけを数える。読み込んだほかの部品のものは入れない
		const live = new Set<unknown>();
		const set = window.setInterval.bind(window);
		const clear = window.clearInterval.bind(window);
		vi.stubGlobal('setInterval', (fn: () => void, ms: number) => {
			const id = set(fn, ms);
			if (ms === 250) live.add(id);
			return id;
		});
		vi.stubGlobal('clearInterval', (id: number) => {
			live.delete(id);
			clear(id);
		});
		const timers = () => live.size;
		const r = render(MkMfmSandglass, { props: { length: 60_000 } });
		const time = () => r.getByRole('timer').textContent;
		const see = async (v: boolean) => {
			for (const o of observers) o.notify(v);
			await nextTick();
		};
		expect(timers()).toBe(0);
		await see(true);
		expect(timers()).toBe(0); // 始める前は進めない
		await fireEvent.click(r.getAllByRole('button')[0]);
		expect(timers()).toBe(1);
		vi.advanceTimersByTime(10_000);
		await nextTick();
		expect(time()).toContain('50');

		await see(false);
		expect(timers()).toBe(0);
		vi.advanceTimersByTime(20_000);
		await see(true);
		expect(timers()).toBe(1);
		expect(time()).toContain('30');

		const visibility = vi.spyOn(window.document, 'visibilityState', 'get').mockReturnValue('hidden');
		window.document.dispatchEvent(new Event('visibilitychange'));
		await nextTick();
		expect(timers()).toBe(0);
		visibility.mockRestore();
		window.document.dispatchEvent(new Event('visibilitychange'));
		await nextTick();
		expect(timers()).toBe(1);

		vi.advanceTimersByTime(40_000);
		await nextTick();
		expect(timers()).toBe(0); // 終わったら止める
	}, 20_000); // 部品の初めの読み込みに時間がかかる
});
