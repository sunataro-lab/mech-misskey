/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// mech.11 の総点検で直した重さと守りの試験（Mech-Misskey で追加）。utility だけを読み込む

import { describe, expect, test } from 'vitest';
import { naca4Params } from '@/utility/naca4.js';
import { fillFlowField, flowField, solveAirfoil, startFlowField, velocityBasis } from '@/utility/panel.js';
import type { AirfoilSolution } from '@/utility/panel.js';
import { WindtunnelFlow } from '@/utility/windtunnel.js';
import { buildMesh, holeTooSmall, MeshError } from '@/utility/cae-mesh.js';
import { presetModel } from '@/utility/cae-presets.js';
import { runCae } from '@/utility/cae-run.js';
import { emptyDoc, solveSandbox } from '@/utility/gear-sandbox.js';

// 前の形（三角関数をその場で出す影響係数）。前もって出す形と同じ値になるかを比べる
function velocityBasisOld(sol: AirfoilSolution, x: number, y: number) {
	let uc = 1; let vc = 0; let us = 0; let vs = 1;
	for (let j = 0; j < sol.mid.length; j++) {
		const [xj, yj] = sol.nodes[j];
		const thetaJ = sol.theta[j];
		const sj = sol.len[j];
		const dx = x - xj;
		const dy = y - yj;
		const a = -dx * Math.cos(thetaJ) - dy * Math.sin(thetaJ);
		const b = dx * dx + dy * dy;
		const c = Math.sin(-thetaJ);
		const d = Math.cos(-thetaJ);
		const ee = dx * Math.sin(thetaJ) - dy * Math.cos(thetaJ);
		const f = Math.log(1 + sj * (sj + 2 * a) / b);
		const g = Math.atan2(ee * sj, b + a * sj);
		const p = dx * Math.sin(-2 * thetaJ) + dy * Math.cos(-2 * thetaJ);
		const q = dx * Math.cos(-2 * thetaJ) - dy * Math.sin(-2 * thetaJ);
		const cn2 = d + 0.5 * q * f / sj - (a * c + d * ee) * g / sj;
		const cn1 = 0.5 * d * f + c * g - cn2;
		const ct2 = c + 0.5 * p * f / sj + (a * d - c * ee) * g / sj;
		const ct1 = 0.5 * c * f - d * g - ct2;
		if (!Number.isFinite(cn1 + cn2 + ct1 + ct2)) continue;
		uc += ct1 * sol.gammaCos[j] + ct2 * sol.gammaCos[j + 1];
		vc += cn1 * sol.gammaCos[j] + cn2 * sol.gammaCos[j + 1];
		us += ct1 * sol.gammaSin[j] + ct2 * sol.gammaSin[j + 1];
		vs += cn1 * sol.gammaSin[j] + cn2 * sol.gammaSin[j + 1];
	}
	return { uc, vc, us, vs };
}

describe('風洞: 三角関数を前もって出す・格子を少しずつ作る', () => {
	const sol = solveAirfoil(naca4Params('2412')!);
	test('前の形と同じ速さ', () => {
		for (const [x, y] of [[-0.5, 0.2], [0.3, 0.1], [0.5, -0.08], [1.2, 0], [1.01, 0.002], [0.25, 0.4]]) {
			const a = velocityBasis(sol, x, y);
			const b = velocityBasisOld(sol, x, y);
			for (const k of ['uc', 'vc', 'us', 'vs'] as const) expect(a[k]).toBeCloseTo(b[k], 10);
		}
	});
	test('少しずつ作った格子は一度に作った格子と同じ', () => {
		const whole = flowField(sol, -1, 2, -1, 1, 0.05);
		const bd = startFlowField(sol, -1, 2, -1, 1, 0.05);
		let calls = 0;
		// 時計を 1 行ごとに 10 ms 進める（1 回に 1 行ずつ）
		let clock = 0;
		const now = () => (clock += 10);
		while (!fillFlowField(bd, 5, now)) calls++;
		expect(calls).toBeGreaterThan(10);
		expect(Array.from(bd.field.uc)).toEqual(Array.from(whole.uc));
		expect(Array.from(bd.field.inside)).toEqual(Array.from(whole.inside));
	});
	test('できるまでは格子なしで速さを出し、できたら ready', () => {
		const f = new WindtunnelFlow(sol);
		expect(f.ready).toBe(false);
		const v0 = f.velocity(0.07, [-0.6, 0.3]);
		f.prepare();
		expect(f.ready).toBe(true);
		const v1 = f.velocity(0.07, [-0.6, 0.3]);
		expect(v0).not.toBeNull();
		expect(v1![0]).toBeCloseTo(v0![0], 2);
		expect(v1![1]).toBeCloseTo(v0![1], 2);
	});
});

describe('CAE: 小さい穴と点の探し方', () => {
	test('要素に比べて小さい穴は解かずに holeSmall', () => {
		const m = presetModel('plate-hole', { w: 200, h: 100, r: 0.01 }, 10e3)!;
		expect(m).not.toBeNull();
		const t0 = Date.now();
		expect(() => buildMesh(m)).toThrow(MeshError);
		expect(Date.now() - t0).toBeLessThan(2000);
		const r = runCae({ model: m, analysis: 'static' } as Parameters<typeof runCae>[0]);
		expect(r.ok).toBe(false);
		if (!r.ok) expect(r.code).toBe('holeSmall');
	});
	test('既定の穴あき板は今までどおり', () => {
		const m = presetModel('plate-hole', { w: 200, h: 100, r: 10 }, 10e3)!;
		expect(holeTooSmall(m, 11)).toBe(false);
		const mesh = buildMesh(m);
		expect(mesh.corners).toBeGreaterThan(100);
	});
	test('細かい穴でもメッシュを細かくすれば解ける', () => {
		const m = { ...presetModel('plate-hole', { w: 200, h: 100, r: 1 }, 10e3)!, meshSize: 8 };
		expect(holeTooSmall(m, 8)).toBe(false);
		const t0 = Date.now();
		const mesh = buildMesh(m, { maxNodes: 6000 });
		expect(mesh.corners).toBeGreaterThan(100);
		expect(Date.now() - t0).toBeLessThan(5000);
	});
});

describe('流れ: 流線の点の上限', () => {
	test('渦と湧き出しをいっぱいに置いても点は上限まで', async () => {
		const { parseFlow, streamlines, thinStreamlines, STREAMLINE_MAX_POINTS } = await import('@/utility/fluid.js');
		const f = parseFlow('U=1 source=0,0,1;2,0,1;-2,0,1;0,2,1 vortex=1,1,2;-1,1,2;1,-1,2;-1,-1,-2');
		expect(f).not.toBeNull();
		const lines = streamlines(f!);
		const total = lines.reduce((n, l) => n + l.length, 0);
		// 線ごとに端を 1 点残すぶんだけ上限を超えうる
		expect(total).toBeLessThanOrEqual(STREAMLINE_MAX_POINTS + lines.length);
		// 間引きそのもの: 端は残り、近すぎる点は捨てる
		const line: [number, number][] = Array.from({ length: 1001 }, (_, i) => [i / 1000, 0]);
		const [t] = thinStreamlines([line], 0.01, 10000);
		expect(t[0]).toEqual([0, 0]);
		expect(t[t.length - 1]).toEqual([1, 0]);
		expect(t.length).toBeLessThan(110);
		const many = thinStreamlines([line, line, line], 0, 900);
		expect(many.reduce((n, l) => n + l.length, 0)).toBeLessThanOrEqual(900 + 3);
	});
});

describe('歯車の砂場の原因探し', () => {
	test('上限いっぱいの格子で、食い違う 2 つのモーターをすぐ見つける', () => {
		const d = emptyDoc();
		for (let r = 0; r < 6; r++) {
			for (let c = 0; c < 10; c++) {
				const i = r * 10 + c;
				const motor = i === 0 ? { rpm: 100, torque: 1 } : i === 59 ? { rpm: 37, torque: 1 } : null;
				d.shafts.push({ id: `s${i}`, x: c * 40, y: r * 40, mount: null, motor, brake: false, output: false });
				for (let l = 0; l < 2; l++) d.parts.push({ id: `g${i}_${l}`, kind: 'gear', shaft: `s${i}`, layer: l, z: 20, m: 2 });
			}
		}
		const t0 = performance.now();
		const sol = solveSandbox(d);
		expect(performance.now() - t0).toBeLessThan(2000);
		expect(sol.jammed).toBe(true);
		expect(sol.culprits.shafts.sort()).toEqual(['s0', 's59']);
	});
});
