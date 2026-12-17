/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey の CAE の軽い伸ばし（mech.11）の試験。熱伝導の温度の分布を熱応力に使う連成、安全率、CSV の書き出し、メッシュの印

import { describe, expect, test } from 'vitest';
import { CAE_MATERIALS, orthoPreset, withOrtho } from '@/utility/cae-model.js';
import type { CaeModel } from '@/utility/cae-model.js';
import { buildMesh } from '@/utility/cae-mesh.js';
import { CaeSolveError, optimizeTopology, solveStatic } from '@/utility/cae-fem.js';
import { runCae } from '@/utility/cae-run.js';
import { parseCaeMfm } from '@/utility/cae-presets.js';
import { CAE_CSV_MAX_ROWS, SAFETY_MAX, caeCsv, meshFingerprint, nearestNode, safetyFactor, splitDisp } from '@/utility/cae-export.js';

function maxAbsDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
	let d = 0;
	for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
	return d;
}

function maxAbs(a: ArrayLike<number>): number {
	let d = 0;
	for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i]));
	return d;
}

// 辺の番号: 0 が下、1 が右、2 が上、3 が左。頂点 0 を x・y、頂点 1 を y で止める（静定。熱で自由に伸びられる）
function freeBar(): CaeModel {
	return {
		type: 'mech-cae',
		version: 1,
		outline: [[0, 0], [100, 0], [100, 10], [0, 10]],
		holes: [],
		supports: [{ target: { kind: 'vertex', i: 0 }, fix: 'xy' }, { target: { kind: 'vertex', i: 1 }, fix: 'y' }],
		loads: [],
		material: CAE_MATERIALS.steel,
		thickness: 1,
		plane: 'stress',
		dT: 0,
		meshSize: 5,
	};
}

describe('熱伝導の温度の分布を熱応力に使う（mech.11）', () => {
	const cases: [string, (m: CaeModel) => CaeModel][] = [
		['等方・平面応力', m => m],
		['等方・平面ひずみ', m => ({ ...m, plane: 'strain' })],
		['直交異方性の積層', m => withOrtho(m, { ...orthoPreset('cfrp', 30), layup: '(0/45/-45/90)s' })],
	];
	for (const [name, f] of cases) {
		test(`一様な温度の分布は、今の一様な ΔT と同じ答え（${name}）`, () => {
			const base = f(parseCaeMfm('cantilever')!.model);
			const mesh = buildMesh(base);
			const nn = mesh.xy.length / 2;
			const a = solveStatic({ ...base, dT: 30 }, mesh);
			// temp を渡すと model.dT は使わない（ここで 999 にしても答えは変わらない）
			const b = solveStatic({ ...base, dT: 999 }, mesh, undefined, new Float64Array(nn).fill(30));
			const scaleU = Math.max(a.maxDisp, 1e-30);
			const scaleS = Math.max(a.maxMises, 1e-30);
			expect(maxAbsDiff(a.u, b.u) / scaleU).toBeLessThan(1e-9);
			expect(maxAbsDiff(a.sx, b.sx) / scaleS).toBeLessThan(1e-9);
			expect(maxAbsDiff(a.mises, b.mises) / scaleS).toBeLessThan(1e-9);
			expect(Math.abs(a.reaction[0] - b.reaction[0])).toBeLessThan(1e-6 * Math.max(1, Math.abs(a.reaction[0])));
			expect(Math.abs(a.reaction[1] - b.reaction[1])).toBeLessThan(1e-6 * Math.max(1, Math.abs(a.reaction[1])));
			if (a.strength != null) expect(maxAbsDiff(a.strength, b.strength!)).toBeLessThan(1e-9);
		});
	}

	test('直線の温度の分布（ΔT = x [K/mm]）は、静定に支えた板では応力が出ず、変位は ux = α(x² − y²)/2、uy = αxy', () => {
		const m = freeBar();
		const mesh = buildMesh(m);
		const nn = mesh.xy.length / 2;
		const temp = new Float64Array(nn);
		for (let n = 0; n < nn; n++) temp[n] = mesh.xy[n * 2];
		const r = solveStatic(m, mesh, undefined, temp);
		const alpha = m.material.alpha;
		// 熱の応力 EαΔT は最大で 200000 × 11.7e-6 × 100 ≈ 234 MPa。その 1e-6 より小さい
		expect(r.maxMises).toBeLessThan(234e-6);
		let err = 0;
		for (let n = 0; n < nn; n++) {
			const x = mesh.xy[n * 2]; const y = mesh.xy[n * 2 + 1];
			err = Math.max(err, Math.abs(r.u[n * 2] - alpha * (x * x - y * y) / 2), Math.abs(r.u[n * 2 + 1] - alpha * x * y));
		}
		expect(err / r.maxDisp).toBeLessThan(1e-8);
		expect(Math.abs(r.reaction[0])).toBeLessThan(1e-6);
		expect(Math.abs(r.reaction[1])).toBeLessThan(1e-6);
	});

	test('両端を x で止めた棒に、左右で違う一様でない温度: 一様な温度の平均と同じ応力 σx = −Eα·ΔT の平均（平面応力・y は自由）', () => {
		const m: CaeModel = { ...freeBar(), supports: [{ target: { kind: 'edge', i: 3 }, fix: 'x' }, { target: { kind: 'edge', i: 1 }, fix: 'x' }, { target: { kind: 'vertex', i: 0 }, fix: 'y' }] };
		const mesh = buildMesh(m);
		const nn = mesh.xy.length / 2;
		// ΔT = 20 + 0.4x（平均 40 K）。棒の長さが変わらないので、σx = −Eα × 平均の ΔT（x によらず一様。y の向きは自由に伸びる）
		const temp = new Float64Array(nn);
		for (let n = 0; n < nn; n++) temp[n] = 20 + 0.4 * mesh.xy[n * 2];
		const r = solveStatic(m, mesh, undefined, temp);
		const want = -m.material.E * m.material.alpha * 40;
		// 真ん中あたりの節点で見る
		const n = nearestNode(mesh, 50, 5);
		expect(r.sx[n] / want).toBeCloseTo(1, 3);
	});

	test('温度の分布の長さが合わない・有限でなければ解かない。すべて 0 で荷重も無ければ noLoad', () => {
		const m = freeBar();
		const mesh = buildMesh(m);
		const nn = mesh.xy.length / 2;
		const code = (f: () => unknown) => {
			try { f(); } catch (e) { return e instanceof CaeSolveError ? e.code : 'other'; }
			return 'ok';
		};
		expect(code(() => solveStatic(m, mesh, undefined, new Float64Array(nn - 1)))).toBe('tempMismatch');
		const bad = new Float64Array(nn); bad[3] = Number.NaN;
		expect(code(() => solveStatic(m, mesh, undefined, bad))).toBe('tempMismatch');
		// 一様な ΔT があっても、温度の分布（すべて 0）を渡したら使わない
		expect(code(() => solveStatic({ ...m, dT: 50 }, mesh, undefined, new Float64Array(nn)))).toBe('noLoad');
		const one = new Float64Array(nn); one[5] = 1;
		expect(code(() => solveStatic(m, mesh, undefined, one))).toBe('ok');
	});

	test('熱伝導の結果を runCae の静解析に渡す。メッシュが替わると tempMismatch', () => {
		const m = parseCaeMfm('plate-hole mode=heat htc=50')!.model;
		const heat = runCae({ analysis: 'heat', model: m });
		expect(heat.ok).toBe(true);
		if (!heat.ok || heat.analysis !== 'heat') return;
		const T0 = m.heat!.T0;
		const dT = Array.from(heat.heat.T, t => t - T0);
		expect(maxAbs(dT)).toBeGreaterThan(1);
		const fp = meshFingerprint(heat.mesh);
		const s = runCae({ analysis: 'static', model: m, temp: { dT, fingerprint: fp } });
		expect(s.ok).toBe(true);
		if (s.ok && s.analysis === 'static') expect(s.field.maxMises).toBeGreaterThan(0);
		const s2 = runCae({ analysis: 'static', model: { ...m, meshSize: (m.meshSize ?? heat.mesh.size) * 1.3 }, temp: { dT, fingerprint: fp } });
		expect(s2).toEqual({ ok: false, code: 'tempMismatch' });
	});

	test('トポロジー最適化は熱を使わない（今までどおり）', () => {
		const m = { ...parseCaeMfm('cantilever')!.model, dT: 100 };
		const a = optimizeTopology(m, buildMesh(m), { iterations: 3 });
		const b = optimizeTopology({ ...m, dT: 0 }, buildMesh(m), { iterations: 3 });
		expect(maxAbsDiff(a.density, b.density)).toBeLessThan(1e-12);
	});
});

describe('安全率（mech.11）', () => {
	test('等方は σy ÷ ミーゼス、応力 0 は Infinity', () => {
		const m = parseCaeMfm('cantilever')!.model;
		const sf = safetyFactor(m, { mises: Float64Array.from([0, 49, 245, 490]) });
		expect(Array.from(sf)).toEqual([Infinity, 5, 1, 0.5]);
	});

	test('直交異方性は 1/R の逆数（層ごとの最小の R）', () => {
		const m = withOrtho(parseCaeMfm('cantilever')!.model, orthoPreset('cfrp', 0));
		const sf = safetyFactor(m, { mises: Float64Array.from([100, 100]), strength: Float64Array.from([0.5, 0]) });
		expect(Array.from(sf)).toEqual([2, Infinity]);
	});

	test('解いた結果では、最小の安全率は σy ÷ 最大のミーゼス', () => {
		const m = parseCaeMfm('plate-hole')!.model;
		const f = solveStatic(m, buildMesh(m));
		const sf = safetyFactor(m, f);
		expect(Math.min(...sf)).toBeCloseTo(m.material.sy / f.maxMises, 9);
		expect(SAFETY_MAX).toBe(3);
	});
});

describe('CSV の書き出しとメッシュの印（mech.11）', () => {
	test('1 行目は列の名前、行は節点の数、無限大は空', () => {
		const mesh = { xy: Float64Array.from([0, 0, 1.5, 2]) };
		const csv = caeCsv(mesh, [{ name: 'a', values: [1, Infinity] }, { name: 'b', values: Float64Array.from([1 / 3, -2e-9]) }])!;
		expect(csv.split('\r\n')).toEqual(['node,x_mm,y_mm,a,b', '1,0,0,1,0.3333333', '2,1.5,2,,-2e-9', '']);
		expect(caeCsv(mesh, [{ name: 'a', values: [1] }])).toBeNull();
		expect(caeCsv({ xy: new Float64Array((CAE_CSV_MAX_ROWS + 1) * 2) }, [])).toBeNull();
	});

	test('解いた結果を書き出せる（変位を分けて、行の数が節点の数）', () => {
		const m = parseCaeMfm('cantilever')!.model;
		const mesh = buildMesh(m);
		const f = solveStatic(m, mesh);
		const { ux, uy } = splitDisp(f.u);
		const csv = caeCsv(mesh, [{ name: 'ux_mm', values: ux }, { name: 'uy_mm', values: uy }, { name: 'mises_MPa', values: f.mises }])!;
		expect(csv.trimEnd().split('\r\n').length).toBe(mesh.xy.length / 2 + 1);
	});

	test('同じモデルなら同じ印、メッシュの大きさや形を変えると違う印', () => {
		const m = parseCaeMfm('plate-hole')!.model;
		const mesh = buildMesh(m);
		const a = meshFingerprint(mesh);
		expect(meshFingerprint(buildMesh(JSON.parse(JSON.stringify(m))))).toBe(a);
		expect(meshFingerprint(buildMesh({ ...m, meshSize: mesh.size * 1.4 }))).not.toBe(a);
		const moved = { ...m, holes: m.holes.map(h => ({ ...h, x: h.x + 1 })) };
		expect(meshFingerprint(buildMesh(moved))).not.toBe(a);
	});

	test('一番近い節点', () => {
		const mesh = { xy: Float64Array.from([0, 0, 10, 0, 0, 10]) };
		expect(nearestNode(mesh, 8, 1)).toBe(1);
		expect(nearestNode(mesh, -1, 7)).toBe(2);
		expect(nearestNode({ xy: new Float64Array(0) }, 0, 0)).toBe(-1);
	});
});
