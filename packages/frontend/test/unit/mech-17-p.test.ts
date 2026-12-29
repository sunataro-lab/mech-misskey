/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 1 にごく近い信頼度と稼働率、丸めだけの σ_w、引き起こしの途中で越える離陸、板カムの継ぎ目、伸ばしきった腕の試験

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import type { Component } from 'vue';
import { components } from '@/components/index.js';
import MkMfmMtbf from '@/components/MkMfmMtbf.vue';
import MkMfmTakeoff from '@/components/MkMfmTakeoff.vue';
import MkMfmWeibull from '@/components/MkMfmWeibull.vue';
import { directives } from '@/directives/index.js';
import { i18n } from '@/i18n.js';
import { forwardArm2, inverseArm2 } from '@/utility/arm2.js';
import type { CamInput } from '@/utility/cam.js';
import { camMotion, parseCam, solveCam } from '@/utility/cam.js';
import { CPK_VALUE_MIN, parseCpk, solveCpk } from '@/utility/cpk.js';
import { arrangeFailure, arrangeValue, formatAvailability, parseMtbf, solveMtbf, weibullQ, weibullR } from '@/utility/reliability.js';
import { CLIMB_ANGLE_MAX_DEG, parseTakeoff, solveTakeoff } from '@/utility/takeoff.js';

const rel = (a: number, b: number) => Math.abs(a / b - 1);

async function draw(component: Component, source: string): Promise<string> {
	const r = render(component, { props: { source }, global: { directives, components } });
	await nextTick();
	await nextTick();
	expect(r.container.innerHTML, source).not.toMatch(/NaN|undefined|Infinity|\{\w+\}/);
	return r.container.textContent ?? '';
}

beforeEach(() => {
	// IntersectionObserver が無い環境では、すぐに見えたことになる（mech-seen.ts）
	vi.stubGlobal('IntersectionObserver', undefined);
});

afterEach(() => {
	cleanup();
});

describe('1 にごく近い信頼度', () => {
	test('ワイブル分布の F(t) は級数 x − x²/2 + x³/6 と合い、R(t) との和は 1', () => {
		const x = (5 / 1000) ** 2;
		expect(rel(weibullQ(2, 1000, 5), x - x ** 2 / 2 + x ** 3 / 6)).toBeLessThan(1e-14);
		// x = 1e-18 では 1 − R は 0 になる
		expect(1 - weibullR(3, 1e6, 1)).toBe(0);
		expect(rel(weibullQ(3, 1e6, 1), 1e-18)).toBeLessThan(1e-14);
		for (const t of [0, 10, 500, 1000, 5000]) expect(weibullQ(2, 1000, t) + weibullR(2, 1000, t)).toBeCloseTo(1, 14);
	});

	test('MTBF の系の故障する確率', () => {
		const q = 1e-4 - 1e-8 / 2 + 1e-12 / 6;
		const p = solveMtbf(parseMtbf('MTBF=100000 MTTR=8 t=10 n=3 parallel')!);
		expect(rel(p.Q!, q)).toBeLessThan(1e-12);
		expect(rel(p.Qs!, q ** 3)).toBeLessThan(1e-12);
		// 直列は故障率が 3 倍の 1 つと同じ
		const s = solveMtbf(parseMtbf('MTBF=100000 MTTR=8 t=10 n=3 series')!);
		expect(rel(s.Qs!, 3e-4 - 9e-8 / 2 + 27e-12 / 6)).toBeLessThan(1e-11);
		expect(solveMtbf(parseMtbf('MTBF=100 MTTR=1')!).Qs).toBeNull();
	});

	test('働く側と働かない側の和は 1。並列はごく小さい信頼度でも n 倍になる', () => {
		for (const arrange of ['series', 'parallel'] as const) {
			for (const n of [1, 2, 7, 24]) {
				for (const x of [0, 0.1, 0.5, 0.97, 1]) expect(arrangeValue(x, n, arrange) + arrangeFailure(1 - x, n, arrange)).toBeCloseTo(1, 14);
			}
		}
		expect(rel(arrangeValue(1e-20, 3, 'parallel'), 3e-20)).toBeLessThan(1e-12);
	});

	test('表示は 1 と書かない', async () => {
		// R = exp(−2.5e-5) = 0.99997500…
		expect(await draw(MkMfmWeibull, 'beta=2 eta=1000 t=5')).toContain('R(5) = 0.99998');
		expect(await draw(MkMfmWeibull, 'beta=3 eta=1e6 t=1')).toContain('R(1) = 1 − 1.00e-18');
		expect(await draw(MkMfmWeibull, 'beta=2 eta=1000 t=0')).toContain('R(0) = 1');
		// 1 つは 0.99990000…、系は 1 − (1e-4)³
		const text = await draw(MkMfmMtbf, 'MTBF=100000 MTTR=8 t=10 n=3 parallel');
		expect(text).toContain('R(10) = 0.9999');
		expect(text).toContain(`${i18n.ts._mech._mtbf.systemShort} 1 − 1.00e-12`);
	});

	test('1 から離れた値の表示は、4 桁のまま', async () => {
		expect(await draw(MkMfmWeibull, 'beta=2 eta=1000 t=500')).toContain('R(500) = 0.7788');
		expect(await draw(MkMfmMtbf, 'MTBF=2000 MTTR=8 t=100')).toContain('R(100) = 0.9512');
	});
});

describe('100 % にごく近い稼働率', () => {
	test('止まる割合から系の値と停止時間を出す', () => {
		const r = solveMtbf(parseMtbf('MTBF=1000 MTTR=1 n=8 parallel')!);
		expect(rel(r.U, 1 / 1001)).toBeLessThan(1e-12);
		expect(rel(r.Us, (1 / 1001) ** 8)).toBeLessThan(1e-12);
		expect(rel(r.downPerYear, (1 / 1001) ** 8 * 8760)).toBeLessThan(1e-12);
		const none = solveMtbf(parseMtbf('MTBF=1000 MTTR=0 n=8 parallel')!);
		expect([none.As, none.downPerYear]).toEqual([1, 0]);
	});

	test('表示', async () => {
		expect(formatAvailability(1, 0)).toBe('100%');
		expect(formatAvailability(2000 / 2008, 8 / 2008)).toBe('99.6%');
		expect(formatAvailability(1 - 1 / 1001, 1 / 1001)).toBe('99.900%');
		expect(formatAvailability(1 - 1.234e-6, 1.234e-6)).toBe('99.99988%');
		expect(formatAvailability(1 - 1e-10, 1e-10)).toBe('99.99999999%');
		expect(formatAvailability(1, 1e-12)).toBe('1 − 1.00e-12');
		// (1/1001)⁸ = 9.92e-25、8760 倍で 8.69e-21
		const text = await draw(MkMfmMtbf, 'MTBF=1000 MTTR=1 n=8 parallel');
		expect(text).toContain('A = 1 − 9.92e-25');
		expect(text).toContain(i18n.tsx._mech._mtbf.down({ h: '8.69e-21' }));
		expect(text).not.toContain('100%');
	});
});

describe('工程能力の丸めと小さい値', () => {
	const solve = (src: string) => {
		const p = parseCpk(src);
		if (p.kind !== 'ok') throw new Error(p.error.code);
		return solveCpk(p.input);
	};

	test('群内の差が丸めの誤差だけなら σ_w は 0', () => {
		const r = solve('lsl=0 usl=1\n0.3,0.30000000000000004\n0.5,0.5');
		expect(r.sigmaW).toBe(0);
		expect(r.within).toBeNull();
		expect(r.overall).not.toBeNull();
		// 差が値の 1e-9 倍なら、丸めの誤差ではないので出す（σ_w = 1e-9/2/1.128）
		const s = solve('lsl=0 usl=1\n0.5,0.500000001\n0.5,0.5');
		expect(rel(s.sigmaW!, 1e-9 / 2 / 1.128)).toBeLessThan(1e-6);
		expect(s.within).not.toBeNull();
	});

	test('0 でない値の大きさの下限', () => {
		expect(parseCpk('lsl=0 usl=1\n1e-170 2e-170')).toEqual({ kind: 'error', error: { code: 'small', min: CPK_VALUE_MIN } });
		expect(parseCpk('lsl=0 usl=1\n-9.9e-101 0')).toEqual({ kind: 'error', error: { code: 'small', min: CPK_VALUE_MIN } });
		// 下限ちょうどと 0 は通り、s も出る（1e-100 と 3e-100 の s は √2 × 1e-100）
		expect(rel(solve('lsl=0 usl=1\n1e-100 3e-100').s, Math.SQRT2 * 1e-100)).toBeLessThan(1e-12);
		expect(solve('lsl=-1 usl=1\n0 0.5').s).toBeGreaterThan(0);
	});
});

describe('上昇角が 30° を超える離陸', () => {
	const takeoff = (src: string) => {
		const r = solveTakeoff(parseTakeoff(src));
		if (r.mode !== 'takeoff') throw new Error('mode');
		return r;
	};
	const src = 'w=12000 s=28 clmax=1.6';

	test('円弧の途中で障害物を越えるなら距離を出す', () => {
		const r = takeoff(`${src} t=70000`);
		if (r.air == null || r.total == null) throw new Error('air');
		expect(r.air.climbAngle * 180 / Math.PI).toBeGreaterThan(CLIMB_ANGLE_MAX_DEG);
		expect(r.air.clearedInArc).toBe(true);
		expect(r.air.climb).toBe(0);
		// 円の式: 水平距離² = 2Rh − h²（h = 50 ft = 15.24 m）
		expect(rel(r.air.transition ** 2, 2 * r.air.radius * 15.24 - 15.24 ** 2)).toBeLessThan(1e-12);
		// 地上滑走を別に中点則で積分した値 561.40 m と、円弧 304.22 m の和
		expect(r.total).toBeCloseTo(865.62, 1);
		expect(r.steepDeg).toBeNull();
	});

	test('推力を増やしても距離は跳ばず、短くなっていく', () => {
		let last = Infinity;
		for (let t = 60000; t <= 110000; t += 1000) {
			const total = takeoff(`${src} t=${t}`).total;
			expect(total, String(t)).not.toBeNull();
			expect(total!).toBeLessThan(last);
			if (last < Infinity) expect(last - total!, String(t)).toBeLessThan(25);
			last = total!;
		}
	});

	test('円弧の 30° までに越えないときと、定常の上昇が無いときは、今までどおり出さない', () => {
		// 翼面荷重が小さく、30° までの円弧の高さが約 6 m しかない
		const light = takeoff('w=100 s=15 t=700');
		expect([light.air, light.total]).toEqual([null, null]);
		expect(light.steepDeg).toBeGreaterThan(CLIMB_ANGLE_MAX_DEG);
		const vertical = takeoff(`${src} t=200000`);
		expect([vertical.air, vertical.total, vertical.steepDeg]).toEqual([null, null, null]);
	});

	test('内訳の図は、地上滑走と引き起こしの 2 つ', async () => {
		const text = await draw(MkMfmTakeoff, `${src} t=70000`);
		expect(text).toContain(i18n.tsx._mech._takeoff.total({ h: 50, s: '865.6 m' }));
		expect(text).toContain(i18n.tsx._mech._takeoff.clearedInArc({ h: 50 }));
		expect(text).not.toContain(i18n.ts._mech._takeoff.noSteady);
		const bar = document.querySelector('svg[viewBox="0 0 300 12"]')!;
		const rects = [...bar.querySelectorAll('rect')];
		expect(rects).toHaveLength(2);
		expect(rects.reduce((s, e) => s + Number(e.getAttribute('width')), 0)).toBeCloseTo(300, 6);
	});

	test('障害物の高さの一覧は、表示言語の区切りで並べる', async () => {
		expect(await draw(MkMfmTakeoff, 'obs=40')).toContain(i18n.tsx._mech._takeoff.wordObs({ values: `35${i18n.ts._mech._punct.sep}50` }));
	});
});

describe('板カムの 360° の継ぎ目', () => {
	/** ローラーを θ に置いたときに、輪郭へ食い込む深さ [mm] */
	function bite(c: CamInput, outline: [number, number][], deg: number): number {
		const theta = deg * Math.PI / 180;
		const y = Math.sqrt((c.rb + c.rr) ** 2 - c.e ** 2) + camMotion(c, theta).s;
		const px = c.e * Math.cos(theta) + y * Math.sin(theta);
		const py = -c.e * Math.sin(theta) + y * Math.cos(theta);
		let nearest = Infinity;
		outline.forEach(([ax, ay], i) => {
			const [bx, by] = outline[(i + 1) % outline.length];
			const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
			const u = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / len2));
			nearest = Math.min(nearest, Math.hypot(ax + u * (bx - ax) - px, ay + u * (by - ay) - py));
		});
		return c.rr - nearest;
	}

	test.each([
		'harmonic h=187 rise=355 top=0 fall=5 rb=11 rr=66',
		'harmonic h=20 rise=3 top=350 fall=7 rb=30 rr=10',
		'poly5 h=60 rise=350 top=0 fall=10 rb=15 rr=30 e=5',
		'uniform h=20 rise=340 top=0 fall=20 rb=20 rr=20',
	])('%s: ローラーは継ぎ目の前後で輪郭に食い込まない', (source) => {
		const c = parseCam(source)!;
		const { outline } = solveCam(c);
		for (let deg = -8; deg <= 8; deg += 0.05) expect(bite(c, outline, deg), String(deg)).toBeLessThan(0.05);
	});
});

describe('伸ばしきった・畳みきった腕', () => {
	test('外の円の上は θ2 = 0、内の円の上は θ2 = 180° ちょうど', () => {
		// (1.08, 1.44) は原点から 1.8 = L1 + L2
		const s = inverseArm2(1, 0.8, 1.08, 1.44);
		expect(s).toEqual({ kind: 'edge', a: { t1: Math.atan2(1.44, 1.08), t2: 0 } });
		// (0.12, 0.16) は原点から 0.2 = |L1 − L2|
		for (const [L1, L2] of [[1, 0.8], [0.8, 1]]) {
			const p = inverseArm2(L1, L2, 0.12, 0.16);
			expect(p.kind).toBe('edge');
			expect(p.a.t2).toBe(Math.PI);
			const { tip } = forwardArm2(L1, L2, p.a);
			expect(Math.hypot(tip[0] - 0.12, tip[1] - 0.16)).toBeLessThan(1e-14);
		}
	});
});
