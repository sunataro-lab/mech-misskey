/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した軸対称の固体の粒子法とバードストライクの題材（mech.9）の試験

import { describe, expect, test } from 'vitest';
import { axialMomentum, createAxiSystem, linearLiquid, linearSolid, stepAxi, vonMises } from '@/utility/sph-axi.js';
import type { AxiMaterial, AxiParticles } from '@/utility/sph-axi.js';
import { BIRD_DEFAULTS, BIRD_MAX_PARTICLES, BIRD_MAX_WORK, birdInputProblem, birdToFile, capsuleVolume, createBird, hugoniot, planBird, stagnation } from '@/utility/sph-bird.js';
import { validateSphFile } from '@/utility/sph-impact.js';
import { KIND_TARGET } from '@/utility/sph-impact-common.js';
import { SPH_FILE_BYTES, isSphFile } from '@/utility/sph-file.js';

const al = linearSolid(68.9e9, 0.33, 2700, 276e6, 0);

/** r ≥ 0 の半面の格子の塊 */
function block(r0: number, z0: number, nr: number, nz: number, dx: number, mat: number, vz: number): Required<AxiParticles> {
	const out = { r: [] as number[], z: [] as number[], mat: [] as number[], vr: [] as number[], vz: [] as number[] };
	for (let j = 0; j < nz; j++) {
		for (let i = 0; i < nr; i++) {
			out.r.push(r0 + (i + 0.5) * dx); out.z.push(z0 + (j + 0.5) * dx); out.mat.push(mat); out.vr.push(0); out.vz.push(vz);
		}
	}
	return out;
}

function join(...bs: Required<AxiParticles>[]): Required<AxiParticles> {
	return { r: bs.flatMap(b => b.r), z: bs.flatMap(b => b.z), mat: bs.flatMap(b => b.mat), vr: bs.flatMap(b => b.vr), vz: bs.flatMap(b => b.vz) };
}

function system(dx: number, dt: number, materials: AxiMaterial[], parts: AxiParticles, bodies: number) {
	return createAxiSystem({
		dx, h: 1.5 * dx, dt, materials, alpha: 1, beta: 1, artEps: 0.3, artN: 4,
		bounds: { r1: 1, z0: -1, z1: 1 }, vLimit: 1e4, bodies,
	}, parts);
}

describe('材料', () => {
	test('K・G と縦波の速さ、液体の下限', () => {
		const K = 68.9e9 / (3 * (1 - 2 * 0.33));
		const G = 68.9e9 / (2 * 1.33);
		expect(al.G).toBeCloseTo(G, 0);
		expect(al.cWave).toBeCloseTo(Math.sqrt((K + 4 * G / 3) / 2700), 6);
		expect(al.pMin).toBe(-Infinity);
		expect(linearLiquid(950, 1480, 0).pMin).toBe(0);
	});

	test('von Mises の相当応力（単純せん断で √3 τ、軸対称の 4 成分）', () => {
		expect(vonMises(0, 0, 0, 10)).toBeCloseTo(Math.sqrt(3) * 10, 10);
		// 一軸の引っ張り σ（偏差は 2σ/3・−σ/3・−σ/3）で σ
		expect(vonMises(-50, 100, -50, 0)).toBeCloseTo(150, 10);
	});
});

describe('軸対称の粒子法', () => {
	test('一様な圧力の塊は、軸のそばでも中で釣り合う', () => {
		const dx = 1e-3;
		const NR = 20; const NZ = 30;
		const sys = system(dx, 1e-12, [{ ...al, Y: Infinity }], block(0, 0, NR, NZ, dx, 0, 0), 1);
		for (let i = 0; i < sys.n; i++) sys.rho[i] = 2700 * 1.001;
		expect(stepAxi(sys)).toBe('ok');
		const scale = sys.p[0] / (2700 * dx);
		expect(scale).toBeGreaterThan(0);
		let worst = 0;
		for (let i = 0; i < sys.n; i++) {
			// 外の面から 4 列より内側だけ（外の面は押し出されて当然）
			if (sys.x[i] > (NR - 4) * dx || sys.y[i] < 4 * dx || sys.y[i] > (NZ - 4) * dx) continue;
			worst = Math.max(worst, Math.hypot(sys.ax[i], sys.ay[i]) / scale);
		}
		// 外の面の 1 粒子が受ける加速度 p/(ρ dx) の 2% 未満
		expect(worst).toBeLessThan(0.02);
	});

	test('塊どうしのぶつかりで、軸の向きの運動量が保たれ、相当応力は降伏応力を越えない', () => {
		const dx = 1e-3;
		const a = linearSolid(68.9e9, 0.33, 2700, 276e6, 0);
		const b = linearSolid(68.9e9, 0.33, 2700, 276e6, 1);
		const parts = join(block(0, 0.0005, 6, 6, dx, 0, -150), block(0, -0.006, 10, 6, dx, 1, 0));
		const sys = system(dx, 0.2 * 1.5 * dx / (a.cWave + 300), [a, b], parts, 2);
		const p0 = axialMomentum(sys);
		let maxRatio = 0;
		for (let k = 0; k < 300; k++) {
			expect(stepAxi(sys)).toBe('ok');
			for (let i = 0; i < sys.n; i++) maxRatio = Math.max(maxRatio, vonMises(sys.sxx[i], sys.syy[i], sys.stt[i], sys.sxy[i]) / 276e6);
		}
		expect(Math.abs(axialMomentum(sys) - p0) / Math.abs(p0)).toBeLessThan(1e-9);
		expect(maxRatio).toBeLessThanOrEqual(1 + 1e-9);
		// 下の塊が押されて下の向きに動いている
		let pz = 0;
		for (let i = 0; i < sys.n; i++) if (sys.mat[i] === 1) pz += sys.mass[i] * sys.vy[i];
		expect(pz).toBeLessThan(0);
	});

	test('液体は引っ張りを持たない', () => {
		const dx = 1e-3;
		const w = linearLiquid(1000, 1500, 0);
		const sys = system(dx, 0.2 * 1.5 * dx / 1500, [w], block(0, 0, 6, 6, dx, 0, 0), 1);
		for (let i = 0; i < sys.n; i++) sys.rho[i] = 990;
		expect(stepAxi(sys)).toBe('ok');
		for (let i = 0; i < sys.n; i++) expect(sys.p[i]).toBeGreaterThanOrEqual(0);
	});
});

describe('バードストライクの題材', () => {
	test('ユゴニオの圧力・よどみの圧力・鳥の体積', () => {
		const { us, pH } = hugoniot(950, 1480, 100);
		expect(us * (us - 100)).toBeCloseTo(1480 * 1480, 6);
		expect(pH).toBeCloseTo(950 * us * 100, 6);
		expect(stagnation(950, 100)).toBeCloseTo(4.75e6, 6);
		// 両端が半球の円柱: πR²(L − 2R) + 4πR³/3 [mm³]
		expect(capsuleVolume(100, 200)).toBeCloseTo(Math.PI * 2500 * 100 + 4 * Math.PI * 125000 / 3, 6);
	});

	test('既定の条件は上限の内側、質量は形の体積から', () => {
		const r = planBird(BIRD_DEFAULTS);
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		const n = r.plan.nBird + r.plan.nPlate + r.plan.nClamp;
		expect(n).toBeLessThanOrEqual(BIRD_MAX_PARTICLES);
		expect(n * r.plan.steps).toBeLessThanOrEqual(BIRD_MAX_WORK);
		expect(r.plan.rows).toBe(3);
		expect(r.plan.mass).toBeCloseTo(950 * capsuleVolume(100, 200) * 1e-9, 6);
	});

	test('数える前と数えたあとの断り', () => {
		expect(birdInputProblem({ ...BIRD_DEFAULTS, v: 500 })).toBe('range');
		expect(birdInputProblem({ ...BIRD_DEFAULTS, res: 12.5 })).toBe('range');
		expect(birdInputProblem({ ...BIRD_DEFAULTS, L: 50 })).toBe('shape');
		expect(birdInputProblem({ ...BIRD_DEFAULTS, L: 500 })).toBe('shape');
		expect(birdInputProblem({ ...BIRD_DEFAULTS, t: 5 })).toBe('thin');
		expect(birdInputProblem({ ...BIRD_DEFAULTS, span: 110 })).toBe('span');
		expect(birdInputProblem({ ...BIRD_DEFAULTS, sy: 100_000, E: 50_000 })).toBe('range');
		expect(planBird({ ...BIRD_DEFAULTS, res: 40, L: 400, span: 5000 })).toEqual({ ok: false, code: 'tooMany' });
		expect(planBird({ ...BIRD_DEFAULTS, v: 10, L: 400 })).toEqual({ ok: false, code: 'tooLong' });
		expect(createBird({ ...BIRD_DEFAULTS, t: 5 })).toBeNull();
	});

	test('粗い計算で、板が受ける力 ÷ 断面積は運動量の流れ ρv² の桁、コマは上限まで', () => {
		const a = { ...BIRD_DEFAULTS, res: 10, t: 30 };
		const run = createBird(a)!;
		let r: string = 'running';
		let frames = 0;
		while (r === 'running') {
			r = run.advance(1000, () => Date.now());
			frames += run.takeFrames().length;
		}
		expect(r).toBe('end');
		const { pH, pS } = run.info.plan;
		const h = run.history;
		// 鳥の先は丸く、当たった面は真ん中から広がるので、半径 D/4 ほどの内側の平均の山は P_H よりずっと小さい（粗い格子で 0.2 ほど）
		expect(h.peakPc / pH).toBeGreaterThan(0.12);
		expect(h.peakPc / pH).toBeLessThan(0.4);
		// 鳥の長さの 1/4〜1/2 が潰れたころ
		const tv = a.L / 1000 / a.v;
		const ks = h.t.map((_, k) => k).filter(k => h.t[k] > 0.25 * tv && h.t[k] < 0.5 * tv);
		const mean = ks.reduce((s, k) => s + h.pAvg[k], 0) / ks.length;
		expect(mean / pS).toBeGreaterThan(1);
		expect(mean / pS).toBeLessThan(3.5);
		expect(h.maxDefl).toBeGreaterThan(0);
		expect(frames).toBeGreaterThan(100);
		expect(frames).toBeLessThanOrEqual(241);
		const snap = run.snapshot();
		expect(snap.pos.length).toBe(snap.kind.length * 2);
		for (const ch of [snap.spd, snap.seq, snap.prs]) expect(ch.length).toBe(snap.kind.length);
	}, 30_000);

	test('真ん中が割れると、たわみは割れる前の最後の値で止まり、飛んだ破片は追わない', () => {
		// 降伏応力の小さい厚い板。はじめの圧力の波で、真ん中の裏の粒子が割れる
		const a = { ...BIRD_DEFAULTS, v: 400, L: 100, rhoB: 2000, t: 25, span: 200, rhoP: 1000, sy: 5, res: 10, plateFailure: 'jc' as const };
		const run = createBird(a)!;
		const { sys } = run;
		// 軸のすぐ外で、いちばん下の板の粒子
		const { kind } = run.snapshot();
		const plate = Array.from({ length: sys.n }, (_, i) => i).filter(i => kind[i] === KIND_TARGET && sys.x[i] < run.info.dx);
		const center = plate.reduce((m, i) => sys.y[i] < sys.y[m] ? i : m);
		const z0 = sys.y[center];
		let brokenAt: number | null = null;
		let atBreak = 0;
		let r: string = 'running';
		while (r === 'running') {
			r = run.advance(0, () => 0);
			run.takeFrames();
			if (brokenAt == null && sys.dmg[center] !== 0) {
				brokenAt = sys.t;
				atBreak = z0 - sys.y[center];
			}
		}
		expect(r).toBe('end');
		// 初めの半分のうちに割れ、そのあとも破片は下へ飛び続ける
		expect(brokenAt).not.toBeNull();
		expect(brokenAt!).toBeLessThan(sys.t / 2);
		expect(z0 - sys.y[center]).toBeGreaterThan(5 * atBreak);
		const { t, defl, maxDefl } = run.history;
		expect(defl.every(Number.isFinite)).toBe(true);
		const after = defl.filter((_, k) => t[k] > brokenAt!);
		expect(after.length).toBeGreaterThan(defl.length / 2);
		expect(new Set(after).size).toBe(1);
		expect(after[0]).toBeGreaterThan(0);
		expect(after[0]).toBeLessThanOrEqual(atBreak);
		expect(maxDefl).toBe(after[0]);
		expect(run.snapshot().defl).toBe(after[0]);
	}, 30_000);

	test('先の平らな鳥の真ん中では、当たった瞬間の圧力が P_H の 0.5〜1 倍に入り、丸い先よりはっきり大きい', () => {
		// P_H は平らな面が剛い壁に当たったときの値。板（アルミ）の音響インピーダンスは鳥の約 11 倍なので、
		// 境界の圧力は Z_板 / (Z_板 + Z_鳥) ≈ 0.92 倍になる。この計算では粗い格子で 0.6 ほど、粒子を細かくしても 0.68 ほどで止まる（理由は確かめていない）
		const a = { ...BIRD_DEFAULTS, res: 10, t: 30 };
		const run = createBird(a, { flatNose: true, centerRing: true, everyStep: true })!;
		while (run.sys.t < 80e-6) {
			if (run.advance(50, () => Date.now()) !== 'running') break;
			run.takeFrames();
		}
		const ratio = run.history.peakPc / run.info.plan.pH;
		expect(ratio).toBeGreaterThan(0.5);
		expect(ratio).toBeLessThan(1);
		// 丸い先を D/4 で平均したものより、はっきり大きい
		const round = createBird(a, { everyStep: true })!;
		while (round.sys.t < 80e-6) {
			if (round.advance(50, () => Date.now()) !== 'running') break;
			round.takeFrames();
		}
		expect(ratio).toBeGreaterThan(2 * round.history.peakPc / round.info.plan.pH);
	}, 30_000);
});

describe('条件のファイル', () => {
	test('書いて読むと同じ', () => {
		const f = birdToFile(BIRD_DEFAULTS);
		expect(validateSphFile(JSON.parse(JSON.stringify(f)))).toEqual({ case: 'bird', bird: BIRD_DEFAULTS });
	});

	test('知らない項目・足りない項目・形の違い・範囲の外は読まない', () => {
		const f = birdToFile(BIRD_DEFAULTS) as unknown as Record<string, any>;
		expect(validateSphFile({ ...f, extra: 1 })).toBeNull();
		expect(validateSphFile({ ...f, bird: { ...f.bird, x: 1 } })).toBeNull();
		const { res: _res, ...noRes } = f;
		expect(validateSphFile(noRes)).toBeNull();
		expect(validateSphFile({ ...f, version: 2 })).toBeNull();
		expect(validateSphFile({ ...f, type: 'mech-cae' })).toBeNull();
		expect(validateSphFile({ ...f, case: 'debris' })).toBeNull();
		expect(validateSphFile({ ...f, case: 'tsunami' })).toBeNull();
		expect(validateSphFile({ ...f, bird: { ...f.bird, v: '100' } })).toBeNull();
		expect(validateSphFile({ ...f, bird: { ...f.bird, v: 1e6 } })).toBeNull();
		expect(validateSphFile({ ...f, plate: [1, 2] })).toBeNull();
		expect(validateSphFile({ ...f, res: 40, bird: { ...f.bird, L: 400 }, plate: { ...f.plate, span: 5000 } })).toBeNull();
		expect(validateSphFile(null)).toBeNull();
		expect(validateSphFile([])).toBeNull();
		expect(SPH_FILE_BYTES).toBe(65536);
	});

	test('添付の見分け', () => {
		expect(isSphFile({ type: 'application/json', name: 'a.mechsph.json' })).toBe(true);
		expect(isSphFile({ type: '', name: 'A.MECHSPH.JSON' })).toBe(true);
		expect(isSphFile({ type: 'image/png', name: 'a.mechsph.json' })).toBe(false);
		expect(isSphFile({ type: 'application/json', name: 'a.mechcae.json' })).toBe(false);
	});
});
