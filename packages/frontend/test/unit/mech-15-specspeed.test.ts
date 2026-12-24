/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2026.12.0-mech.8 のポンプと水車の比速度（$[specspeed]）

import { describe, expect, test } from 'vitest';
import { HP_KW, parseSpecspeed, solveSpecspeed, SPECSPEED_AXIS, SPECSPEED_BANDS, SPECSPEED_RANGES } from '@/utility/specspeed.js';

function solve(src: string) {
	const p = parseSpecspeed(src);
	if (p.kind === 'error') throw new Error(`${p.code} ${p.key}`);
	return solveSpecspeed(p.input);
}

describe('ポンプの比速度', () => {
	test('見本。手計算 1450·√2/30^0.75 = 2050.61/12.8186 = 159.97', () => {
		const r = solve('pump Q=2 H=30 n=1450');
		expect(r.ns).toBeCloseTo(159.97, 2);
		expect(r.forms).toEqual(['centrifugal']);
	});

	test('単位の換算: m³/s 系は 1/√60、米国の単位は 6.67 倍、無次元は手計算と合う', () => {
		const r = solve('pump Q=2 H=30 n=1450');
		expect(r.nq! * Math.sqrt(60)).toBeCloseTo(r.ns, 10);
		expect(r.us / r.ns).toBeCloseTo(6.67, 2);
		// ω = 151.844 rad/s、√(1/30) = 0.182574、(9.80665·30)^0.75 = 71.036
		expect(r.omega).toBeCloseTo(151.844 * 0.182574 / 71.036, 4);
	});

	test('流量を m³/s で書く。3000 min⁻¹・6 m・0.2 m³/s は手計算で 3000·0.44721/3.8337 = 350', () => {
		const r = solve('pump Qs=0.2 H=6 n=3000');
		expect(r.nq).toBeCloseTo(350, 0);
		expect(r.forms).toEqual([]);
		expect(r.outside).toBe('above');
		expect(solve('pump Qs=0.05 H=30 n=1450').ns).toBeCloseTo(solve('pump Q=3 H=30 n=1450').ns, 10);
	});

	test('両吸込は 1/√2 倍、多段は段数の 3/4 乗倍', () => {
		const base = solve('pump Q=2 H=30 n=1450').ns;
		expect(solve('pump double Q=2 H=30 n=1450').ns).toBeCloseTo(base / Math.SQRT2, 10);
		expect(solve('pump Q=2 H=30 n=1450 stages=3').ns).toBeCloseTo(base * 3 ** 0.75, 10);
		expect(solve('double Q=4 H=60 pump n=1450 stages=2').ns).toBeCloseTo(base, 10);
	});
});

describe('水車の比速度', () => {
	test('見本。300·√1000/100^1.25 = 300·31.623/316.23 = 30', () => {
		const r = solve('turbine P=1000 H=100 n=300');
		expect(r.ns).toBeCloseTo(30, 10);
		expect(r.nq).toBeNull();
		// 1 hp = 0.7457 kW、1 ft = 0.3048 m
		expect(HP_KW).toBeCloseTo(0.7457, 4);
		expect(r.us / r.ns).toBeCloseTo(0.3048 ** 1.25 / Math.sqrt(0.7457), 4);
		// ω = 31.4159、√(P/ρ) = √1000 = 31.623、(980.665)^1.25 = 5487.8
		expect(r.omega).toBeCloseTo(31.4159 * 31.623 / 5487.8, 4);
		// ちょうど端の値は、丸めで外れない
		expect(r.forms).toEqual(['pelton']);
	});

	test('形式の目安', () => {
		expect(solve('turbine P=1000 H=100 n=1000').forms).toEqual(['francis']);
		expect(solve('turbine P=10000 H=10 n=60').forms).toEqual(['francis', 'kaplan']);
		expect(solve('turbine P=10000 H=10 n=130').forms).toEqual(['kaplan']);
		expect(solve('turbine P=1000 H=100 n=400').outside).toBe('between');
		expect(solve('turbine P=10 H=500 n=100').outside).toBe('below');
	});
});

test('形式の帯は、隣どうしの順に並び、図の範囲に収まる', () => {
	for (const kind of ['pump', 'turbine'] as const) {
		const bands = SPECSPEED_BANDS[kind];
		for (const [i, b] of bands.entries()) {
			expect(b.min).toBeLessThan(b.max);
			expect(b.min).toBeGreaterThan(SPECSPEED_AXIS[kind][0]);
			expect(b.max).toBeLessThan(SPECSPEED_AXIS[kind][1]);
			if (i > 0) expect(b.min).toBeGreaterThan(bands[i - 1].min);
		}
	}
});

test('範囲の端の組み合わせと乱数で、値はすべて有限で正', () => {
	let s = 8;
	const rand = () => {
		s = (s * 1103515245 + 12345) % 2147483648;
		return s / 2147483648;
	};
	const g = SPECSPEED_RANGES;
	const pick = (key: keyof typeof SPECSPEED_RANGES) => {
		const { min, max } = g[key];
		const u = rand();
		return u < 0.25 ? min : u > 0.75 ? max : min * (max / min) ** rand();
	};
	for (let i = 0; i < 600; i++) {
		const src = i % 2 === 0
			? `turbine P=${pick('P')} H=${pick('H')} n=${pick('n')}`
			: `pump ${rand() < 0.5 ? 'double ' : ''}${rand() < 0.5 ? `Q=${pick('Q')}` : `Qs=${pick('Qs')}`} H=${pick('H')} n=${pick('n')} stages=${Math.round(pick('stages'))}`;
		const r = solve(src);
		for (const v of [r.ns, r.nq ?? 1, r.us, r.omega, r.used.q, r.used.h]) {
			expect(Number.isFinite(v) && v > 0, src).toBe(true);
		}
		expect(r.forms.length > 0, src).toBe(r.outside == null);
	}
});

test('読めない書き方は理由を返す', () => {
	const code = (src: string) => {
		const p = parseSpecspeed(src);
		return p.kind === 'error' ? [p.code, p.key] : null;
	};
	expect(code('Q=2 H=30 n=1450')).toEqual(['kind', undefined]);
	expect(code('pump turbine H=30 n=1450')).toEqual(['kind', undefined]);
	expect(code('pump pump Q=2 H=30 n=1450')).toEqual(['syntax', undefined]);
	expect(code('fan Q=2 H=30 n=1450')).toEqual(['word', 'fan']);
	expect(code('pump H=30 n=1450')).toEqual(['flow', undefined]);
	expect(code('pump Q=2 Qs=0.03 H=30 n=1450')).toEqual(['flow', undefined]);
	expect(code('pump Q=2 n=1450')).toEqual(['need', 'H']);
	expect(code('pump Q=2 H=30')).toEqual(['need', 'n']);
	expect(code('turbine H=30 n=300')).toEqual(['need', 'P']);
	expect(code('turbine double P=1 H=30 n=300')).toEqual(['notFor', 'double']);
	expect(code('turbine P=1 H=30 n=300 stages=2')).toEqual(['notFor', 'stages']);
	expect(code('pump P=1 Q=2 H=30 n=1450')).toEqual(['notFor', 'P']);
	expect(code('pump Q=2 H=30 n=1450 toString=1')).toEqual(['option', 'toString']);
	expect(code('pump Q=0 H=30 n=1450')).toEqual(['range', 'Q']);
	// 0 でなくても、小さすぎる値は断る（比速度が無限大になるため）
	expect(code('pump Q=1e-262 H=30 n=1450')).toEqual(['range', 'Q']);
	expect(code('pump Qs=1e-9 H=30 n=1450')).toEqual(['range', 'Qs']);
	expect(code('turbine P=1 H=1e-262 n=300')).toEqual(['range', 'H']);
	expect(code('turbine P=1e-262 H=1 n=300')).toEqual(['range', 'P']);
	expect(code('turbine P=1 H=1 n=1e-262')).toEqual(['range', 'n']);
	expect(code('pump Q=2 H=-30 n=1450')).toEqual(['range', 'H']);
	expect(code('pump Q=2 H=30 n=1e9')).toEqual(['range', 'n']);
	expect(code('pump Q=2 H=30 n=Infinity')).toEqual(['option', 'n']);
	expect(code('pump Q=2 H=30 n=1450 stages=1.5')).toEqual(['range', 'stages']);
	expect(code(`pump Q=2 H=30 n=1450 ${'x'.repeat(400)}`)).toEqual(['tooLong', undefined]);
});
