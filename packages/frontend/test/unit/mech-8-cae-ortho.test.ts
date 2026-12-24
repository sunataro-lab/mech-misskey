/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した CAE の直交異方性の材料（mech.8）の試験。等方の結果が変わらないこと（回帰）と、
// 等方と同じ定数の直交異方性・90° 回した材料・自由な熱膨張・一様な引張りの Tsai-Wu の強度比を、手で求めた値と比べる

import { describe, expect, test } from 'vitest';
import { CAE_MATERIALS, orthoLamina, orthoLaminate, orthoPreset, validateCaeModel, withOrtho } from '@/utility/cae-model.js';
import type { CaeModel, CaeOrtho } from '@/utility/cae-model.js';
import { buildMesh } from '@/utility/cae-mesh.js';
import { CAE_PRESETS, presetDefaults, presetModel } from '@/utility/cae-presets.js';
import { optimizeTopology, solveModes, solveStatic } from '@/utility/cae-fem.js';
import { solveHeat } from '@/utility/cae-heat.js';
import { LAMINA_PRESETS, loadFactor, respond } from '@/utility/composite.js';

function base(extra: Partial<CaeModel>): CaeModel {
	return {
		type: 'mech-cae',
		version: 1,
		outline: [[0, 0], [100, 0], [100, 20], [0, 20]],
		holes: [],
		supports: [],
		loads: [],
		material: CAE_MATERIALS.steel,
		thickness: 1,
		plane: 'stress',
		dT: 0,
		meshSize: 5,
		...extra,
	};
}

function nodeAt(xy: Float64Array, x: number, y: number): number {
	let best = 0;
	let bd = Infinity;
	for (let n = 0; n < xy.length / 2; n++) {
		const d = Math.hypot(xy[n * 2] - x, xy[n * 2 + 1] - y);
		if (d < bd) { bd = d; best = n; }
	}
	return best;
}

function rel(a: number, b: number): number {
	return Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);
}

describe('等方の結果は変わらない（直交異方性を足す前の値）', () => {
	// 直交異方性を足す前のコードで、ひな形の既定の寸法で求めた値。[節点の数, 最大の変位 mm, 最大のミーゼス MPa, Rx N, Ry N]
	const before: Record<string, [number, number, number, number, number]> = {
		'plate-hole/steel': [1236, 0.10249209962056789, 312.2430479583664, -9999.99999999945, 0],
		'plate-hole/alT': [1236, 0.5444675368044877, 312.41415763586724, -10000.000000000759, 0],
		'plate-hole/tiStrainT': [1236, 0.11876396696717864, 269.187153810932, -9999.999999999885, 0],
		'cantilever/steel': [711, 1.9583009731394099, 600.7891822633889, 0, 99.99999998749362],
		'cantilever/alT': [711, 5.85764911196568, 631.0916935196965, 0, 100.0000000038024],
		'cantilever/tiStrainT': [711, 3.1238532399488097, 519.6553405828842, 0, 99.99999999269608],
		'l-bracket/steel': [829, 1.9400203111580696, 1487.7241621827716, 0, 1000.0000000015752],
		'l-bracket/alT': [829, 5.850751100494463, 1485.2288304113342, 0, 999.9999999987251],
		'l-bracket/tiStrainT': [829, 3.075406771441037, 1152.8497742372663, 0, 999.9999999934871],
		'notch/steel': [987, 0.08706979717577629, 351.2847342244819, -5000.0000000004065, 0],
		'notch/alT': [987, 0.4976254459665138, 351.63973967984765, -5000.0000000001155, 0],
		'notch/tiStrainT': [987, 0.08060132326392482, 300.1637761586733, -5000.000000000024, 0],
	};
	const modalBefore: Record<string, [number, number]> = {
		'plate-hole': [1576.549832818826, 4219.63587717772],
		'cantilever': [822.1718136833636, 4932.503492618886],
		'l-bracket': [1111.7807952054904, 3079.6290038427446],
		'notch': [1089.7301093625294, 4045.851103776538],
	};
	// 値は鋼の既定のヤング率が 206 GPa だったころに求めたので、鋼はその値で比べる（既定は 200 GPa に変えた）
	const steel206 = { ...CAE_MATERIALS.steel, E: 206000 };
	const cases = [['steel', steel206, 0, 'stress'], ['alT', CAE_MATERIALS.al, 50, 'stress'], ['tiStrainT', CAE_MATERIALS.ti, -30, 'strain']] as const;
	// あとの版で足したひな形は、前の値が無いので比べない
	for (const p of CAE_PRESETS.filter(k => `${k}/steel` in before)) {
		test(`静解析 ${p}`, () => {
			const d = presetDefaults(p);
			for (const [name, mat, dT, plane] of cases) {
				const m = { ...presetModel(p, d.dims, d.load)!, material: mat, dT, plane };
				const mesh = buildMesh(m, { maxNodes: 6000 });
				const f = solveStatic(m, mesh);
				const [nodes, disp, mises, rx, ry] = before[`${p}/${name}`];
				expect(mesh.xy.length / 2).toBe(nodes);
				expect(rel(f.maxDisp, disp)).toBeLessThan(1e-9);
				expect(rel(f.maxMises, mises)).toBeLessThan(1e-9);
				expect(Math.abs(f.reaction[0] - rx)).toBeLessThan(1e-5);
				expect(Math.abs(f.reaction[1] - ry)).toBeLessThan(1e-5);
				expect(f.strength).toBeUndefined();
			}
		});
		test(`固有振動 ${p}`, () => {
			const d = presetDefaults(p);
			const m = { ...presetModel(p, d.dims, d.load)!, material: steel206 };
			const modes = solveModes(m, buildMesh(m, { maxNodes: 4000 }), 2);
			expect(rel(modes[0].freq, modalBefore[p][0])).toBeLessThan(1e-7);
			expect(rel(modes[1].freq, modalBefore[p][1])).toBeLessThan(1e-7);
		});
	}
});

/** 等方の材料と同じ定数の直交異方性の材料 */
function isoAsOrtho(E: number, nu: number, alpha: number, angle: number, rho = 7850): CaeOrtho {
	return { name: 'iso', rho, E1: E, E2: E, G12: E / (2 * (1 + nu)), nu12: nu, a1: alpha, a2: alpha, Xt: 500, Xc: 500, Yt: 500, Yc: 500, S: 300, angle };
}

describe('直交異方性の剛性と熱膨張', () => {
	const cantilever = base({
		supports: [{ target: { kind: 'edge', i: 3 }, fix: 'xy' }],
		loads: [{ target: { kind: 'edge', i: 1 }, fx: 300, fy: -100 }],
		dT: 40,
	});

	test('E1 = E2・G12 = E/2(1+ν)・α1 = α2 なら、向きによらず等方と同じ', () => {
		const { E, nu, alpha } = CAE_MATERIALS.al;
		const mIso = { ...cantilever, material: CAE_MATERIALS.al };
		const mesh = buildMesh(mIso);
		const fIso = solveStatic(mIso, mesh);
		for (const angle of [0, 30, -75]) {
			const mO = withOrtho(mIso, isoAsOrtho(E, nu, alpha, angle));
			const fO = solveStatic(mO, mesh);
			expect(rel(fO.maxDisp, fIso.maxDisp)).toBeLessThan(1e-9);
			expect(rel(fO.maxMises, fIso.maxMises)).toBeLessThan(1e-9);
			for (let i = 0; i < fIso.u.length; i++) expect(Math.abs(fO.u[i] - fIso.u[i])).toBeLessThan(1e-9 * fIso.maxDisp);
		}
	});

	test('90° の材料は、1 と 2 を入れ替えた 0° の材料と同じ', () => {
		const c = orthoPreset('cfrp', 90);
		const swapped: CaeOrtho = { ...c, angle: 0, E1: c.E2, E2: c.E1, nu12: c.nu12 * c.E2 / c.E1, a1: c.a2, a2: c.a1, Xt: c.Yt, Xc: c.Yc, Yt: c.Xt, Yc: c.Xc };
		const m90 = withOrtho(cantilever, c);
		const mesh = buildMesh(m90);
		const f90 = solveStatic(m90, mesh);
		const fSw = solveStatic(withOrtho(cantilever, swapped), mesh);
		for (let i = 0; i < f90.u.length; i++) expect(Math.abs(f90.u[i] - fSw.u[i])).toBeLessThan(1e-9 * f90.maxDisp);
		expect(rel(f90.maxStrength!, fSw.maxStrength!)).toBeLessThan(1e-7);
	});

	test('繊維の向きで剛性が変わる（0° は 90° より曲げのたわみが小さい）', () => {
		const m = { ...cantilever, dT: 0 };
		const mesh = buildMesh(m);
		const d0 = solveStatic(withOrtho(m, orthoPreset('cfrp', 0)), mesh).maxDisp;
		const d90 = solveStatic(withOrtho(m, orthoPreset('cfrp', 90)), mesh).maxDisp;
		expect(d0).toBeLessThan(d90 / 5);
	});

	test('質量は直交異方性の材料の密度を使う（密度を 4 倍にすると振動数は半分）', () => {
		const m = withOrtho(cantilever, orthoPreset('gfrp', 0));
		const mesh = buildMesh(m);
		const a = solveModes(m, mesh, 1)[0].freq;
		const b = solveModes(withOrtho(m, { ...m.ortho!, rho: m.ortho!.rho * 4 }), mesh, 1)[0].freq;
		expect(rel(b, a / 2)).toBeLessThan(1e-6);
	});

	test('静定に支えた板の自由な熱膨張: 応力が出ず、伸びは α1·ΔT·L と α2·ΔT·H', () => {
		const o = orthoPreset('afrp', 0);
		// 頂点 0 を xy、頂点 1 を y で支える（静定）
		const m = withOrtho(base({
			supports: [{ target: { kind: 'vertex', i: 0 }, fix: 'xy' }, { target: { kind: 'vertex', i: 1 }, fix: 'y' }],
			dT: 100,
		}), o);
		const mesh = buildMesh(m);
		const f = solveStatic(m, mesh);
		const n1 = nodeAt(mesh.xy, 100, 0);
		const n3 = nodeAt(mesh.xy, 0, 20);
		expect(rel(f.u[n1 * 2], o.a1 * 100 * 100)).toBeLessThan(1e-8);
		expect(rel(f.u[n3 * 2 + 1], o.a2 * 100 * 20)).toBeLessThan(1e-8);
		// 熱の応力のめやす E2·α2·ΔT（約 33 MPa）と比べて十分小さい
		let maxS = 0;
		for (let n = 0; n < f.sx.length; n++) maxS = Math.max(maxS, Math.abs(f.sx[n]), Math.abs(f.sy[n]), Math.abs(f.txy[n]));
		expect(maxS).toBeLessThan(1e-6);
	});

	test('45° の材料の自由な熱膨張は、せん断ひずみ (α1 − α2)·ΔT を出す', () => {
		const o = orthoPreset('afrp', 45);
		const m = withOrtho(base({
			outline: [[0, 0], [20, 0], [20, 20], [0, 20]],
			supports: [{ target: { kind: 'vertex', i: 0 }, fix: 'xy' }, { target: { kind: 'vertex', i: 1 }, fix: 'y' }],
			dT: 50,
			meshSize: 4,
		}), o);
		const mesh = buildMesh(m);
		const f = solveStatic(m, mesh);
		// 頂点 1 の y を 0 にとめたので、γxy は上の辺の x の動き / 高さ
		const n3 = nodeAt(mesh.xy, 0, 20);
		const gamma = f.u[n3 * 2] / 20;
		expect(rel(gamma, (o.a1 - o.a2) * 50)).toBeLessThan(1e-8);
	});
});

describe('Tsai-Wu の強度比', () => {
	// 一様な引張り σ = 100 MPa（幅 20 mm、厚さ 1 mm で 2000 N）
	const tension = (angle: number, key: 'cfrp' | 'gfrp' = 'gfrp') => withOrtho(base({
		supports: [{ target: { kind: 'edge', i: 3 }, fix: 'x' }, { target: { kind: 'vertex', i: 0 }, fix: 'y' }],
		loads: [{ target: { kind: 'edge', i: 1 }, fx: 2000, fy: 0 }],
	}), orthoPreset(key, angle));

	test('0° は σ1 = σ、90° は σ2 = σ の強度比（composite.ts の loadFactor と同じ）', () => {
		const l = { ...LAMINA_PRESETS.gfrp };
		for (const [angle, sig] of [[0, [100, 0, 0]], [90, [0, 100, 0]]] as const) {
			const m = tension(angle);
			const f = solveStatic(m, buildMesh(m));
			const want = 1 / loadFactor([0, 0, 0], [...sig], l, 'tsaiwu');
			expect(rel(f.maxStrength!, want)).toBeLessThan(1e-6);
			// どこも同じ応力なので、最小もほぼ同じ
			let minS = Infinity;
			for (const v of f.strength!) minS = Math.min(minS, v);
			expect(rel(minS, want)).toBeLessThan(1e-6);
		}
	});

	test('30° の引張りは、層の向きに回した応力 [σc², σs², −σcs] で比べる', () => {
		const l = { ...LAMINA_PRESETS.cfrp };
		const m = tension(30, 'cfrp');
		const f = solveStatic(m, buildMesh(m));
		const c = Math.cos(Math.PI / 6);
		const s = Math.sin(Math.PI / 6);
		const want = 1 / loadFactor([0, 0, 0], [100 * c * c, 100 * s * s, -100 * c * s], l, 'tsaiwu');
		// 剛性の向きと荷重の向きがずれると、支えの近くで応力がそろわないので、板の真ん中で比べる
		const n = nodeAt(buildMesh(m).xy, 50, 10);
		expect(rel(f.strength![n], want)).toBeLessThan(0.05);
	});
});

describe('ファイル（version 2）', () => {
	const m = base({ supports: [{ target: { kind: 'edge', i: 3 }, fix: 'xy' }], loads: [{ target: { kind: 'edge', i: 1 }, fx: 0, fy: -10 }] });

	test('等方のモデルは version 1 のまま、直交異方性を付けると version 2', () => {
		const o = withOrtho(m, orthoPreset('cfrp', 15));
		expect(o.version).toBe(2);
		expect(validateCaeModel(JSON.parse(JSON.stringify(o)))).toEqual(o);
		const back = withOrtho(o, null);
		expect(back.version).toBe(1);
		expect('ortho' in back).toBe(false);
		expect(validateCaeModel(JSON.parse(JSON.stringify(m)))?.version).toBe(1);
	});

	test('付けると平面応力になる', () => {
		expect(withOrtho({ ...m, plane: 'strain' }, orthoPreset('gfrp')).plane).toBe('stress');
	});

	test('読めないもの', () => {
		const o = withOrtho(m, orthoPreset('cfrp', 15));
		const j = JSON.parse(JSON.stringify(o));
		expect(validateCaeModel({ ...j, ortho: undefined })).toBeNull();
		expect(validateCaeModel({ ...j, version: 1 })).toBeNull();
		expect(validateCaeModel({ ...j, plane: 'strain' })).toBeNull();
		// version 3（2026.12.0-mech.8）は、体積力か圧力のどちらかを使うときだけ
		expect(validateCaeModel({ ...j, version: 3 })).toBeNull();
		expect(validateCaeModel({ ...j, version: 4 })).toBeNull();
		expect(validateCaeModel({ ...j, version: 3, pressures: [{ target: { kind: 'edge', i: 0 }, p: 1 }] })?.version).toBe(3);
		// 剛性が正定値でない（ν12² ≥ E1/E2）
		expect(validateCaeModel({ ...j, ortho: { ...j.ortho, E1: 1000, E2: 10000, nu12: 0.4 } })).toBeNull();
		expect(validateCaeModel({ ...j, ortho: { ...j.ortho, G12: 0 } })).toBeNull();
		expect(validateCaeModel({ ...j, ortho: { ...j.ortho, Xt: -1 } })).toBeNull();
		expect(validateCaeModel({ ...j, ortho: { ...j.ortho, angle: 120 } })).toBeNull();
		expect(validateCaeModel({ ...j, ortho: { ...j.ortho, rho: 0 } })).toBeNull();
		expect(validateCaeModel({ ...j, ortho: { ...j.ortho, E2: '6600' } })).toBeNull();
	});

	test('直交異方性でも固有振動が解ける（等方と同じ定数なら同じ振動数）', () => {
		const { E, nu, alpha, rho } = CAE_MATERIALS.steel;
		const mesh = buildMesh(m);
		const a = solveModes(m, mesh, 2);
		const b = solveModes(withOrtho(m, isoAsOrtho(E, nu, alpha, 20, rho)), mesh, 2);
		expect(rel(b[0].freq, a[0].freq)).toBeLessThan(1e-7);
		expect(rel(b[1].freq, a[1].freq)).toBeLessThan(1e-7);
	});
});

// 2026.12.0-mech.2 の全体の審査で足した。直交異方性の材料のまま、熱伝導（熱容量に直交異方性の密度を使う）と
// トポロジー最適化を流す
describe('直交異方性と熱伝導・トポロジー最適化', () => {
	// 左の辺を 100 °C にし、ほかは断熱の棒（長さ 100 mm）。30 s だけ温める
	function heated(ortho: CaeOrtho | null): CaeModel {
		const m = base({
			outline: [[0, 0], [100, 0], [100, 10], [0, 10]],
			meshSize: 2.5,
			heat: { k: 5, c: 1000, T0: 20, time: 30, bcs: [{ target: { kind: 'edge', i: 3 }, kind: 'temp', T: 100 }] },
		});
		return withOrtho(m, ortho);
	}

	const meanT = (m: CaeModel): number => {
		const r = solveHeat(m, buildMesh(m));
		return r.T.reduce((a, b) => a + b, 0) / r.T.length;
	};

	test('熱容量は直交異方性の密度を使う: 密度を 4 倍にすると温まり方が遅くなる', () => {
		const cf = orthoPreset('cfrp', 0);
		const light = meanT(heated(cf));
		const heavy = meanT(heated({ ...cf, rho: cf.rho * 4 }));
		expect(light).toBeGreaterThan(20);
		expect(light).toBeLessThan(100);
		expect(heavy).toBeLessThan(light - 1);
		// 等方の材料（鋼、密度 7850）の値は使わない: CFRP（密度 約 1600）の棒は鋼の棒より早く温まる
		expect(meanT(heated(null))).toBeLessThan(light - 1);
	});

	test('トポロジー最適化は直交異方性の材料でも体積を目標に合わせ、コンプライアンスが下がる', () => {
		const m = withOrtho(base({
			outline: [[0, 0], [60, 0], [60, 20], [0, 20]],
			supports: [{ target: { kind: 'edge', i: 3 }, fix: 'xy' }],
			loads: [{ target: { kind: 'vertex', i: 1 }, fx: 0, fy: -100 }],
			meshSize: 2.5,
		}), orthoPreset('cfrp', 30));
		const steps: number[] = [];
		const last = optimizeTopology(m, buildMesh(m), { volFrac: 0.4, iterations: 12, onStep: s => steps.push(s.compliance) });
		expect(last.volume).toBeGreaterThan(0.38);
		expect(last.volume).toBeLessThan(0.42);
		expect(Number.isFinite(steps[steps.length - 1])).toBe(true);
		expect(steps[steps.length - 1]).toBeLessThan(steps[0]);
	});
});

describe('mech.2: 積層', () => {
	const tension = (o: CaeOrtho) => withOrtho(base({
		supports: [{ target: { kind: 'edge', i: 3 }, fix: 'x' }, { target: { kind: 'vertex', i: 0 }, fix: 'y' }],
		loads: [{ target: { kind: 'edge', i: 1 }, fx: 2000, fy: 0 }],
		dT: 0,
	}), o);

	test('積層 "0" は一方向材と同じ', () => {
		const m1 = tension(orthoPreset('cfrp', 20));
		const m2 = tension({ ...orthoPreset('cfrp', 20), layup: '0' });
		const mesh = buildMesh(m1);
		const f1 = solveStatic(m1, mesh);
		const f2 = solveStatic(m2, mesh);
		for (let i = 0; i < f1.u.length; i++) expect(Math.abs(f1.u[i] - f2.u[i])).toBeLessThan(1e-9 * f1.maxDisp);
		expect(rel(f1.maxStrength!, f2.maxStrength!)).toBeLessThan(1e-9);
	});

	test('(0/90)s の一様な引張りは、composite.ts の層ごとの応力の一番弱い層の強度比と同じ', () => {
		const o: CaeOrtho = { ...orthoPreset('gfrp', 0), layup: '(0/90)s' };
		const m = tension(o);
		const f = solveStatic(m, buildMesh(m));
		const L = orthoLaminate(o)!;
		const res = respond({ angles: L.plies, lamina: orthoLamina(o) }, L.r, { N: [100 * L.r.h, 0, 0], M: [0, 0, 0], dT: 0 });
		let want = 0;
		for (const face of res.faces) want = Math.max(want, 1 / loadFactor([0, 0, 0], face.sig12, LAMINA_PRESETS.gfrp, 'tsaiwu'));
		expect(rel(f.maxStrength!, want)).toBeLessThan(1e-6);
		// 90° の層が先に効く（0° の層だけなら強度比はずっと大きい）
		expect(f.maxStrength!).toBeGreaterThan(1 / loadFactor([0, 0, 0], [100, 0, 0], LAMINA_PRESETS.gfrp, 'tsaiwu'));
	});

	test('準等方 (0/±45/90)s は、向きを回しても剛性がほぼ同じ', () => {
		const m = { ...tension({ ...orthoPreset('cfrp', 0), layup: '(0/±45/90)s' }) };
		const mesh = buildMesh(m);
		const d0 = solveStatic(m, mesh).maxDisp;
		const d30 = solveStatic(withOrtho(m, { ...m.ortho!, angle: 30 }), mesh).maxDisp;
		expect(rel(d0, d30)).toBeLessThan(0.02);
	});

	test('ファイル: 積層は読み戻せ、読めない並びは開かない', () => {
		const m = tension({ ...orthoPreset('cfrp', 0), layup: '(0/±45/90)s' });
		const back = validateCaeModel(JSON.parse(JSON.stringify(m)));
		expect(back?.ortho?.layup).toBe('(0/±45/90)s');
		expect(validateCaeModel(JSON.parse(JSON.stringify({ ...m, ortho: { ...m.ortho, layup: '(0/45' } })))).toBeNull();
		expect(validateCaeModel(JSON.parse(JSON.stringify({ ...m, ortho: { ...m.ortho, layup: 5 } })))).toBeNull();
	});
});
