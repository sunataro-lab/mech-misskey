/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した 2 次元の熱伝導（mech.6）の試験。1 次元の手計算と比べる

import { describe, expect, test } from 'vitest';
import { CAE_LIMITS, CAE_MATERIALS, draftToMaterial, heatDefaults, markMaterialEdited, materialProblem, materialToDraft, validateCaeModel } from '@/utility/cae-model.js';
import type { CaeHeat, CaeModel } from '@/utility/cae-model.js';
import { buildMesh } from '@/utility/cae-mesh.js';
import { CaeSolveError, optimizeTopology, solveStatic } from '@/utility/cae-fem.js';
import { HEAT_FRAMES, solveHeat } from '@/utility/cae-heat.js';
import { runCae } from '@/utility/cae-run.js';
import { CAE_PRESETS, PRESET_ANALYSES, parseCaeMfm, presetDefaults, presetSource } from '@/utility/cae-presets.js';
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

	test('断熱の棒に 1 か所だけ温度を決めると、全体がその温度で熱流束は 0（丸めの誤差を熱流束にしない。2026-12-15）', () => {
		const m = bar(steady([{ target: { kind: 'edge', i: 3 }, kind: 'temp', T: 100 }]));
		const r = solveHeat(m, buildMesh(m));
		for (const t of r.T) expect(t).toBeCloseTo(100, 9);
		expect(r.maxFlux).toBe(0);
		for (const q of r.qmag) expect(q).toBe(0);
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
		// 0 s の絵は初めの状態: 温度を決めた辺も T0 で、熱流束は 0（2026-12-15。前は縁の 1 層に段差の熱流束が出た）
		expect(r.frames![0].t).toBe(0);
		for (const t of r.frames![0].T) expect(t).toBe(20);
		for (const q of r.frames![0].q) expect(q).toBe(0);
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
				if (heat && !PRESET_ANALYSES[p].includes('heat')) continue;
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

describe('材料の定数を自分で入れる（mech.6）', () => {
	test('mat= で選んだ材料に E= nu= などを重ねる（書く順によらない）', () => {
		for (const src of ['plate-hole mat=al E=70000 nu=0.33', 'plate-hole E=70000 nu=0.33 mat=al']) {
			const m = parseCaeMfm(src)!.model.material;
			expect(m.E).toBe(70000);
			expect(m.nu).toBe(0.33);
			// 書かなかった定数は選んだ材料のまま
			expect(m.rho).toBe(CAE_MATERIALS.al.rho);
			expect(m.sy).toBe(CAE_MATERIALS.al.sy);
			expect(m.name).toBe('A6061-T6*');
		}
		// mat= が無ければ鋼に重ねる。α は 1/K で書く
		const s = parseCaeMfm('cantilever alpha=12e-6 rho=7800 sy=355')!.model.material;
		expect(s.alpha).toBeCloseTo(12e-6, 15);
		expect(s.name).toBe('SS400*');
		// 書かなければ、今までどおり名前に印は付かない
		expect(parseCaeMfm('plate-hole mat=al')!.model.material.name).toBe('A6061-T6');
	});

	test('値を変えた材料の熱の性質は、もとの材料の値', () => {
		const p = parseCaeMfm('plate-hole mat=al E=70000 mode=heat')!;
		expect(p.model.heat!.k).toBe(heatDefaults(CAE_MATERIALS.al).k);
		expect(heatDefaults({ ...CAE_MATERIALS.ti, name: 'Ti-6Al-4V*' })).toEqual(heatDefaults(CAE_MATERIALS.ti));
	});

	test('範囲の外・ありえない組み合わせ・数でない値・同じ定数の 2 度書きは読めない', () => {
		for (const bad of [
			'plate-hole nu=0.5', 'plate-hole nu=-0.1', 'plate-hole E=0', 'plate-hole E=-1', 'plate-hole E=1e8', 'plate-hole E=abc',
			'plate-hole rho=0', 'plate-hole alpha=0.1', 'plate-hole sy=206000', 'plate-hole mat=abs sy=3000',
			'plate-hole E=1 e=2', 'plate-hole E=70000 E=80000', 'plate-hole nu=0.3 mat=al nu=0.3', 'plate-hole E=Infinity', 'plate-hole constructor=1', 'plate-hole __proto__=1',
		]) expect(parseCaeMfm(bad), bad).toBeNull();
		expect(parseCaeMfm('plate-hole nu=0.49 E=1e7 sy=1e5')).not.toBeNull();
	});

	test('ファイルを読むときも同じ範囲で確かめる', () => {
		const p = parseCaeMfm('plate-hole mat=al E=70000')!;
		const ok = JSON.parse(JSON.stringify(p.model));
		expect(validateCaeModel(ok)!.material).toEqual(p.model.material);
		expect(validateCaeModel({ ...ok, material: { ...ok.material, sy: 70000 } })).toBeNull();
		expect(validateCaeModel({ ...ok, material: { ...ok.material, nu: 0.5 } })).toBeNull();
		expect(materialProblem({ ...CAE_MATERIALS.steel, nu: Number.NaN })).toBe('nu');
		expect(materialProblem({ ...CAE_MATERIALS.steel, sy: 3e5 })).toBe('sy');
		expect(materialProblem({ ...CAE_MATERIALS.steel, E: 200, sy: 245 })).toBe('syE');
		for (const m of Object.values(CAE_MATERIALS)) expect(materialProblem(m)).toBeNull();
	});
});

describe('材料を変えたときの解析', () => {
	test('静解析の変位はヤング率に反比例し、応力は変わらない', () => {
		const a = parseCaeMfm('cantilever')!.model;
		const b = parseCaeMfm('cantilever E=103000')!.model;
		const mesh = buildMesh(a);
		const fa = solveStatic(a, mesh);
		const fb = solveStatic(b, mesh);
		expect(fb.maxDisp / fa.maxDisp).toBeCloseTo(a.material.E / b.material.E, 6);
		expect(fb.maxMises).toBeCloseTo(fa.maxMises, 6);
	});

	test('トポロジー最適化は、ヤング率や荷重の大きさによらず体積を目標に合わせる', () => {
		for (const src of ['cantilever E=0.01 sy=0.001 load=1MN', 'cantilever E=1 sy=0.5 load=10kN', 'cantilever E=1e7 sy=1e5 load=1N', 'cantilever mat=abs load=1MN']) {
			const m = parseCaeMfm(src)!.model;
			const s = optimizeTopology(m, buildMesh(m), { iterations: 8, volFrac: 0.4 });
			expect(s.volume, src).toBeCloseTo(0.4, 2);
		}
	});
});

describe('編集ページの材料の欄', () => {
	test('欄の全部から材料を作る。はねた欄が残る間は成り立たない', () => {
		const steel = CAE_MATERIALS.steel;
		let draft = { ...materialToDraft(steel), nu: 0.6 };
		expect(materialProblem(draftToMaterial(steel, draft))).toBe('nu');
		// ほかの欄を変えても、ν の欄が残っていれば通らない
		draft = { ...draft, E: 150000 };
		expect(materialProblem(draftToMaterial(steel, draft))).toBe('nu');
		// ν を戻すと、両方が入る
		draft = { ...draft, nu: 0.3 };
		const m = draftToMaterial(steel, draft);
		expect(materialProblem(m)).toBeNull();
		expect(m.E).toBe(150000);
		expect(m.nu).toBe(0.3);
		expect(m.name).toBe('SS400*');
		// 降伏応力がヤング率以上ではねたあと、ヤング率を上げると通る
		const al = CAE_MATERIALS.al;
		const d2 = { ...materialToDraft(al), sy: al.E + 1000 };
		expect(materialProblem(draftToMaterial(al, d2))).toBe('syE');
		const m2 = draftToMaterial(al, { ...d2, E: al.E + 2000 });
		expect(materialProblem(m2)).toBeNull();
		expect(m2.sy).toBe(al.E + 1000);
	});

	test('触っていない欄（丸めて見せた α を含む）は材料の値のまま。何も変えなければ印を付けない', () => {
		const al = CAE_MATERIALS.al;
		const m = draftToMaterial(al, { ...materialToDraft(al), E: 70000 });
		expect(m.alpha).toBe(al.alpha);
		expect(m.E).toBe(70000);
		expect(draftToMaterial(al, materialToDraft(al))).toBe(al);
		// α は 10⁻⁶/K で入れる
		expect(draftToMaterial(al, { ...materialToDraft(al), alpha: 12 }).alpha).toBeCloseTo(12e-6, 15);
	});

	test('名前は 40 字に収めて印を付け、絵文字を割らない', () => {
		const long = '🔩'.repeat(45);
		const name = markMaterialEdited(long);
		expect(Array.from(name).length).toBe(40);
		expect(name.endsWith('*')).toBe(true);
		expect(name.includes('\uFFFD')).toBe(false);
		expect(Array.from(name).slice(0, 39).every(c => c === '🔩')).toBe(true);
		expect(markMaterialEdited('SS400*')).toBe('SS400*');
	});
});

describe('トポロジー最適化の荷重の大きさ', () => {
	test('荷重がとても小さくても、体積は目標に合う', () => {
		for (const src of ['cantilever load=1e-200', 'cantilever load=1e-160']) {
			const m = parseCaeMfm(src)!.model;
			const s = optimizeTopology(m, buildMesh(m), { iterations: 8, volFrac: 0.4 });
			expect(s.volume, src).toBeCloseTo(0.4, 2);
			let lo = 1;
			let hi = 0;
			for (const d of s.density) { lo = Math.min(lo, d); hi = Math.max(hi, d); }
			// 一様のままではない（最適化が進んでいる）
			expect(hi - lo, src).toBeGreaterThan(0.3);
		}
	});
});
