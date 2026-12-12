/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した 2 次元の熱伝導（mech.6）の試験。1 次元の手計算と比べる

import { describe, expect, test } from 'vitest';
import { CAE_LIMITS, CAE_MATERIALS, validateCaeModel } from '@/utility/cae-model.js';
import type { CaeHeat, CaeModel } from '@/utility/cae-model.js';
import { buildMesh } from '@/utility/cae-mesh.js';
import { CaeSolveError } from '@/utility/cae-fem.js';
import { HEAT_FRAMES, solveHeat } from '@/utility/cae-heat.js';
import { runCae } from '@/utility/cae-run.js';
import { CAE_PRESETS, parseCaeMfm, presetDefaults, presetSource } from '@/utility/cae-presets.js';
import { heatBcOf, insertVertex, setHeatBc } from '@/utility/cae-edit.js';

// 辺の番号: 0 が下、1 が右、2 が上、3 が左（反時計回り）
function bar(heat: CaeHeat): CaeModel {
	return {
		type: 'mech-cae',
		version: 1,
		outline: [[0, 0], [100, 0], [100, 10], [0, 10]],
		holes: [],
		supports: [],
		loads: [],
		material: CAE_MATERIALS.steel,
		thickness: 1,
		plane: 'stress',
		dT: 0,
		meshSize: 2.5,
		heat,
	};
}

const steady = (bcs: CaeHeat['bcs']): CaeHeat => ({ k: 50, c: 470, T0: 20, bcs, time: null });

describe('定常の熱伝導', () => {
	test('両端の温度を決めた棒: 温度は直線、通る熱は kAΔT/L', () => {
		const m = bar(steady([
			{ target: { kind: 'edge', i: 3 }, kind: 'temp', T: 100 },
			{ target: { kind: 'edge', i: 1 }, kind: 'temp', T: 20 },
		]));
		const mesh = buildMesh(m);
		const r = solveHeat(m, mesh);
		const n = mesh.xy.length / 2;
		for (let i = 0; i < n; i++) expect(r.T[i]).toBeCloseTo(100 - 0.8 * mesh.xy[i * 2], 6);
		expect(r.minT).toBeCloseTo(20, 6);
		expect(r.maxT).toBeCloseTo(100, 6);
		// q = k ΔT/L = 50 × 80 / 0.1 = 40000 W/m²、Q = q × (10 mm × 1 mm) = 0.4 W
		expect(r.maxFlux).toBeCloseTo(40000, 0);
		expect(r.bcHeat[0]).toBeCloseTo(0.4, 6);
		expect(r.bcHeat[1]).toBeCloseTo(-0.4, 6);
	});

	test('片側を熱伝達で冷やす: 熱の出入りが釣り合い、端の温度は直列の熱抵抗で決まる', () => {
		const h = 50;
		const m = bar(steady([
			{ target: { kind: 'edge', i: 3 }, kind: 'temp', T: 100 },
			{ target: { kind: 'edge', i: 1 }, kind: 'conv', h, Tinf: 20 },
		]));
		const r = solveHeat(m, buildMesh(m));
		expect(r.bcHeat[0]! + r.bcHeat[1]!).toBeCloseTo(0, 9);
		// 単位面積あたりの熱抵抗: L/k + 1/h
		const q = 80 / (0.1 / 50 + 1 / h);
		expect(r.bcHeat[0]).toBeCloseTo(q * 1e-5, 6);
		expect(r.minT).toBeCloseTo(20 + q / h, 4);
	});

	test('温度も熱伝達も無ければ解けない・条件が無ければ解けない', () => {
		const onlyFlux = bar(steady([{ target: { kind: 'edge', i: 3 }, kind: 'flux', q: 1000 }]));
		expect(() => solveHeat(onlyFlux, buildMesh(onlyFlux))).toThrow(CaeSolveError);
		const none = bar(steady([]));
		const r = runCae({ analysis: 'heat', model: none });
		expect(r).toEqual({ ok: false, code: 'noLoad' });
	});
});

describe('非定常の熱伝導', () => {
	test('温度は初めの温度と境界の温度の間にあり、絵の数が決まっている', () => {
		const m = bar({ k: 167, c: 896, T0: 20, time: 600, bcs: [
			{ target: { kind: 'edge', i: 3 }, kind: 'temp', T: 100 },
			{ target: { kind: 'edge', i: 1 }, kind: 'conv', h: 25, Tinf: 20 },
		] });
		const r = solveHeat(m, buildMesh(m));
		expect(r.frames).not.toBeNull();
		expect(r.frames!.length).toBe(HEAT_FRAMES + 1);
		for (const f of r.frames!) {
			for (const t of f.T) {
				expect(t).toBeGreaterThanOrEqual(20 - 1e-6);
				expect(t).toBeLessThanOrEqual(100 + 1e-6);
			}
		}
		// 時間が進むほど、冷えた側の端は温まる
		const far = (f: { T: Float64Array | number[] }) => Math.max(...Array.from(f.T));
		expect(far(r.frames!.at(-1)!)).toBeGreaterThanOrEqual(far(r.frames![1]));
	});
});

describe('書き方と保存', () => {
	test('mode=heat のときだけ熱のキーを読む', () => {
		const ok = parseCaeMfm('plate-hole mode=heat Th=100 htc=50 Tinf=20');
		expect(ok?.analysis).toBe('heat');
		expect(ok?.show).toBe('temp');
		expect(ok?.model.heat?.bcs.some(b => b.kind === 'conv')).toBe(true);
		expect(parseCaeMfm('plate-hole Th=100')).toBeNull();
		expect(parseCaeMfm('plate-hole mode=heat show=mises')).toBeNull();
		expect(parseCaeMfm('plate-hole show=temp')).toBeNull();
	});

	test('JSON の往復で熱の条件が残り、範囲の外ははねる', () => {
		const m = bar(steady([
			{ target: { kind: 'edge', i: 3 }, kind: 'temp', T: 100 },
			{ target: { kind: 'edge', i: 1 }, kind: 'conv', h: 25, Tinf: 20 },
		]));
		const back = validateCaeModel(JSON.parse(JSON.stringify(m)));
		expect(back?.heat?.bcs).toHaveLength(2);
		expect(validateCaeModel({ ...m, heat: { ...m.heat, k: 0 } })).toBeNull();
		expect(validateCaeModel({ ...m, heat: { ...m.heat, bcs: [{ target: { kind: 'vertex', i: 0 }, kind: 'flux', q: 10 }] } })).toBeNull();
		const many = Array.from({ length: CAE_LIMITS.heatBcs + 1 }, () => ({ target: { kind: 'edge', i: 0 }, kind: 'temp', T: 20 }));
		expect(validateCaeModel({ ...m, heat: { ...m.heat, bcs: many } })).toBeNull();
	});

	test('編集: 頂点には温度だけ、頂点を足すと辺の条件の番号が付け替わる', () => {
		let m = bar(steady([]));
		m = setHeatBc(m, { kind: 'edge', i: 1 }, { kind: 'conv', h: 10, Tinf: 20 });
		expect(heatBcOf(m, { kind: 'edge', i: 1 })?.kind).toBe('conv');
		const v = setHeatBc(m, { kind: 'vertex', i: 0 }, { kind: 'flux', q: 5 });
		expect(heatBcOf(v, { kind: 'vertex', i: 0 })).toBeNull();
		// 辺 0 の途中に頂点を足すと、右の辺は 2 番になる
		const ins = insertVertex(m, 0);
		expect(heatBcOf(ins, { kind: 'edge', i: 2 })?.kind).toBe('conv');
	});
});

describe('編集ページのひな形の寸法', () => {
	test('既定の寸法で作った文は、ひな形の名前だけの $[cae] と同じ形になる', () => {
		for (const p of CAE_PRESETS) {
			const d = presetDefaults(p);
			for (const heat of [false, true]) {
				const src = presetSource(p, d.dims, d.load, heat)!;
				const a = parseCaeMfm(src);
				const b = parseCaeMfm(heat ? `${p} mode=heat` : p);
				expect(a).not.toBeNull();
				expect(a!.model).toEqual(b!.model);
			}
		}
	});

	test('書いた寸法と荷重で形を作り、成り立たない寸法と数でない値ははねる', () => {
		const ok = parseCaeMfm(presetSource('plate-hole', { w: 300, h: 80, r: 20 }, 5000, false)!)!;
		expect(ok.model.outline).toEqual([[0, 0], [300, 0], [300, 80], [0, 80]]);
		expect(ok.model.holes).toEqual([{ x: 150, y: 40, r: 20 }]);
		expect(ok.model.loads[0]).toMatchObject({ fx: 5000 });
		// 穴が板からはみ出す・負・0・10 m より大きい
		expect(parseCaeMfm(presetSource('plate-hole', { w: 300, h: 80, r: 40 }, 5000, false)!)).toBeNull();
		expect(parseCaeMfm(presetSource('cantilever', { l: -100, h: 10 }, 100, false)!)).toBeNull();
		expect(parseCaeMfm(presetSource('cantilever', { l: 0, h: 10 }, 100, false)!)).toBeNull();
		expect(parseCaeMfm(presetSource('cantilever', { l: 20000, h: 10 }, 100, false)!)).toBeNull();
		expect(presetSource('cantilever', { l: Number.NaN, h: 10 }, 100, false)).toBeNull();
		expect(presetSource('cantilever', { l: 100, h: 10 }, Number.POSITIVE_INFINITY, false)).toBeNull();
		// 入力が空（MkInput が空文字を返す）も数でないとして扱う
		expect(presetSource('cantilever', { l: '' as unknown as number, h: 10 }, 100, false)).toBeNull();
	});
});
