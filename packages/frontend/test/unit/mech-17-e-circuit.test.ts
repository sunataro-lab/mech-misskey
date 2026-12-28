/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// $[circuit] の計算の試験（Mech-Misskey で追加）。伝達関数は、節点方程式を複素数の連立方程式として数値で解く別のコードと比べる

import { describe, expect, test } from 'vitest';
import type { CircuitInput, CircuitKind, CircuitPart, CircuitResult } from '@/utility/circuit.js';
import { CIRCUIT_KINDS, CIRCUIT_RANGES, circuitKeys, circuitTf, engText, lowPassCutoffRatio, parseCircuit, parseValue, solveCircuit, unitOf } from '@/utility/circuit.js';
import { drawCircuit } from '@/utility/circuit-draw.js';
import { evalPolyComplex } from '@/utility/control.js';

const KINDS = Object.keys(CIRCUIT_KINDS) as CircuitKind[];

function read(source: string): CircuitInput {
	const p = parseCircuit(source);
	if (p.kind !== 'ok') throw new Error(`${source}: ${p.code}`);
	return p.input;
}

function solve(source: string): CircuitResult {
	const r = solveCircuit(read(source));
	if (r == null) throw new Error(source);
	return r;
}

function code(source: string): string {
	const p = parseCircuit(source);
	return p.kind === 'ok' ? 'ok' : 'key' in p ? `${p.code} ${p.key}` : p.code;
}

function expectRel(actual: number, expected: number, tol: number, message?: string) {
	expect(Math.abs(actual / expected - 1), `${message ?? ''} ${actual} / ${expected}`).toBeLessThan(tol);
}

// ---- 比べる側: 節点方程式 ----

type Cx = [number, number];
const add = (a: Cx, b: Cx): Cx => [a[0] + b[0], a[1] + b[1]];
const mul = (a: Cx, b: Cx): Cx => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const div = (a: Cx, b: Cx): Cx => {
	const d = b[0] * b[0] + b[1] * b[1];
	return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
};
const neg = (a: Cx): Cx => [-a[0], -a[1]];

/** 複素数の連立 1 次方程式（行を大きさでそろえてから、部分ピボット選択） */
function linsolve(A: Cx[][], b: Cx[]): Cx[] {
	const n = b.length;
	const M = A.map((row, i) => {
		const s = Math.max(...row.map(c => Math.hypot(...c)));
		return [...row, b[i]].map((c): Cx => [c[0] / s, c[1] / s]);
	});
	for (let i = 0; i < n; i++) {
		let p = i;
		for (let r = i + 1; r < n; r++) if (Math.hypot(...M[r][i]) > Math.hypot(...M[p][i])) p = r;
		[M[i], M[p]] = [M[p], M[i]];
		for (let r = 0; r < n; r++) {
			if (r === i) continue;
			const f = div(M[r][i], M[i][i]);
			for (let c = i; c <= n; c++) M[r][c] = add(M[r][c], neg(mul(f, M[i][c])));
		}
	}
	return M.map((row, i) => div(row[n], row[i]));
}

/** 部品をつなぐ 2 つの節点。g は接地、in（差動なら in1・in2）は入力、out は出力。amp は [V+, V−] */
type Net = { parts: [CircuitPart, string, string][]; amp?: [string, string] };
const NETS: Record<CircuitKind, Net> = {
	'rc-low': { parts: [['R', 'in', 'out'], ['C', 'out', 'g']] },
	'rc-high': { parts: [['C', 'in', 'out'], ['R', 'out', 'g']] },
	'rlc-low': { parts: [['R', 'in', 'a'], ['L', 'a', 'out'], ['C', 'out', 'g']] },
	'rlc-high': { parts: [['R', 'in', 'a'], ['C', 'a', 'out'], ['L', 'out', 'g']] },
	'rlc-band': { parts: [['L', 'in', 'a'], ['C', 'a', 'out'], ['R', 'out', 'g']] },
	'rlc-notch': { parts: [['R', 'in', 'out'], ['L', 'out', 'a'], ['C', 'a', 'g']] },
	'sk-low': { parts: [['R1', 'in', 'x'], ['R2', 'x', 'p'], ['C1', 'x', 'out'], ['C2', 'p', 'g']], amp: ['p', 'out'] },
	'sk-high': { parts: [['C1', 'in', 'x'], ['C2', 'x', 'p'], ['R1', 'x', 'out'], ['R2', 'p', 'g']], amp: ['p', 'out'] },
	inverting: { parts: [['R1', 'in', 'n'], ['R2', 'n', 'out']], amp: ['g', 'n'] },
	noninverting: { parts: [['R1', 'n', 'g'], ['R2', 'n', 'out']], amp: ['in', 'n'] },
	follower: { parts: [], amp: ['in', 'out'] },
	difference: { parts: [['R1', 'in1', 'n'], ['R2', 'n', 'out'], ['R1', 'in2', 'p'], ['R2', 'p', 'g']], amp: ['p', 'n'] },
	integrator: { parts: [['R', 'in', 'n'], ['C', 'n', 'out']], amp: ['g', 'n'] },
	differentiator: { parts: [['C', 'in', 'n'], ['R', 'n', 'out']], amp: ['g', 'n'] },
};

/** 周波数 f [Hz] での Vout / Vin（差動は V2 = 1/2、V1 = −1/2） */
function nodal({ kind, parts, gbw }: CircuitInput, f: number): Cx {
	const net = NETS[kind];
	const w = 2 * Math.PI * f;
	const known: Record<string, Cx> = { g: [0, 0], in: [1, 0], in1: [-0.5, 0], in2: [0.5, 0] };
	const nodes = [...new Set([...net.parts.flatMap(p => [p[1], p[2]]), ...(net.amp ?? []), 'out'])].filter(n => !Object.hasOwn(known, n));
	const A = nodes.map(() => nodes.map((): Cx => [0, 0]));
	const b = nodes.map((): Cx => [0, 0]);
	const put = (row: number, node: string, y: Cx) => {
		const i = nodes.indexOf(node);
		if (i >= 0) A[row][i] = add(A[row][i], y);
		else b[row] = add(b[row], neg(mul(y, known[node])));
	};
	nodes.forEach((node, row) => {
		if (node === 'out' && net.amp != null) {
			// オペアンプの出力は、電流の式の代わりに V+ − V− − Vo/A(jω) = 0
			put(row, net.amp[0], [1, 0]);
			put(row, net.amp[1], [-1, 0]);
			if (gbw != null) put(row, 'out', [0, -f / gbw]);
			return;
		}
		for (const [part, n1, n2] of net.parts) {
			if (n1 !== node && n2 !== node) continue;
			const v = parts[part]!;
			const y: Cx = part.startsWith('R') ? [1 / v, 0] : part.startsWith('C') ? [0, w * v] : [0, -1 / (w * v)];
			put(row, node, y);
			put(row, n1 === node ? n2 : n1, neg(y));
		}
	});
	return linsolve(A, b)[nodes.indexOf('out')];
}

const mag = (source: string, f: number) => Math.hypot(...nodal(read(source), f));

const SAMPLES: Record<CircuitKind, string> = {
	'rc-low': 'R=1k C=100n',
	'rc-high': 'R=1k C=100n',
	'rlc-low': 'R=100 L=10m C=1u',
	'rlc-high': 'R=100 L=10m C=1u',
	'rlc-band': 'R=30 L=10m C=1u',
	'rlc-notch': 'R=100 L=10m C=1u',
	'sk-low': 'R1=10k R2=15k C1=20n C2=4n7',
	'sk-high': 'R1=4k7 R2=33k C1=10n C2=15n',
	inverting: 'R1=1k R2=10k',
	noninverting: 'R1=1k R2=9k',
	follower: '',
	difference: 'R1=1k R2=2k2',
	integrator: 'R=10k C=100n',
	differentiator: 'R=10k C=100n',
};

describe('値の読み方', () => {
	test('接頭辞・単位・4k7 の書き方', () => {
		const ohm = (s: string) => parseValue(s, 'Ω');
		expect(['1k', '1K', '4k7', '4R7', '10R', '0.5', '.5', '1e3', '2M', '2m', '10kΩ', '10k\u2126', '10kohm', '100Ohms', '47'].map(ohm))
			.toEqual([1000, 1000, 4700, 4.7, 10, 0.5, 0.5, 1000, 2e6, 2e-3, 10000, 10000, 10000, 100, 47]);
		const farad = (s: string) => parseValue(s, 'F');
		expect(['100n', '100nF', '2n2', '1u', '1\u00b5F', '1\u03bcF', '10p', '1m', '4u7F'].map(farad)).toEqual([1e-7, 1e-7, 2.2e-9, 1e-6, 1e-6, 1e-6, 1e-11, 1e-3, 4.7e-6]);
		expect(['1M', '1MHz', '2.5G', '100kHz', '1m'].map(s => parseValue(s, 'Hz'))).toEqual([1e6, 1e6, 2.5e9, 1e5, 1e-3]);
		expect(parseValue('10mH', 'H')).toBe(0.01);
	});

	test('読めない書き方', () => {
		for (const s of ['', 'k', '-1k', '+1k', '1kk', '1k5k', '4.7k7', '1,000', '10nF', '1e', '1e3k', 'NaN', 'Infinity', '0x10', '１k', '1k\n', '9'.repeat(30)]) expect(parseValue(s, 'Ω'), s).toBeNull();
		for (const s of ['4R7', '10R', '10kΩ', '1H']) expect(parseValue(s, 'F'), s).toBeNull();
	});

	test('m と M を取り違えると、桁が 9 つ違う値として出るか、範囲の外になる', () => {
		expect(engText(read('rc-low R=2m C=100n').parts.R!, 'Ω')).toBe('2 mΩ');
		expect(engText(read('rc-low R=2M C=100n').parts.R!, 'Ω')).toBe('2 MΩ');
		expect(code('follower GBW=1m')).toBe('range GBW');
		expect(code('rc-low R=1k C=1M')).toBe('range C');
	});

	test('接頭辞つきの表示', () => {
		expect([4700, 1e-7, 1591.5494, 999.96, 999.94, 0.001, 1e-13, 1e13, 1e20].map(v => engText(v, 'X'))).toEqual(['4.7 kX', '100 nX', '1.592 kX', '1 kX', '999.9 X', '1 mX', '100 fX', '10 TX', '1.000e+20 X']);
		expect(engText(0, 'F')).toBe('0 F');
	});

	test('種類と引数の誤り', () => {
		for (const s of ['', 'foo', 'RC-low R=1k C=1n', '__proto__', 'constructor', 'toString', 'R=1k C=1n']) expect(code(s), s).toBe('kind');
		expect(code('rc-low R=1k')).toBe('missing C');
		expect(code('rc-low R=1k C=1n L=1m')).toBe('option L');
		expect(code('rc-low R=1k C=1n GBW=1M')).toBe('option GBW');
		expect(code('rc-low R=1k C=1n R=2k')).toBe('option R');
		expect(code('rc-low R=1k C=1n foo')).toBe('option foo');
		expect(code('rc-low R=1k C=1n toString=1')).toBe('option toString');
		expect(code('rc-low R=abc C=1n')).toBe('value R');
		expect(code('rc-low R=0 C=1n')).toBe('range R');
		expect(code(`rc-low R=1k C=1n ${' '.repeat(400)}`)).toBe('tooLong');
	});
});

describe('手計算との比べ', () => {
	test('RC の遮断周波数 1/(2πRC)', () => {
		// 1/(2π × 10³ × 10⁻⁷) = 1591.549 Hz
		for (const k of ['rc-low', 'rc-high']) {
			const r = solve(`${k} R=1k C=100n`);
			expect(r.cutoffs.length).toBe(1);
			expectRel(r.cutoffs[0], 1591.549431, 1e-9);
			expect(r.q).toBeNull();
		}
	});

	test('RLC の共振と Q・帯域', () => {
		// ω0 = 1/√(10⁻² × 10⁻⁶) = 10⁴、Q = ω0L/R = 10、帯域 R/(2πL) = 159.155 Hz
		const [R, L, C] = [10, 10e-3, 1e-6];
		for (const k of ['rlc-low', 'rlc-high', 'rlc-band', 'rlc-notch']) {
			const r = solve(`${k} R=10 L=10m C=1u`);
			expectRel(r.f0!, 1591.549431, 1e-9);
			expectRel(r.q!, 10, 1e-12);
		}
		// リアクタンスの大きさが R になる周波数: ωL − 1/(ωC) = ±R の根
		const root = (sign: number) => (sign * R / (2 * L) + Math.sqrt((R / (2 * L)) ** 2 + 1 / (L * C))) / (2 * Math.PI);
		for (const k of ['rlc-band', 'rlc-notch']) {
			const r = solve(`${k} R=10 L=10m C=1u`);
			expectRel(r.cutoffs[0], root(-1), 1e-12);
			expectRel(r.cutoffs[1], root(1), 1e-12);
			expectRel(r.bandwidth!, 159.1549431, 1e-9);
			expectRel(r.cutoffs[1] - r.cutoffs[0], 159.1549431, 1e-9);
		}
	});

	test('サレン・キー: 部品が全部同じなら f0 = 1/(2πRC)、Q = 1/2（SLOA024B の 4.6 節: 1 kΩ・1 nF で 159 kHz）', () => {
		for (const k of ['sk-low', 'sk-high']) {
			const r = solve(`${k} R1=1k R2=1k C1=1n C2=1n`);
			expectRel(r.f0!, 159154.9431, 1e-9);
			expectRel(r.q!, 0.5, 1e-12);
			// Q = 1/2 は、同じ RC を 2 段重ねたのと同じ。−3 dB は √(√2 − 1) = 0.64359 倍
			expectRel(r.cutoffs[0] / r.f0!, k === 'sk-low' ? 0.6435942529 : 1 / 0.6435942529, 1e-9);
		}
	});

	test('サレン・キー: バターワース（Q = 1/√2）では f0 と −3 dB が重なり、山が無い', () => {
		// 低域は C1 = 2C2・R1 = R2、高域は R2 = 2R1・C1 = C2。f0 = 1/(2π√2 × 10⁴ × 10⁻⁸) = 1125.395 Hz
		for (const s of ['sk-low R1=10k R2=10k C1=20n C2=10n', 'sk-high R1=10k R2=20k C1=10n C2=10n']) {
			const r = solve(s);
			expectRel(r.q!, Math.SQRT1_2, 1e-12);
			expectRel(r.f0!, 1125.395395, 1e-9);
			expectRel(r.cutoffs[0], 1125.395395, 1e-9);
			expect(r.peak).toBeNull();
		}
	});

	test('増幅回路の利得と帯域 GBW/(1 + R2/R1)', () => {
		const inv = solve('inverting R1=1k R2=10k GBW=1M');
		expect(inv.gain).toBe(-10);
		expectRel(inv.cutoffs[0], 1e6 / 11, 1e-12);
		const non = solve('noninverting R1=1k R2=9k GBW=1M');
		expect(non.gain).toBe(10);
		expectRel(non.cutoffs[0], 1e5, 1e-12);
		expectRel(solve('follower GBW=1M').cutoffs[0], 1e6, 1e-12);
		const dif = solve('difference R1=1k R2=2k GBW=3M');
		expect(dif.gain).toBe(2);
		expectRel(dif.cutoffs[0], 1e6, 1e-12);
		for (const s of ['inverting R1=1k R2=10k', 'noninverting R1=1k R2=9k', 'follower', 'difference R1=1k R2=2k']) {
			const r = solve(s);
			expect(r.cutoffs).toEqual([]);
			expect(new Set(r.points.map(p => p.gainDb.toFixed(9))).size, s).toBe(1);
		}
	});

	test('積分・微分は f = 1/(2πRC) で利得 1、傾きは ∓20 dB/dec、位相は +90°・−90°', () => {
		for (const [k, slope, phase] of [['integrator', -20, 90], ['differentiator', 20, -90]] as const) {
			const r = solve(`${k} R=10k C=100n`);
			expectRel(r.unity!, 159.1549431, 1e-9);
			const [a, b] = [r.points[0], r.points[r.points.length - 1]];
			expect((b.gainDb - a.gainDb) / Math.log10(b.f / a.f)).toBeCloseTo(slope, 6);
			for (const p of r.points) expect(p.phaseDeg).toBeCloseTo(phase, 6);
		}
	});

	test('微分回路に GBW を入れると、√(GBW/(2πRC)) に Q² = 2π·GBW·RC の山ができる', () => {
		const r = solve('differentiator R=10k C=100n GBW=1M');
		expectRel(r.f0!, Math.sqrt(1e6 * 159.1549431), 1e-9);
		expectRel(r.q! ** 2, 6283.185307, 1e-9);
		expectRel(r.peak!.gain, 6283.185307, 1e-9);
		expectRel(mag('differentiator R=10k C=100n GBW=1M', r.f0!), 6283.185307, 1e-6);
	});

	test('2 次の低域の −3 dB の比は、Q が大きくても小さくても式を満たす', () => {
		for (const q of [1e-6, 0.01, 0.5, Math.SQRT1_2, 1, 30, 1e6]) {
			const x = lowPassCutoffRatio(q);
			expectRel((1 - x * x) ** 2 + (x / q) ** 2, 2, 1e-9, String(q));
		}
		// Q が小さいと RC 1 段と同じで x ≈ Q、大きいと √(1 + √2)
		expectRel(lowPassCutoffRatio(1e-6), 1e-6, 1e-9);
		expectRel(lowPassCutoffRatio(1e6), Math.sqrt(1 + Math.SQRT2), 1e-9);
	});
});

describe('節点方程式を数値で解いた値との比べ', () => {
	const cases = KINDS.flatMap(k => CIRCUIT_KINDS[k].opamp ? [`${k} ${SAMPLES[k]}`, `${k} ${SAMPLES[k]} GBW=1M`, `${k} ${SAMPLES[k]} GBW=5k`] : [`${k} ${SAMPLES[k]}`]);

	test.each(cases)('%s: ゲインと位相', (source) => {
		const input = read(source);
		const r = solve(source);
		const points = r.points.filter((p, i) => i % 7 === 0 && Number.isFinite(p.phaseDeg));
		expect(points.length).toBeGreaterThan(50);
		for (const p of points) {
			const h = nodal(input, p.f);
			// 帯域除去の谷の底では、分子の引き算の桁落ちが両方にある
			const tol = r.shape === 'notch' && Math.abs(p.f / r.f0! - 1) < 0.01 ? 1e-3 : 1e-6;
			expect(Math.abs(20 * Math.log10(Math.hypot(...h)) - p.gainDb), `${source} ${p.f} Hz`).toBeLessThan(tol);
			const diff = Math.atan2(h[1], h[0]) * 180 / Math.PI - p.phaseDeg;
			expect(Math.abs(diff - 360 * Math.round(diff / 360)), `${source} ${p.f} Hz`).toBeLessThan(1e-3);
		}
	});

	test('出した −3 dB の周波数で、利得が通過域の 1/√2 になっている', () => {
		for (const source of cases) {
			const r = solve(source);
			for (const f of r.cutoffs) expectRel(mag(source, f), Math.abs(r.gain!) * Math.SQRT1_2, 1e-6, source);
			if (r.unity != null) expectRel(mag(source, r.unity), 1, 1e-6, source);
			if (r.idealCutoff != null) expectRel(r.idealCutoff, solve(source.replace(/ GBW=.*/, '')).cutoffs[0], 1e-12);
			if (r.peak != null) {
				expectRel(mag(source, r.peak.f), r.peak.gain, 1e-6, source);
				for (const k of [0.99, 1.01]) expect(mag(source, r.peak.f * k)).toBeLessThan(r.peak.gain);
			}
		}
	});

	test('サレン・キーは GBW が大きいほど理想に近づき、小さいと低域の遮断が下がる。高域は上の端が GBW の近くにできる', () => {
		const low = (gbw: string) => solve(`sk-low R1=10k R2=10k C1=20n C2=10n GBW=${gbw}`);
		expectRel(low('100G').cutoffs[0], 1125.395395, 1e-6);
		expect(low('10k').cutoffs[0]).toBeLessThan(low('1M').cutoffs[0]);
		expect(low('3k').cutoffs[0]).toBeLessThan(0.95 * 1125.4);
		const high = solve('sk-high R1=10k R2=20k C1=10n C2=10n GBW=1M');
		expect(high.cutoffs.length).toBe(2);
		expectRel(high.cutoffs[1], 1e6, 0.01);
		// GBW が遮断周波数より低いと、−3 dB まで上がらない
		expect(solve('sk-high R1=10k R2=20k C1=10n C2=10n GBW=300').cutoffs).toEqual([]);
	});
});

describe('範囲の端と、でたらめな値', () => {
	test('範囲の中なら必ず解けて、描く点の数は決まった幅に収まる', () => {
		let seed = 1;
		const random = () => {
			seed = (seed * 48271) % 2147483647;
			return seed / 2147483647;
		};
		for (let i = 0; i < 420; i++) {
			const kind = KINDS[i % KINDS.length];
			const input: CircuitInput = { kind, parts: {}, gbw: null };
			for (const key of circuitKeys(kind)) {
				const { min, max } = CIRCUIT_RANGES[unitOf(key)];
				// 3 回に 1 回は範囲の端
				const v = random() < 1 / 3 ? (random() < 0.5 ? min : max) : min * (max / min) ** random();
				if (key !== 'GBW') input.parts[key] = v;
				else if (random() < 0.7) input.gbw = v;
			}
			const name = JSON.stringify(input);
			const r = solveCircuit(input);
			expect(r, name).not.toBeNull();
			expect(r!.points.length, name).toBeLessThan(700);
			expect(r!.points.every(p => Number.isFinite(p.f) && Number.isFinite(p.gainDb)), name).toBe(true);
			expect(r!.points.filter(p => !Number.isFinite(p.phaseDeg)).length, name).toBeLessThanOrEqual(1);
			expect(Number.isInteger(r!.range[0]) && Number.isInteger(r!.range[1]) && r!.range[1] > r!.range[0], name).toBe(true);
			for (const v of [...r!.cutoffs, r!.f0, r!.q, r!.unity, r!.bandwidth, r!.peak?.f, r!.peak?.gain]) if (v != null) expect(Number.isFinite(v) && v > 0, name).toBe(true);
			// 縦の線は図の中にある
			for (const f of [...r!.cutoffs, ...(r!.unity != null ? [r!.unity] : [])]) {
				expect(Math.log10(f), name).toBeGreaterThan(r!.range[0]);
				expect(Math.log10(f), name).toBeLessThan(r!.range[1]);
			}
			// 閉じた式のほうの遮断周波数を、伝達関数の値で確かめる。Q が極端に大きい帯域は、倍精度では幅が見えないので除く
			if (r!.q == null || r!.q < 1e5) {
				const tf = circuitTf(input);
				for (const f of r!.cutoffs) {
					const at: [number, number] = [0, 2 * Math.PI * f];
					expectRel(Math.hypot(...evalPolyComplex(tf.num, at)) / Math.hypot(...evalPolyComplex(tf.den, at)), Math.abs(r!.gain!) * Math.SQRT1_2, 1e-4, name);
				}
			}
		}
	});
});

describe('回路図', () => {
	const width = (s: string) => s.length * 5.4;
	test.each(KINDS)('%s: 部品の名前と単位つきの値が全部あり、字が枠からはみ出さず重ならない', (kind) => {
		const long: Record<string, string> = { R: '123.4k', L: '12.34m', C: '123.4n', G: '12.34M' };
		const keys = circuitKeys(kind);
		const input = read(`${kind} ${keys.map(k => `${k}=${long[k[0]]}`).join(' ')}`);
		const d = drawCircuit(input);
		const texts = d.texts.map(t => t.text);
		for (const key of keys) {
			const n = kind === 'difference' && key !== 'GBW' ? 2 : 1;
			expect(texts.filter(t => t === key).length, key).toBe(n);
			expect(texts.filter(t => t === engText(key === 'GBW' ? input.gbw! : input.parts[key]!, unitOf(key))).length, key).toBeGreaterThanOrEqual(n);
		}
		expect(d.boxes.length).toBe(CIRCUIT_KINDS[kind].parts.filter(p => p.startsWith('R')).length * (kind === 'difference' ? 2 : 1));
		expect(d.path).not.toMatch(/NaN|undefined/);
		const rects = d.texts.map(t => {
			const w = width(t.text);
			const x = t.anchor === 'start' ? t.x : t.anchor === 'end' ? t.x - w : t.x - w / 2;
			return { text: t.text, x0: x, x1: x + w, y0: t.y - 7, y1: t.y + 1.5 };
		});
		for (const a of rects) {
			expect(a.x0 >= 0 && a.x1 <= d.w && a.y0 >= 0 && a.y1 <= d.h, a.text).toBe(true);
			for (const b of rects) if (a !== b) expect(a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1, `${a.text} / ${b.text}`).toBe(false);
		}
	});
});
