/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元 CAE の体積力・圧力と、添付の version 3（2026.12.0-mech.8）

import { describe, expect, test } from 'vitest';
import type { CaeModel } from '@/utility/cae-model.js';
import { bodyInSolverUnits, checkGeometry, finalizeModel, isAxisSymmetricOrtho, isNewerCaeModel, modelVersion, normalizeOrientation, orthoPreset, validateCaeModel, withOrtho } from '@/utility/cae-model.js';
import { insertVertex, pressureOf, removeHole, removeVertex, setBody, setLoad, setPressure } from '@/utility/cae-edit.js';
import { applyBoundary, solveStatic } from '@/utility/cae-fem.js';
import { buildMesh } from '@/utility/cae-mesh.js';
import { CAE_PRESETS, PRESET_ANALYSES, analysisProblem, parseCaeMfm, presetDefaults, presetModel, presetSource } from '@/utility/cae-presets.js';
import { runCae } from '@/utility/cae-run.js';

const G = 9.80665;

/** 幅 40 × 高さ 100 × 厚さ 5 mm の柱。下の辺を固定 */
function column(extra: Partial<CaeModel> = {}): CaeModel {
	const m = presetModel('cantilever', { l: 40, h: 40 }, 1)!;
	return finalizeModel({
		...m,
		outline: [[0, 0], [40, 0], [40, 100], [0, 100]],
		supports: [{ target: { kind: 'edge', i: 0 }, fix: 'xy' }],
		loads: [],
		thickness: 5,
		...extra,
	});
}

function sum(force: Float64Array): [number, number] {
	let x = 0; let y = 0;
	for (let i = 0; i < force.length; i += 2) { x += force[i]; y += force[i + 1]; }
	return [x, y];
}

describe('体積力', () => {
	test('自重の合計は ρgV、支えの反力と釣り合う', () => {
		const m = column({ body: { ax: 0, ay: -G, omega: 0, cx: 0, cy: 0 } });
		const mesh = buildMesh(m, { maxNodes: 4000 });
		// 7850 kg/m³ × 40 × 100 × 5 mm³ = 0.157 kg
		const w = 7850 * 40e-3 * 100e-3 * 5e-3 * G;
		const [fx, fy] = sum(applyBoundary(m, mesh).force);
		expect(fx).toBeCloseTo(0, 9);
		expect(fy).toBeCloseTo(-w, 9);
		const f = solveStatic(m, mesh);
		expect(f.reaction[1]).toBeCloseTo(w, 6);
		expect(f.reaction[0]).toBeCloseTo(0, 6);
	});

	test('自重でつり下げた板の応力は、下からの重さ ρgy（上の辺を y で止める）', () => {
		// ν = 0 なら、上の辺を平らに保っても横に縮まないので、理論の応力がそのまま解になる
		const base = column();
		const m = column({ material: { ...base.material, nu: 0 }, body: { ax: 0, ay: -G, omega: 0, cx: 0, cy: 0 }, supports: [{ target: { kind: 'edge', i: 2 }, fix: 'y' }, { target: { kind: 'vertex', i: 3 }, fix: 'x' }] });
		const mesh = buildMesh(m, { maxNodes: 4000 });
		const f = solveStatic(m, mesh);
		// 線形に変わる応力は 2 次の要素で正確に出る（最大 7.7e-3 MPa）。y は下の端からの高さ [mm]
		const rho = 7850e-12;
		for (let n = 0; n < mesh.xy.length / 2; n++) {
			const y = mesh.xy[n * 2 + 1];
			expect(Math.abs(f.sy[n] - rho * G * 1000 * y)).toBeLessThan(1e-9);
			expect(Math.abs(f.sx[n])).toBeLessThan(1e-9);
		}
	});

	test('回転円板（中実）の中心の応力は (3+ν)/8 ρω²R²', () => {
		const m = { ...presetModel('disk', { ro: 100, ri: 0 }, 1e4)!, meshSize: 6 };
		const mesh = buildMesh(m, { maxNodes: 6000 });
		const f = solveStatic(m, mesh);
		const c = 7850e-12 * (1e4 * 2 * Math.PI / 60) ** 2;
		const s0 = 3.3 / 8 * c * 100 ** 2;
		const n0 = mesh.vertexNodes[0];
		expect(Math.abs(f.sx[n0] / s0 - 1)).toBeLessThan(0.005);
		expect(Math.abs(f.sy[n0] / s0 - 1)).toBeLessThan(0.005);
	});

	test('回転円板（穴あき）の穴の縁の周方向の応力', () => {
		const p = parseCaeMfm('disk ro=100 ri=20 rpm=10000')!;
		expect(p.loadUnit).toBe('min⁻¹');
		const mesh = buildMesh(p.model, { maxNodes: 6000 });
		const f = solveStatic(p.model, mesh);
		const c = 7850e-12 * (1e4 * 2 * Math.PI / 60) ** 2;
		// σθ(ri) = ρω²/4·[(3+ν)Ro² + (1−ν)ri²]
		const st = c / 4 * (3.3 * 100 ** 2 + 0.7 * 20 ** 2);
		// 円弧の始まりが外、最後の点が (ri, 0)。そこでは σθ = σy
		const n = mesh.vertexNodes[mesh.vertexNodes.length - 1];
		expect(mesh.xy[n * 2]).toBeCloseTo(20, 9);
		expect(Math.abs(f.sy[n] / st - 1)).toBeLessThan(0.02);
	});

	test('遠心力は回転の中心をずらすと変わり、向きは逆回転でも同じ', () => {
		const at = (omega: number, cx: number) => {
			const m = column({ body: { ax: 0, ay: 0, omega, cx, cy: 50 } });
			return sum(applyBoundary(m, buildMesh(m, { maxNodes: 4000 })).force);
		};
		const mass = 7850e-12 * 40 * 100 * 5;
		// 合力 = m ω² (重心 − 中心)
		expect(at(100, 0)[0]).toBeCloseTo(mass * 1e4 * 20, 9);
		expect(at(-100, 0)[0]).toBeCloseTo(mass * 1e4 * 20, 9);
		expect(at(100, 20)[0]).toBeCloseTo(0, 9);
		expect(at(100, 0)[1]).toBeCloseTo(0, 9);
	});

	test('直交異方性の材料では、その密度を使う', () => {
		const m = withOrtho(column({ body: { ax: 0, ay: -G, omega: 0, cx: 0, cy: 0 } }), orthoPreset('cfrp'));
		expect(bodyInSolverUnits(m)!.rho).toBeCloseTo(orthoPreset('cfrp').rho * 1e-12, 20);
	});
});

describe('圧力', () => {
	test('穴の圧力は合力 0、辺の圧力は 面積 × 圧力 で内向き', () => {
		const m = column({ holes: [{ x: 20, y: 50, r: 8 }], pressures: [{ target: { kind: 'hole', i: 0 }, p: 10 }] });
		const mesh = buildMesh(m, { maxNodes: 4000 });
		const [hx, hy] = sum(applyBoundary(m, mesh).force);
		expect(hx).toBeCloseTo(0, 8);
		expect(hy).toBeCloseTo(0, 8);
		const e = column({ pressures: [{ target: { kind: 'edge', i: 1 }, p: 10 }] });
		// 右の辺（x = 40）を押すと、−x の向きに 10 MPa × 100 × 5 mm²
		const [ex, ey] = sum(applyBoundary(e, buildMesh(e, { maxNodes: 4000 })).force);
		expect(ex).toBeCloseTo(-5000, 8);
		expect(ey).toBeCloseTo(0, 8);
	});

	test('穴の縁の力は、穴を広げる向き', () => {
		const m = column({ holes: [{ x: 20, y: 50, r: 8 }], pressures: [{ target: { kind: 'hole', i: 0 }, p: 10 }] });
		const mesh = buildMesh(m, { maxNodes: 4000 });
		const { force } = applyBoundary(m, mesh);
		let out = 0;
		for (const n of mesh.holeNodes[0]) out += force[n * 2] * (mesh.xy[n * 2] - 20) + force[n * 2 + 1] * (mesh.xy[n * 2 + 1] - 50);
		// Σ F·r = p × 2πr t × r（円の上の中点を使うので、放物線の弧の分だけ小さくずれる）
		expect(out / (10 * 2 * Math.PI * 8 * 5 * 8)).toBeCloseTo(1, 3);
	});

	test('まわり全部に同じ圧力をかけると、どこでも σx = σy = −p', () => {
		const m = column({
			supports: [{ target: { kind: 'vertex', i: 0 }, fix: 'xy' }, { target: { kind: 'vertex', i: 1 }, fix: 'y' }],
			pressures: [0, 1, 2, 3].map(i => ({ target: { kind: 'edge' as const, i }, p: 7 })),
		});
		const mesh = buildMesh(m, { maxNodes: 4000 });
		const f = solveStatic(m, mesh);
		for (let n = 0; n < f.sx.length; n++) {
			expect(f.sx[n]).toBeCloseTo(-7, 6);
			expect(f.sy[n]).toBeCloseTo(-7, 6);
			expect(f.txy[n]).toBeCloseTo(0, 6);
		}
	});

	test('外形が時計回りのままでも、内側に押す', () => {
		const ccw = column({ pressures: [{ target: { kind: 'edge', i: 1 }, p: 10 }] });
		// 頂点 i → 3 − i、辺 1 → 辺 1（(40,100) → (40,0)）
		const cw: CaeModel = { ...ccw, outline: [...ccw.outline].reverse() };
		expect(cw.outline[1]).toEqual([40, 100]);
		const [fx] = sum(applyBoundary(cw, buildMesh(cw, { maxNodes: 4000 })).force);
		expect(fx).toBeCloseTo(-5000, 8);
	});
});

describe('番号の付け替え', () => {
	test('時計回りの外形を読むと、同じ辺に圧力が残る', () => {
		const m = column({ pressures: [{ target: { kind: 'edge', i: 0 }, p: 3 }] });
		const cw: CaeModel = { ...m, outline: [[0, 0], [0, 100], [40, 100], [40, 0]] }; // 辺 0 は x = 0 の辺
		const n = normalizeOrientation(cw);
		const { i } = n.pressures![0].target;
		const a = n.outline[i]; const b = n.outline[(i + 1) % 4];
		expect([a[0], b[0]]).toEqual([0, 0]);
	});

	test('頂点の追加と削除のあとも、同じ辺に圧力がかかる', () => {
		const m = column({ pressures: [{ target: { kind: 'edge', i: 2 }, p: 3 }] });
		const added = insertVertex(m, 0);
		expect(added.pressures![0].target).toEqual({ kind: 'edge', i: 3 });
		expect(removeVertex(added, 1).pressures![0].target).toEqual({ kind: 'edge', i: 2 });
		// 圧力のある辺を分けると、両方の半分に同じ圧力がかかり、合力は変わらない
		const split = insertVertex(m, 2);
		expect(split.pressures!.map(p => p.target.i)).toEqual([2, 3]);
		const f = (a: CaeModel) => sum(applyBoundary(a, buildMesh(a, { maxNodes: 4000 })).force)[1];
		expect(f(split)).toBeCloseTo(f(m), 8);
	});

	test('圧力のかかった穴を消すと圧力も消え、version が戻る', () => {
		const m = column({ holes: [{ x: 20, y: 50, r: 8 }], pressures: [{ target: { kind: 'hole', i: 0 }, p: 10 }] });
		expect(m.version).toBe(3);
		const r = removeHole(m, 0);
		expect(r.pressures).toBeUndefined();
		expect(r.version).toBe(1);
	});

	test('無い辺・頂点への圧力は断る', () => {
		expect(checkGeometry(column({ pressures: [{ target: { kind: 'edge', i: 4 }, p: 1 }] }))).toBe('target');
		expect(checkGeometry(column({ pressures: [{ target: { kind: 'vertex', i: 0 }, p: 1 }] }))).toBe('target');
	});
});

describe('version 3', () => {
	const json = (m: CaeModel) => JSON.parse(JSON.stringify(m)) as Record<string, unknown>;

	test('体積力を付けて材料を替えても 3 のまま、外すと 1 か 2 に戻る', () => {
		let m = setBody(column(), { ay: -G });
		expect(m.version).toBe(3);
		m = withOrtho(m, orthoPreset('cfrp'));
		expect(m.version).toBe(3);
		expect(validateCaeModel(json(m))).toEqual(m);
		m = withOrtho(m, null);
		expect(m.version).toBe(3);
		m = setBody(m, { ay: 0 });
		expect(m.version).toBe(1);
		// 編集の途中では欄を残し、保存のときに落とす
		expect(finalizeModel(m).body).toBeUndefined();
		expect(finalizeModel(m).version).toBe(1);
		expect(withOrtho(m, orthoPreset('cfrp')).version).toBe(2);
	});

	test('回転数を 0 にしても、回転の中心は残る（保存では落ちる）', () => {
		let m = setBody(column(), { omega: 100, cx: 20, cy: 50 });
		m = setBody(m, { omega: 0 });
		expect(m.version).toBe(1);
		expect(setBody(m, { omega: 5 }).body).toMatchObject({ omega: 5, cx: 20, cy: 50 });
		expect('body' in finalizeModel(m)).toBe(false);
	});

	test('0 の圧力は無いのと同じ', () => {
		const m: CaeModel = { ...column(), pressures: [{ target: { kind: 'edge', i: 0 }, p: 0 }] };
		expect(modelVersion(m)).toBe(1);
		expect(finalizeModel(m).pressures).toBeUndefined();
		expect(validateCaeModel({ ...json(m), version: 3 })).toBeNull();
	});

	test('圧力は付けて外せる。荷重と合わせて 32 個まで', () => {
		let m = column();
		m = setPressure(m, { kind: 'edge', i: 1 }, 5);
		expect(pressureOf(m, { kind: 'edge', i: 1 })).toBe(5);
		expect(setPressure(m, { kind: 'vertex', i: 1 }, 5).pressures).toHaveLength(1);
		expect(setPressure(m, { kind: 'edge', i: 1 }, 0).version).toBe(1);
		const many: CaeModel = { ...m, loads: Array.from({ length: 31 }, () => ({ target: { kind: 'edge' as const, i: 0 }, fx: 1, fy: 0 })) };
		expect(setPressure(many, { kind: 'edge', i: 2 }, 5).pressures).toHaveLength(1);
		expect(setLoad(many, { kind: 'edge', i: 2 }, 5, 0).loads).toHaveLength(31);
		expect(validateCaeModel(json(many))).not.toBeNull();
		const over = json(many);
		(over.loads as unknown[]).push({ target: { kind: 'edge', i: 0 }, fx: 1, fy: 0 });
		expect(validateCaeModel(over)).toBeNull();
	});

	test('version と中身が合わないファイルは断る', () => {
		const plain = json(column());
		const body = json(setBody(column(), { ay: -G }));
		expect(validateCaeModel({ ...plain, version: 3 })).toBeNull();
		expect(validateCaeModel({ ...body, version: 1 })).toBeNull();
		expect(validateCaeModel({ ...body, version: 2 })).toBeNull();
		expect(validateCaeModel({ ...plain, pressures: [] })).toBeNull();
		expect(validateCaeModel({ ...plain, version: 3, pressures: [], body: { ax: 0, ay: 0, omega: 0, cx: 0, cy: 0 } })).toBeNull();
	});

	test('範囲の外の体積力・圧力は断る', () => {
		const base = json(setBody(column(), { ay: -G }));
		const b = base.body as Record<string, unknown>;
		for (const bad of [{ omega: 1e6 }, { ax: 1e6 }, { ay: Number.NaN }, { ay: '9.8' }, { cx: 1e6 }, { cy: null }]) {
			expect(validateCaeModel({ ...base, body: { ...b, ...bad } })).toBeNull();
		}
		for (const bad of [{ p: 1e6 }, { p: null }, { target: { kind: 'vertex', i: 0 } }, { target: { kind: 'edge', i: 9 } }]) {
			expect(validateCaeModel({ ...base, pressures: [{ target: { kind: 'edge', i: 0 }, p: 1, ...bad }] })).toBeNull();
		}
		expect(validateCaeModel({ ...base, pressures: 'x' })).toBeNull();
	});

	test('新しい版のファイルは、壊れたファイルと分ける', () => {
		expect(isNewerCaeModel({ type: 'mech-cae', version: 4 })).toBe(true);
		expect(isNewerCaeModel({ type: 'mech-cae', version: 3 })).toBe(false);
		expect(isNewerCaeModel({ type: 'mech-cae', version: '4' })).toBe(false);
		expect(isNewerCaeModel({ version: 4 })).toBe(false);
		expect(isNewerCaeModel(null)).toBe(false);
	});

	test('version は中身から決まる', () => {
		expect(modelVersion({})).toBe(1);
		expect(modelVersion({ ortho: orthoPreset('cfrp') })).toBe(2);
		expect(modelVersion({ body: { ax: 0, ay: 0, omega: 0, cx: 5, cy: 0 } })).toBe(1);
		expect(modelVersion({ body: { ax: 0, ay: 0, omega: 1, cx: 0, cy: 0 }, ortho: orthoPreset('cfrp') })).toBe(3);
	});
});

describe('計算の種類との組み合わせ', () => {
	test('体積力のあるモデルのトポロジー最適化は、入口で断る', () => {
		const m = setBody(column(), { ay: -G });
		expect(analysisProblem(m, 'topology')).toBe('bodyTopology');
		expect(analysisProblem(m, 'static')).toBeNull();
		expect(runCae({ analysis: 'topology', model: m })).toEqual({ ok: false, code: 'bodyTopology' });
	});

	test('固有振動は荷重を見ない', () => {
		const a = runCae({ analysis: 'modal', model: { ...column(), meshSize: 15 }, modes: 1 });
		const b = runCae({ analysis: 'modal', model: { ...setBody(column(), { omega: 1000 }), meshSize: 15 }, modes: 1 });
		if (!a.ok || !b.ok || a.analysis !== 'modal' || b.analysis !== 'modal') throw new Error('modal');
		expect(b.modes[0].freq).toBe(a.modes[0].freq);
	});

	test('ひな形と計算の種類の表のとおりに、$[cae] を読む', () => {
		for (const p of CAE_PRESETS) {
			for (const a of ['static', 'modal', 'topology', 'heat'] as const) {
				expect(parseCaeMfm(`${p} mode=${a}`) != null).toBe(PRESET_ANALYSES[p].includes(a));
			}
		}
	});
});

describe('回転円板のひな形', () => {
	test('既定の寸法・編集ページの文で読める。4 分の 1 の円弧は 28 分割', () => {
		const d = presetDefaults('disk');
		const p = parseCaeMfm(presetSource('disk', d.dims, d.load, false)!)!;
		expect(p.model.outline).toHaveLength(58);
		expect(p.model.version).toBe(3);
		expect(checkGeometry(p.model)).toBe('ok');
		expect(validateCaeModel(JSON.parse(JSON.stringify(p.model)))).toEqual(p.model);
		for (const ok of ['disk ro=23 ri=1.15', 'disk ro=3 ri=0.15', 'disk ro=100 ri=95']) expect(parseCaeMfm(ok), ok).not.toBeNull();
		expect(parseCaeMfm('disk ro=100 ri=0')!.model.outline).toHaveLength(30);
	});

	test('4 分の 1 だけを解いてよいのは、x 軸・y 軸について対称な材料だけ', () => {
		expect(isAxisSymmetricOrtho(orthoPreset('cfrp', 0))).toBe(true);
		expect(isAxisSymmetricOrtho(orthoPreset('cfrp', 90))).toBe(true);
		expect(isAxisSymmetricOrtho(orthoPreset('cfrp', 45))).toBe(false);
		expect(isAxisSymmetricOrtho({ ...orthoPreset('cfrp', 0), layup: '(0/±45/90)s' })).toBe(true);
		expect(isAxisSymmetricOrtho({ ...orthoPreset('cfrp', 0), layup: '(0/45)s' })).toBe(false);
	});

	test('成り立たない寸法・合わない引数は読まない', () => {
		for (const s of ['disk rpm=0', 'disk rpm=-100', 'disk rpm=1e7', 'disk ri=99 ro=100', 'disk load=100', 'disk ri=4', 'disk ri=96', 'disk ro=100 ri=0.1', 'disk ro=0', 'plate-hole rpm=100', 'plate-hole r=0', 'disk mode=modal']) {
			expect(parseCaeMfm(s), s).toBeNull();
		}
	});
});
