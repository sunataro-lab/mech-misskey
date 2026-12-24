/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2026.12.0-mech.5 の仕上げ（2 次元 CAE と粒子法）。期待値は手計算・級数の解・総当たりの数え上げから取る

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { CAE_LENGTH_MIN, CAE_MATERIALS, validateCaeModel } from '@/utility/cae-model.js';
import type { CaeModel } from '@/utility/cae-model.js';
import { MESH_LEVELS, MeshError, buildMesh, holeTooSmall } from '@/utility/cae-mesh.js';
import { optimizeTopology, solveModes, solveStatic } from '@/utility/cae-fem.js';
import { HEAT_STEPS, solveHeat } from '@/utility/cae-heat.js';
import { CAE_PRESETS, EDITOR_LOAD, parseCaeMfm, presetDefaults, presetSource } from '@/utility/cae-presets.js';
import { CAE_MAX_NODES, runCae } from '@/utility/cae-run.js';
import { stepAxi, tillotsonPressure } from '@/utility/sph-axi.js';
import { AL6061, AL_TILLOTSON } from '@/utility/sph-al6061.js';
import { BIRD_DEFAULTS, createBird } from '@/utility/sph-bird.js';
import { DEBRIS_DEFAULTS, createDebris, planDebris } from '@/utility/sph-debris.js';
import { createHele, createPoiseuille } from '@/utility/sph-cases.js';
import { buildNeighbors } from '@/utility/sph-core.js';

function bar(extra: Partial<CaeModel> = {}): CaeModel {
	return {
		type: 'mech-cae', version: 1,
		outline: [[0, 0], [100, 0], [100, 10], [0, 10]],
		holes: [], supports: [], loads: [],
		material: CAE_MATERIALS.steel, thickness: 1, plane: 'stress', dT: 0, meshSize: 5,
		...extra,
	};
}

describe('編集ページのひな形の荷重', () => {
	test.each(CAE_PRESETS)('%s: 最大のミーゼス応力は SS400 の降伏応力より小さい', (p) => {
		const src = presetSource(p, presetDefaults(p).dims, EDITOR_LOAD[p], false)!;
		const r = runCae({ analysis: 'static', model: parseCaeMfm(src)!.model });
		if (!r.ok || r.analysis !== 'static') throw new Error('solve');
		expect(r.field.maxMises).toBeGreaterThan(50);
		expect(r.field.maxMises).toBeLessThan(CAE_MATERIALS.steel.sy);
	});

	test('$[cae] で荷重を書かないときの値は変えない（前からのノートの結果が変わらない）', () => {
		expect((['plate-hole', 'cantilever', 'l-bracket', 'notch'] as const).map(p => parseCaeMfm(p)!.load)).toEqual([10e3, 100, 1e3, 5e3]);
	});
});

describe('長さの下限', () => {
	test('編集ページの欄で許す一番小さい値は、保存したファイルでも読める', () => {
		const m = bar({ holes: [{ x: 50, y: 5, r: CAE_LENGTH_MIN }], thickness: CAE_LENGTH_MIN, meshSize: CAE_LENGTH_MIN });
		expect(validateCaeModel(JSON.parse(JSON.stringify(m)))).not.toBeNull();
		expect(validateCaeModel({ ...m, thickness: CAE_LENGTH_MIN / 2 })).toBeNull();
		expect(validateCaeModel({ ...m, meshSize: CAE_LENGTH_MIN / 2 })).toBeNull();
		expect(validateCaeModel({ ...m, holes: [{ x: 50, y: 5, r: CAE_LENGTH_MIN / 2 }] })).toBeNull();
	});
});

describe('メッシュの時間と節点の数', () => {
	test('作れる一番小さい穴でも、時間がかかりすぎない', () => {
		// 穴の縁の刻み 2πr/40 が h/2^(MESH_LEVELS−1) と同じになる半径より、わずかに大きい穴
		const h = 10;
		const r = 1.01 * h / 2 ** (MESH_LEVELS - 1) * 40 / (2 * Math.PI);
		const m = bar({ outline: [[0, 0], [200, 0], [200, 100], [0, 100]], holes: [{ x: 100, y: 50, r }], meshSize: h });
		expect(holeTooSmall(m, h)).toBe(false);
		const start = performance.now();
		const mesh = buildMesh(m, { maxNodes: CAE_MAX_NODES.static });
		expect(performance.now() - start).toBeLessThan(5000);
		expect(mesh.holeNodes[0].length).toBeGreaterThanOrEqual(32);
		for (const n of mesh.holeNodes[0]) expect(Math.hypot(mesh.xy[n * 2] - 100, mesh.xy[n * 2 + 1] - 50)).toBeCloseTo(r, 9);
		const small = { ...m, holes: [{ x: 100, y: 50, r: r * 0.98 }] };
		expect(() => buildMesh(small)).toThrow(MeshError);
	}, 20_000);

	test('節点の数はオイラーの式 4v − b − 3 + 3 × 穴の数 に一致する（早めに断る判定に使う）', () => {
		for (const holes of [[], [{ x: 50, y: 25, r: 8 }], [{ x: 25, y: 25, r: 8 }, { x: 75, y: 25, r: 8 }]]) {
			const mesh = buildMesh(bar({ outline: [[0, 0], [100, 0], [100, 50], [0, 50]], holes, meshSize: null }));
			expect(mesh.xy.length / 2).toBe(4 * mesh.corners - mesh.boundary.length - 3 + 3 * holes.length);
		}
	});

	test('細長い板: 節点の数が上限に収まれば作れ、1 つでも超えれば断る', () => {
		const m = bar({ outline: [[0, 0], [2000, 0], [2000, 1], [0, 1]], meshSize: 1.5 });
		const n = buildMesh(m, { maxNodes: 1e6 }).xy.length / 2;
		expect(n).toBeGreaterThan(5000);
		expect(buildMesh(m, { maxNodes: n }).xy.length / 2).toBe(n);
		expect(() => buildMesh(m, { maxNodes: n - 1 })).toThrow(MeshError);
	}, 20_000);
});

describe('熱応力と熱伝導の解析解', () => {
	test('平面ひずみ: 長さの向きを止めた棒は σx = σz = −EαΔT/(1 − ν)、σy = 0', () => {
		const dT = 50;
		const m = bar({
			plane: 'strain', dT,
			supports: [{ target: { kind: 'edge', i: 3 }, fix: 'x' }, { target: { kind: 'edge', i: 1 }, fix: 'x' }, { target: { kind: 'vertex', i: 0 }, fix: 'y' }],
		});
		const f = solveStatic(m, buildMesh(m));
		const { E, nu, alpha } = m.material;
		const s = -E * alpha * dT / (1 - nu); // −167.14 MPa
		expect(s).toBeCloseTo(-167.143, 3);
		for (let n = 0; n < f.sx.length; n++) {
			expect(f.sx[n]).toBeCloseTo(s, 4);
			expect(f.sy[n]).toBeCloseTo(0, 4);
			// σx = σz、σy = 0 の 3 軸の応力のミーゼスは |σx|
			expect(f.mises[n]).toBeCloseTo(-s, 4);
		}
	});

	/** 両端を急に Ts にした厚さ L の平板（初めは T0）の温度。θ = (T − Ts)/(T0 − Ts) = Σ_{n 奇数} 4/(nπ)·sin(nπx/L)·exp(−n²π²Fo)、Fo = at/L² */
	function slab(x: number, L: number, Fo: number): number {
		let s = 0;
		for (let n = 1; n < 200; n += 2) s += 4 / (n * Math.PI) * Math.sin(n * Math.PI * x / L) * Math.exp(-n * n * Math.PI * Math.PI * Fo);
		return s;
	}

	test.each([0.05, 0.2])('非定常の熱伝導: 両端の温度を急に変えた平板の級数の解（Fo = %s）', (Fo) => {
		const L = 100;
		const { rho } = CAE_MATERIALS.steel;
		const [k, c, T0, Ts] = [50, 470, 20, 100];
		const time = Fo * (L / 1000) ** 2 / (k / (rho * c));
		const m = bar({ heat: { k, c, T0, time, bcs: [{ target: { kind: 'edge', i: 1 }, kind: 'temp', T: Ts }, { target: { kind: 'edge', i: 3 }, kind: 'temp', T: Ts }] } });
		const mesh = buildMesh(m);
		const r = solveHeat(m, mesh);
		// 後退オイラー法の誤差は 1 次で、時間の刻みは Fo/HEAT_STEPS。温度差 80 K の 1.5 % までを許す
		expect(HEAT_STEPS).toBe(40);
		let worst = 0;
		for (let n = 0; n < r.T.length; n++) worst = Math.max(worst, Math.abs(r.T[n] - (Ts + (T0 - Ts) * slab(mesh.xy[n * 2], L, Fo))));
		expect(worst).toBeLessThan(0.015 * (Ts - T0));
	});
});

describe('固有振動の収束の印', () => {
	test('繰り返しを途中でやめると収束していない印が付き、ふつうに解くと全部収束する', () => {
		const m = parseCaeMfm('plate-hole')!.model;
		const mesh = buildMesh(m);
		const full = solveModes(m, mesh, 4);
		expect(full.map(x => x.converged)).toEqual([true, true, true, true]);
		expect(solveModes(m, mesh, 4, undefined, 1).some(x => x.converged)).toBe(false);
		const cut = solveModes(m, mesh, 4, undefined, 3);
		expect(cut[3].converged).toBe(false);
		// 印の付いた低いモードは、収束した値と合っている
		cut.forEach((x, i) => {
			if (x.converged) expect(x.freq / full[i].freq).toBeCloseTo(1, 5);
		});
	}, 20_000);

	test('支えの無い板の剛体のモード（0 Hz）も収束した扱い', () => {
		const m = bar();
		expect(solveModes(m, buildMesh(m), 4).every(x => x.converged)).toBe(true);
	});
});

test('トポロジー最適化は温度の変化による荷重を使わない（画面の注のとおり）', () => {
	const m = bar({ supports: [{ target: { kind: 'edge', i: 3 }, fix: 'xy' }], loads: [{ target: { kind: 'edge', i: 1 }, fx: 0, fy: -10 }] });
	const mesh = buildMesh(m);
	const a = optimizeTopology(m, mesh, { iterations: 3 });
	const b = optimizeTopology({ ...m, dT: 200 }, mesh, { iterations: 3 });
	expect(b.compliance).toBe(a.compliance);
	expect([...b.density]).toEqual([...a.density]);
});

describe('Tillotson の状態方程式のつなぎ目', () => {
	const T = AL_TILLOTSON;
	const rho0 = AL6061.rho0;

	test('膨らんだ所で、内部エネルギーが Es と Ecv をまたいでも圧力が飛ばない', () => {
		for (const eta of [0.3, 0.6, 0.9, 0.99]) {
			for (const e0 of [T.Es, T.Ecv]) {
				const d = e0 * 1e-9;
				const lo = tillotsonPressure(T, rho0, eta * rho0, e0 - d);
				const hi = tillotsonPressure(T, rho0, eta * rho0, e0 + d);
				// 圧力の大きさは aρE の桁。飛びがあれば 1 より大きく出る
				expect(Math.abs(hi - lo) / (T.a * eta * rho0 * e0)).toBeLessThan(1e-7);
			}
		}
	});

	test('あいだの圧力は、Es での値と Ecv での値の両方の式をエネルギーで一次につないだもの', () => {
		// 手計算の式: Es < E < Ecv では P = P_c + (E − Es)/(Ecv − Es)·(P_e − P_c)
		const eta = 0.7;
		const rho = eta * rho0;
		const E = (T.Es + T.Ecv) / 2;
		const w = 1 + E / (T.E0 * eta * eta);
		const mu = eta - 1;
		const pc = (T.a + T.b / w) * rho * E + T.A * mu + T.B * mu * mu;
		const x = 1 / eta - 1;
		const pe = T.a * rho * E + (T.b * rho * E / w + T.A * mu * Math.exp(-T.beta * x)) * Math.exp(-T.alpha * x * x);
		expect(tillotsonPressure(T, rho0, rho, E) / ((pc + pe) / 2)).toBeCloseTo(1, 12);
	});
});

describe('デブリの衝突で箱の外へ出た質量', () => {
	test('抜けた破片は箱の外へ出ても減らず、出た質量は球・バンパー・壁の別に数える', () => {
		const run = createDebris({ ...DEBRIS_DEFAULTS, res: 8, S: 20, tb: 1.5, tw: 3 })!;
		const { sys, info } = run;
		expect(run.snapshot().left).toEqual({ proj: 0, bumper: 0, wall: 0 });
		expect(run.snapshot().through).toBe(0);
		// 球・バンパー・壁（材料の番号 0・1・3）の粒子を 1 つずつ、箱の下の端のすぐ上に置いて、下へ飛ばす
		const picks = [0, 1, 3].map(k => sys.mat.indexOf(k));
		picks.forEach((i, k) => {
			sys.x[i] = (4 + 8 * k) * info.dx;
			sys.y[i] = sys.params.bounds.z0 + 1e-6;
			sys.vy[i] = -6500;
		});
		const [p, b, w] = picks.map(i => sys.mass[i]);
		const before = run.snapshot();
		expect(before.left).toEqual({ proj: 0, bumper: 0, wall: 0 });
		expect(before.through).toBe(p + b);
		while (sys.t < 2e-8) expect(stepAxi(sys)).toBe('ok');
		const after = run.snapshot();
		expect(picks.map(i => sys.active[i])).toEqual([0, 0, 0]);
		expect(after.left).toEqual({ proj: p, bumper: b, wall: w });
		// 裏へ抜けた破片（球とバンパー）は、箱から出ても数えたまま
		expect(after.through).toBe(before.through);
	});

	test('最後まで流したとき、出た質量は体ごとの質量を超えず、箱に残った質量と足すと初めの質量', () => {
		// 間隔の狭い、速い衝突（球・バンパー・壁の破片がどれも箱の外まで届く）
		const a = { ...DEBRIS_DEFAULTS, v: 15000, res: 8, S: 5, tb: 1.5, tw: 2 };
		const run = createDebris(a)!;
		const { sys } = run;
		const total = sys.mass.reduce((s, v) => s + v, 0);
		let r: string;
		let prev = 0;
		do {
			r = run.advance(100, () => performance.now());
			run.takeFrames();
			const l = run.snapshot().left;
			// 出た粒子は戻らないので、減らない
			expect(l.proj + l.bumper + l.wall).toBeGreaterThanOrEqual(prev);
			prev = l.proj + l.bumper + l.wall;
		} while (r === 'running');
		expect(r).toBe('end');
		let inside = 0;
		for (let i = 0; i < sys.n; i++) if (sys.active[i] === 1) inside += sys.mass[i];
		for (const v of Object.values(run.snapshot().left)) expect(v).toBeGreaterThan(0);
		expect((prev + inside) / total).toBeCloseTo(1, 12);
	}, 20_000);

	test('バンパー無し（厚さ 0）は、計算の側では別の題材として通る（画面のスイッチと厚さ 0 の食い違いは画面で断る）', () => {
		const r = planDebris({ ...DEBRIS_DEFAULTS, tb: 0 });
		expect(r.ok && r.plan.nBumper).toBe(0);
	});
});

describe('バードストライクの板の破片', () => {
	test('破壊を選んだ板の破片は、箱の外へ出ても計算が壊れた扱いにしない。選ばなければ今までどおり止める', () => {
		for (const [plateFailure, want] of [['jc', 'ok'], ['none', 'diverged']] as const) {
			const run = createBird({ ...BIRD_DEFAULTS, res: 10, t: 30, plateFailure })!;
			const { sys } = run;
			const i = sys.mat.indexOf(1);
			sys.y[i] = sys.params.bounds.z0 + 1e-9;
			sys.vy[i] = -100;
			expect(stepAxi(sys)).toBe(want);
			if (want === 'ok') {
				expect(sys.active[i]).toBe(0);
				// 出たときの力が残っていても、真ん中の圧力には数えない（i は一番内側の列）
				const pc = run.snapshot().pc;
				sys.contactAz[i] = -1e9;
				expect(run.snapshot().pc).toBe(pc);
			}
		}
	});
});

describe('周期の向きの近傍', () => {
	test('継ぎ目をまたぐ組も含めて、総当たりで数えた近傍と同じ', () => {
		for (const run of [createPoiseuille({ H: 1, nu: 1, dpdx: -10, rho: 1000 })!, createHele({ ratio: 10 })!]) {
			const { sys } = run;
			for (let k = 0; k < 3; k++) run.advance(0, () => 0);
			buildNeighbors(sys);
			const [x0, x1] = sys.params.periodicX!;
			const lx = x1 - x0;
			const s = 2 * sys.params.h;
			// 最短の像だけを見れば足りる幅がある
			expect(lx).toBeGreaterThan(2 * s);
			for (let i = 0; i < sys.nFluid; i += 7) {
				const want: number[] = [];
				for (let j = 0; j < sys.n; j++) {
					if (j === i) continue;
					let dx = sys.x[i] - sys.x[j];
					dx -= lx * Math.round(dx / lx);
					if (dx * dx + (sys.y[i] - sys.y[j]) ** 2 < s * s) want.push(j);
				}
				expect([...sys.nbJ.subarray(sys.nbStart[i], sys.nbStart[i + 1])].sort((a, b) => a - b)).toEqual(want);
			}
		}
	});
});

test('流体の MFM が読む sph-client.ts は、衝突の計算の芯を持ち込まない（型だけ）', () => {
	const src = readFileSync(resolve(import.meta.dirname, '../../src/utility/sph-client.ts'), 'utf-8');
	const values = src.split('\n').filter(l => /^import (?!type )/.test(l)).join('\n');
	expect(values).toMatch(/sph-cases/);
	expect(values).not.toMatch(/utility\/sph-(impact|bird|debris|axi)/);
});
