/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[cfd …]（2 次元の格子ボルツマン法 D2Q9・MRT）の試験。
// 照らし合わせる値:
// - キャビティ Re 100 の縦の中心線の u: Ghia, Ghia & Shin（1982）の表 I。値は二次の資料で見たもので、原典の表とは照らし合わせていない
// - 円柱（壁のある流路・放物線の入口・Re 100）: Schäfer & Turek（1996）の 2D-2 の St 0.2950〜0.3050、C_D の最大 3.22〜3.24、C_L の最大 0.99〜1.01。
//   Bouzidi の補間で、直径 10 格子は St 0.293・C_D の最大 3.44・C_L の最大 0.85、16 格子は 0.297・3.30・0.94、20 格子は 0.299・3.29・1.01
//   （2026-12-22 に確かめた。格子を細かくすると基準に近づく）。階段の壁では 10 格子・20 格子とも C_L の最大が 1.12 だった。試験は 10 格子で幅を持たせる
// 計算の重い試験は格子を小さくし、timeout を明示する

import { describe, expect, test } from 'vitest';
import {
	CFD_MAX_POINTS,
	CFD_MAX_SOURCE,
	CFD_MAX_WORK,
	buildGeometry,
	cfdSource,
	createCfdRun,
	nacaCamber,
	nacaShape,
	nacaThickness,
	parseCfd,
	wallFractions,
	planCfd,
	prepareCfd,
} from '@/utility/cfd-cases.js';
import type { CfdInfo, CfdSnapshot } from '@/utility/cfd-cases.js';
import { DIR_X, DIR_Y, OPP, WEIGHT, createLbm, equilibrium } from '@/utility/cfd-lbm.js';
import {
	appendHistory,
	cavityCenterline,
	coefStats,
	emptyHistory,
	ghiaError,
	historyCsv,
	strouhal,
	vorticity,
} from '@/utility/cfd-analysis.js';
import type { CfdHistory } from '@/utility/cfd-analysis.js';
import { createParticles, sample, stepParticles, streamlines } from '@/utility/cfd-draw.js';

function mustParse(src: string) {
	const input = parseCfd(src);
	if (input == null) throw new Error(`読めない: ${src}`);
	return input;
}

/** 終わりまで流して、力の係数の記録と最後の様子を返す */
function runToEnd(src: string): { result: string; hist: CfdHistory; info: CfdInfo; last: CfdSnapshot } {
	const run = createCfdRun(mustParse(src));
	if (run == null) throw new Error(`流せない: ${src}`);
	let hist = emptyHistory();
	for (;;) {
		const r = run.advance(1e9, () => 0);
		const s = run.snapshot();
		hist = appendHistory(hist, s.hist);
		if (r !== 'running') return { result: r, hist, info: run.info, last: s };
	}
}

describe('読み取り', () => {
	test('3 つの題材と既定', () => {
		expect(parseCfd('cavity re=100')).toEqual({ kind: 'cavity', re: 100, res: 128, tEnd: 30, code: '', aoa: 0, tGiven: false });
		expect(parseCfd('cylinder')).toMatchObject({ kind: 'cylinder', re: 100, res: 16, tEnd: 120 });
		expect(parseCfd('naca 0012 aoa=5 re=500')).toMatchObject({ kind: 'naca', code: '0012', aoa: 5, re: 500, res: 64 });
		expect(parseCfd('naca 2412 aoa=-3.5 re=1000 res=48 t=20')).toMatchObject({ code: '2412', aoa: -3.5, res: 48, tEnd: 20, tGiven: true });
	});

	test('読めない書き方は null', () => {
		for (const src of [
			'', 'pipe re=100', 'cavity re=100 extra', 'cavity re=5', 'cavity re=1001', 'cylinder re=201', 'naca 0012 re=49',
			'cavity res=181', 'cylinder res=17', 'naca 0012 res=65', 'cavity res=64.5', 'cavity aoa=5', 'naca 0012 aoa=21',
			'naca 012 re=500', 'naca 0004 re=500', 'naca 0031', 'naca 2012', 'naca 0412', 'naca', 'cavity re=100 re=200',
			'cavity re=abc', 'cavity t=0', 'cavity t=501', 'cylinder t=1001', 'cavity re=1e400',
			`cavity re=100 ${'x'.repeat(CFD_MAX_SOURCE)}`,
		]) expect(parseCfd(src), src).toBeNull();
	});

	test('原文に戻して読み直すと同じ', () => {
		for (const src of ['cavity re=100', 'cylinder re=150 res=12 t=80', 'naca 4412 aoa=-2 re=700 res=40', 'naca 0012 re=500']) {
			const a = mustParse(src);
			expect(parseCfd(cfdSource(a))).toEqual(a);
		}
	});

	test('NACA 4 桁の形', () => {
		expect(nacaShape('0012')).toEqual({ m: 0, p: 0, t: 0.12 });
		expect(nacaShape('2412')).toEqual({ m: 0.02, p: 0.4, t: 0.12 });
		const s = nacaShape('2412')!;
		// 後縁は閉じる係数（−0.1036）なので厚さ 0、最大の厚さは x ≈ 0.3 で約 t/2
		expect(nacaThickness(0.12, 1)).toBeCloseTo(0, 6);
		expect(nacaThickness(0.12, 0.3)).toBeCloseTo(0.06, 2);
		// キャンバーの最大は x = p で m
		expect(nacaCamber(s, 0.4)).toBeCloseTo(0.02, 10);
		expect(nacaCamber(s, 0)).toBe(0);
		expect(nacaCamber(s, 1)).toBeCloseTo(0, 10);
	});
});

describe('格子と計算の量', () => {
	test('既定の格子は上限の 32,768 点の中', () => {
		for (const src of ['cavity re=100', 'cylinder re=100', 'naca 0012 re=500']) {
			const p = planCfd(mustParse(src));
			expect(p.ok).toBe(true);
			if (!p.ok) continue;
			expect(p.plan.nx * p.plan.ny).toBeLessThanOrEqual(CFD_MAX_POINTS);
			expect(p.plan.nx * p.plan.ny * p.plan.steps).toBeLessThanOrEqual(CFD_MAX_WORK);
		}
		const cyl = planCfd(mustParse('cylinder re=100'));
		expect(cyl.ok && [cyl.plan.nx, cyl.plan.ny, cyl.plan.U, cyl.plan.L]).toEqual([256, 128, 0.1, 16]);
	});

	test('Re とτ: ν = UL/Re、τ = 3ν + 1/2。粘性が大きすぎるときは U を下げる', () => {
		const p = planCfd(mustParse('cylinder re=100'));
		expect(p.ok && p.plan.tau).toBeCloseTo(3 * 0.1 * 16 / 100 + 0.5, 12);
		const low = planCfd(mustParse('cavity re=10'));
		expect(low.ok).toBe(true);
		if (low.ok) {
			expect(low.plan.nu).toBe(0.5);
			expect(low.plan.U).toBeCloseTo(0.5 * 10 / 128, 12);
		}
	});

	test('t= を書かなければ計算の量の上限に収まるよう縮める。書いて超えれば tooLong', () => {
		const p = planCfd(mustParse('cavity re=10'));
		expect(p.ok).toBe(true);
		if (p.ok) {
			expect(p.plan.tEnd).toBeLessThan(30);
			expect(p.plan.nx * p.plan.ny * p.plan.steps).toBeLessThanOrEqual(CFD_MAX_WORK);
		}
		expect(planCfd(mustParse('cavity re=10 t=30'))).toEqual({ ok: false, code: 'tooLong' });
	});

	test('格子が Re に対して粗すぎると coarse', () => {
		expect(planCfd(mustParse('cavity re=1000 res=32'))).toMatchObject({ ok: true });
		expect(planCfd(mustParse('naca 0012 re=2000 res=32'))).toEqual({ ok: false, code: 'coarse' });
	});
});

describe('形', () => {
	test('円柱: 直径 D の円の中が固体、閉塞率 12.5 %', () => {
		const input = mustParse('cylinder re=100 res=16');
		const p = planCfd(input);
		if (!p.ok) throw new Error('plan');
		const geo = buildGeometry(input, p.plan);
		const area = geo.solid.reduce((a, b) => a + b, 0);
		expect(Math.abs(area - Math.PI * 64) / (Math.PI * 64)).toBeLessThan(0.05);
		expect(16 / p.plan.ny).toBe(0.125);
		expect(geo.q).not.toBeNull();
	});

	test('翼: 補間の q は 0 より大きく 1 以下で、固体に向かう向きだけ', () => {
		const input = mustParse('naca 0012 aoa=8 re=500 res=48');
		const p = planCfd(input);
		if (!p.ok) throw new Error('plan');
		const geo = buildGeometry(input, p.plan);
		const { nx, ny } = p.plan;
		const n = nx * ny;
		let links = 0;
		for (let idx = 0; idx < n; idx++) {
			for (let i = 1; i < 9; i++) {
				const q = geo.q![i * n + idx];
				if (q === 0) continue;
				links++;
				expect(geo.solid[idx]).toBe(0);
				const x = idx % nx + DIR_X[i];
				const y = Math.floor(idx / nx) + DIR_Y[i];
				expect(geo.solid[y * nx + x]).toBe(1);
				expect(q).toBeGreaterThan(0);
				expect(q).toBeLessThanOrEqual(1);
			}
		}
		expect(links).toBeGreaterThan(100);
		// 輪郭は閉じた多角形（点の数が偶数）
		expect(geo.outline!.length % 2).toBe(0);
	});

	test('流す前の様子: 流路は一様な流れ、固体は 0', () => {
		const p = prepareCfd(mustParse('cylinder re=100 res=8'))!;
		const { info, snapshot } = p;
		for (let k = 0; k < info.nx * info.ny; k++) expect(snapshot.ux[k]).toBe(info.solid[k] === 1 ? 0 : 1);
		expect(prepareCfd(mustParse('cavity re=100 res=32'))!.snapshot.ux.every(v => v === 0)).toBe(true);
	});
});

describe('格子ボルツマン法の芯', () => {
	test('平衡分布の和は密度、1 次のモーメントは運動量', () => {
		let rho = 0; let jx = 0; let jy = 0;
		for (let i = 0; i < 9; i++) {
			const f = equilibrium(i, 1.02, 0.07, -0.03);
			rho += f; jx += DIR_X[i] * f; jy += DIR_Y[i] * f;
		}
		expect(rho).toBeCloseTo(1.02, 12);
		expect(jx).toBeCloseTo(0.07, 12);
		expect(jy).toBeCloseTo(-0.03, 12);
		expect(WEIGHT.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 14);
		for (let i = 0; i < 9; i++) expect([DIR_X[OPP[i]], DIR_Y[OPP[i]]]).toEqual([0 - DIR_X[i] + 0, 0 - DIR_Y[i] + 0]);
	});

	test('物体の無い流路の一様な流れは、そのまま保たれ、力は 0', () => {
		const nx = 40; const ny = 20;
		const s = createLbm({ nx, ny, nu: 0.05, U: 0.1, mode: 'channel', solid: new Uint8Array(nx * ny), q: null });
		let last = { uMax: 0, rhoDev: 0, fx: 0, fy: 0 };
		for (let k = 0; k < 200; k++) last = s.advance();
		expect(last.fx).toBe(0);
		expect(last.fy).toBe(0);
		expect(last.rhoDev).toBeLessThan(1e-12);
		const { ux, uy } = s.velocity(10);
		for (let k = 0; k < nx * ny; k++) {
			expect(ux[k]).toBeCloseTo(1, 10);
			expect(uy[k]).toBeCloseTo(0, 10);
		}
	});

	test('止まった流体の中の固体には力がかからない（運動量交換法）', () => {
		const nx = 30; const ny = 30;
		const solid = new Uint8Array(nx * ny);
		for (let y = 12; y < 18; y++) for (let x = 12; x < 18; x++) solid[y * nx + x] = 1;
		const s = createLbm({ nx, ny, nu: 0.1, U: 0, mode: 'cavity', solid, q: null });
		for (let k = 0; k < 50; k++) {
			const r = s.advance();
			expect(Math.abs(r.fx)).toBeLessThan(1e-14);
			expect(Math.abs(r.fy)).toBeLessThan(1e-14);
		}
	});

	test('キャビティ Re 100 の中心線は Ghia らの表（二次）と 0.02 以内（一辺 64 格子）', () => {
		const { result, info, last } = runToEnd('cavity re=100 res=64');
		expect(result).toBe('end');
		const err = ghiaError(100, cavityCenterline(info, last));
		// この格子では 0.005 ほど（2026-12-22 に確かめた）
		expect(err).not.toBeNull();
		expect(err!).toBeLessThan(0.02);
		expect(ghiaError(123, cavityCenterline(info, last))).toBeNull();
	}, 60_000);

	test('壁のある流路の円柱（Schäfer–Turek 2D-2 の形、直径 10 格子・Bouzidi の補間）', () => {
		const D = 10;
		const nx = 22 * D; const ny = 41;
		const solid = new Uint8Array(nx * ny);
		// 中心は入口から 0.2、下の壁から 0.2（流路の高さ 0.41・直径 0.1 の単位）。壁は格子の中間なので y の中心は 19.5
		const cx = 2 * D - 0.5; const cy = 2 * D - 0.5;
		const inside = (x: number, y: number) => (x - cx) ** 2 + (y - cy) ** 2 <= (D / 2) ** 2;
		for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) if (inside(x, y)) solid[y * nx + x] = 1;
		const q = wallFractions(nx, ny, solid, inside);
		const uMax = 0.1;
		const uMean = uMax * 2 / 3;
		const s = createLbm({ nx, ny, nu: uMean * D / 100, U: uMax, mode: 'channel', solid, q, walls: 'noslip', inlet: 'parabolic' });
		const perT = D / uMean;
		const h = emptyHistory();
		const steps = Math.round(120 * perT);
		for (let k = 1; k <= steps; k++) {
			const r = s.advance();
			if (k % 5 !== 0) continue;
			h.t.push(k / perT);
			h.cd.push(r.fx / (0.5 * uMean * uMean * D));
			h.cl.push(r.fy / (0.5 * uMean * uMean * D));
		}
		const st = strouhal(h, 0.6);
		expect(st).not.toBeNull();
		expect(st!.st).toBeGreaterThan(0.2950 * 0.95);
		expect(st!.st).toBeLessThan(0.3050 * 1.05);
		const cd = coefStats(h, 'cd', 0.6)!;
		const cl = coefStats(h, 'cl', 0.6)!;
		expect(cd.max).toBeGreaterThan(3.22 * 0.98);
		expect(cd.max).toBeLessThan(3.24 * 1.1);
		expect(cl.max).toBeGreaterThan(0.8);
		expect(cl.max).toBeLessThan(1.01 * 1.05);
	}, 120_000);

	test('円柱 Re 40 は渦が出ず、St は出さない（直径 8 格子）', () => {
		const { result, hist } = runToEnd('cylinder re=40 res=8 t=60');
		expect(result).toBe('end');
		expect(strouhal(hist)).toBeNull();
		const cl = coefStats(hist, 'cl')!;
		expect(Math.abs(cl.mean)).toBeLessThan(0.05);
	}, 60_000);

	test('円柱 Re 100 は渦が出て、St は閉塞のある流路の目安 0.16〜0.22（直径 8 格子）', () => {
		const { result, hist } = runToEnd('cylinder re=100 res=8');
		expect(result).toBe('end');
		const st = strouhal(hist);
		expect(st).not.toBeNull();
		expect(st!.st).toBeGreaterThan(0.16);
		expect(st!.st).toBeLessThan(0.22);
	}, 60_000);

	test('対称な翼は迎角 0 で揚力が 0、迎角を付けると正の揚力（翼弦 32 格子）', () => {
		const zero = runToEnd('naca 0012 aoa=0 re=200 res=32 t=10');
		expect(zero.result).toBe('end');
		expect(Math.abs(coefStats(zero.hist, 'cl')!.mean)).toBeLessThan(0.01);
		const five = runToEnd('naca 0012 aoa=5 re=200 res=32 t=10');
		expect(five.result).toBe('end');
		expect(coefStats(five.hist, 'cl')!.mean).toBeGreaterThan(0.1);
		expect(coefStats(five.hist, 'cd')!.mean).toBeGreaterThan(0);
	}, 60_000);

	test('壊れたら diverged で止まる', () => {
		// τ が 0.5 にとても近い粗い翼の大きい迎角（2026-12-22 に t* ≈ 6 で発散を確かめた）
		const run = createCfdRun(mustParse('naca 0012 aoa=15 re=2000 t=10'))!;
		let r = run.advance(1e9, () => 0);
		while (r === 'running') r = run.advance(1e9, () => 0);
		expect(r).toBe('diverged');
		// 止まったあとは進まない
		expect(run.advance(1e9, () => 0)).toBe('diverged');
	}, 60_000);

	test('時間の予算で途中で返す', () => {
		const run = createCfdRun(mustParse('cavity re=100 res=32'))!;
		let clock = 0;
		const r = run.advance(5, () => (clock += 1));
		expect(r).toBe('running');
		expect(run.snapshot().step).toBeGreaterThan(0);
		expect(run.snapshot().step).toBeLessThan(run.info.steps);
	});
});

describe('結果の読み方', () => {
	test('ストローハル数: 正弦の線から周期を読む', () => {
		const h = emptyHistory();
		for (let k = 0; k <= 2000; k++) {
			const t = k * 0.05;
			h.t.push(t); h.cd.push(1.3); h.cl.push(0.4 * Math.sin(2 * Math.PI * 0.2 * t) + 0.01);
		}
		const st = strouhal(h)!;
		expect(st.st).toBeCloseTo(0.2, 3);
		expect(st.amp).toBeCloseTo(0.4, 2);
		expect(coefStats(h, 'cd')!.mean).toBeCloseTo(1.3, 12);
		// 振れが小さければ null
		expect(strouhal({ t: h.t, cd: h.cd, cl: h.cl.map(v => v * 0.01) })).toBeNull();
	});

	test('記録は上限を超えた古いものから捨てる・CSV', () => {
		let h = emptyHistory();
		for (let k = 0; k < 25; k++) h = appendHistory(h, { t: Array.from({ length: 1000 }, (_, i) => k * 1000 + i), cd: new Array(1000).fill(1), cl: new Array(1000).fill(0) });
		expect(h.t.length).toBe(20_000);
		expect(h.t[0]).toBe(5000);
		expect(historyCsv({ t: [0.05], cd: [1.25], cl: [-0.5] })).toBe('t_star,cd,cl\n0.0500,1.25000,-0.500000\n');
	});

	test('渦度: 剛体の回転 u = (−y, x) は 2', () => {
		const info = prepareCfd(mustParse('cavity re=100 res=32'))!.info;
		const n = info.nx * info.ny;
		const ux = new Float32Array(n);
		const uy = new Float32Array(n);
		for (let y = 0; y < info.ny; y++) {
			for (let x = 0; x < info.nx; x++) {
				ux[y * info.nx + x] = -(y - 16) / info.L;
				uy[y * info.nx + x] = (x - 16) / info.L;
			}
		}
		const w = vorticity(info, { step: 0, t: 0, ux, uy, hist: emptyHistory(), rhoDev: 0 });
		for (let k = 0; k < n; k++) expect(w[k]).toBeCloseTo(2, 4);
	});
});

describe('描き方', () => {
	test('一様な流れの補間は [1, 0]、固体と外は null', () => {
		const { info, snapshot } = prepareCfd(mustParse('cylinder re=100 res=8'))!;
		expect(sample(info, snapshot, 10.3, 20.7)).toEqual([1, 0]);
		expect(sample(info, snapshot, -1, 5)).toBeNull();
		expect(sample(info, snapshot, 32, 32.5)).toBeNull();
	});

	test('流線と粒子は固体と領域の外に入らない', () => {
		const { info, last } = runToEnd('cylinder re=100 res=8 t=5');
		const inFluid = (x: number, y: number) => x >= 0 && x <= info.nx - 1 && y >= 0 && y <= info.ny - 1 && info.solid[Math.round(y) * info.nx + Math.round(x)] === 0;
		const lines = streamlines(info, last);
		expect(lines.length).toBeGreaterThan(0);
		for (const l of lines) for (let k = 0; k < l.length; k += 2) expect(inFluid(l[k], l[k + 1])).toBe(true);
		const p = createParticles(info, 200, 7);
		for (let f = 0; f < 300; f++) stepParticles(info, last, p, 0.5);
		for (let k = 0; k < p.count; k++) {
			expect(Number.isFinite(p.x[k])).toBe(true);
			expect(inFluid(p.x[k], p.y[k])).toBe(true);
		}
	}, 30_000);
});
