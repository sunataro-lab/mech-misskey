/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した機構の芯（mech.11: 板カム・2 リンクのアーム・遊星歯車）の試験

import { describe, expect, test } from 'vitest';
import { CAM_CURVES, CAM_SAMPLES, camMotion, parseCam, solveCam, unitCurve } from '@/utility/cam.js';
import { arm2Det, forwardArm2, inverseArm2, lerpPose, parseArm2 } from '@/utility/arm2.js';
import { outputMember, parsePlanet, planetChecks, planetRatio, planetSpeeds, planetTable } from '@/utility/planet.js';
import { ARGS_MAX_LENGTH } from '@/utility/mech-args.js';
import { MFM_CATALOG, builderForm, exampleBody } from '@/utility/mech-mfm-catalog.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const close = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol;

describe('板カム', () => {
	test('正規化した曲線は両端で 0 と 1、真ん中で 1/2', () => {
		for (const c of CAM_CURVES) {
			expect(close(unitCurve(c, 0).s, 0)).toBe(true);
			expect(close(unitCurve(c, 1).s, 1)).toBe(true);
			expect(close(unitCurve(c, 0.5).s, 0.5)).toBe(true);
		}
	});

	test('速度と加速度の最大（教科書の値）', () => {
		// 単弦運動 π/2、サイクロイド 2、5 次多項式 15/8。加速度はそれぞれ π²/2、2π、10/√3
		const peak = (c: typeof CAM_CURVES[number], k: 'v' | 'a') => {
			let m = 0;
			for (let i = 0; i <= 2000; i++) m = Math.max(m, Math.abs(unitCurve(c, i / 2000)[k]));
			return m;
		};
		expect(close(peak('harmonic', 'v'), Math.PI / 2, 1e-6)).toBe(true);
		expect(close(peak('cycloid', 'v'), 2, 1e-6)).toBe(true);
		expect(close(peak('poly5', 'v'), 15 / 8, 1e-6)).toBe(true);
		expect(close(peak('harmonic', 'a'), Math.PI ** 2 / 2, 1e-6)).toBe(true);
		expect(close(peak('cycloid', 'a'), 2 * Math.PI, 1e-6)).toBe(true);
		expect(close(peak('poly5', 'a'), 10 / Math.sqrt(3), 1e-3)).toBe(true);
	});

	test('数値の微分と合う', () => {
		for (const c of CAM_CURVES) {
			for (const u of [0.1, 0.37, 0.8]) {
				const d = 1e-6;
				const ds = (unitCurve(c, u + d).s - unitCurve(c, u - d).s) / (2 * d);
				expect(close(ds, unitCurve(c, u).v, 1e-5)).toBe(true);
				if (c !== 'uniform') {
					const dv = (unitCurve(c, u + d).v - unitCurve(c, u - d).v) / (2 * d);
					expect(close(dv, unitCurve(c, u).a, 1e-4)).toBe(true);
				}
			}
		}
	});

	test('区間のつなぎ目で変位が続き、サイクロイドと 5 次多項式は速度も続く', () => {
		const c = parseCam('cycloid h=20 rise=100 top=50 fall=140 rb=40 rr=10')!;
		for (const curve of ['cycloid', 'poly5'] as const) {
			const cc = { ...c, curve };
			for (const deg of [0, 100, 150, 290]) {
				const a = camMotion(cc, (deg - 1e-7) * Math.PI / 180);
				const b = camMotion(cc, (deg + 1e-7) * Math.PI / 180);
				expect(close(a.s, b.s, 1e-5)).toBe(true);
				expect(close(a.v, b.v, 1e-4)).toBe(true);
			}
		}
		// 上で止まる間は h、下で止まる間は 0
		expect(close(camMotion(c, 120 * Math.PI / 180).s, 20)).toBe(true);
		expect(close(camMotion(c, 320 * Math.PI / 180).s, 0)).toBe(true);
	});

	test('リフトが 0 に近いとピッチ曲線は円、カムの面は基礎円', () => {
		const r = solveCam(parseCam('h=1e-9 rb=40 rr=10')!);
		expect(r.points.length).toBe(CAM_SAMPLES);
		expect(close(r.rhoMin!, 50, 1e-4)).toBe(true);
		for (const p of r.points) {
			expect(close(Math.hypot(...p.pitch), 50, 1e-6)).toBe(true);
			expect(close(Math.hypot(...p.surface), 40, 1e-6)).toBe(true);
		}
		expect(r.undercut).toBe(false);
	});

	test('偏心なしの圧力角は atan(v/(rb + rr + s))', () => {
		const c = parseCam('harmonic h=20 rise=120 top=60 fall=120 rb=40 rr=10')!;
		const r = solveCam(c);
		for (const i of [30, 60, 90]) {
			const p = r.points[i];
			expect(close(p.phi, Math.atan(p.v / (50 + p.s)) * 180 / Math.PI, 1e-9)).toBe(true);
		}
		// 上がる途中の圧力角は正、戻る途中は負
		expect(r.points[60].phi).toBeGreaterThan(0);
		expect(r.points[2 * 240 + 60 - 120].phi).toBeLessThan(0);
	});

	test('小さい基礎円と大きいローラーでアンダーカット、等速度は加速度が無限大の印', () => {
		expect(solveCam(parseCam('cycloid h=40 rise=40 top=0 fall=40 rb=15 rr=12')!).undercut).toBe(true);
		expect(solveCam(parseCam('uniform h=20')!).infiniteAccel).toBe(true);
		expect(solveCam(parseCam('poly5 h=20')!).infiniteAccel).toBe(false);
	});

	test('輪郭は交差せず、どの角度のローラーにも食い込まない', () => {
		const side = (a: number[], b: number[], q: number[]) => (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);
		for (const src of [
			'cycloid', 'harmonic', 'poly5', 'uniform',
			'uniform h=20 rise=60 top=60 fall=60 rb=15 rr=10 rpm=300',
			'uniform h=20 rise=61.3 top=0 fall=70.7 rb=15 rr=10',
			'uniform h=20 rise=180 top=0 fall=180 rb=15 rr=10 e=5',
			'uniform h=20 rise=60 top=60 fall=60 rb=15 rr=0',
			'cycloid h=40 rise=40 top=0 fall=40 rb=15 rr=12',
		]) {
			const c = parseCam(src)!;
			const r = solveCam(c);
			const o = r.outline;
			const n = o.length;
			expect(n).toBeGreaterThan(600);
			let crossings = 0;
			for (let i = 0; i < n; i++) {
				for (let j = i + 2; j < n; j++) {
					if (i === 0 && j === n - 1) continue;
					const [a, b, p, q] = [o[i], o[(i + 1) % n], o[j], o[(j + 1) % n]];
					if (side(a, b, p) * side(a, b, q) < -1e-12 && side(p, q, a) * side(p, q, b) < -1e-12) crossings++;
				}
			}
			expect(crossings, src).toBe(0);
			const gap = Math.min(...o.map(s => Math.min(...r.points.map(p => Math.hypot(s[0] - p.pitch[0], s[1] - p.pitch[1])))));
			expect(gap, src).toBeGreaterThan(c.rr * 0.995 - 1e-9);
		}
	});

	test('削られる所が無ければ、輪郭はカムの面の点のまま', () => {
		const r = solveCam(parseCam('cycloid')!);
		expect(r.outline).toEqual(r.points.map(p => p.surface));
	});

	test('等速度の凸の角はアンダーカットになる（とがり従節ではならない）', () => {
		const r = solveCam(parseCam('uniform h=20 rise=60 top=60 fall=60 rb=15 rr=10')!);
		expect(r.undercut).toBe(true);
		expect(r.rhoMin).toBe(0);
		expect(solveCam(parseCam('uniform rr=0')!).undercut).toBe(false);
	});

	test('解けない入力は null（原文のまま出す）', () => {
		expect(parseCam('')).not.toBeNull();
		expect(parseCam('spiral h=20')).toBeNull();
		expect(parseCam('cycloid harmonic')).toBeNull();
		expect(parseCam('rise=200 top=100 fall=100')).toBeNull();
		expect(parseCam('rb=40 rr=10 e=50')).toBeNull();
		expect(parseCam('h=0')).toBeNull();
		expect(parseCam('h=20 h=30')).toBeNull();
		expect(parseCam('rpm=0')).toBeNull();
		expect(parseCam('rpm=abc')).toBeNull();
		expect(parseCam('k=1')).toBeNull();
		expect(parseCam(`h=20 ${'x'.repeat(ARGS_MAX_LENGTH)}`)).toBeNull();
	});
});

describe('2 リンクのアーム', () => {
	test('逆運動学の 2 つの解は、順運動学で目標に戻る', () => {
		for (const [L1, L2, x, y] of [[1, 0.8, 1.2, 0.6], [2, 1, -1.5, 0.4], [1, 1, 0.3, -1.2], [0.5, 2, -1.8, -0.2]]) {
			const s = inverseArm2(L1, L2, x, y);
			expect(s.kind).toBe('two');
			if (s.kind !== 'two') continue;
			for (const p of [s.a, s.b]) {
				const t = forwardArm2(L1, L2, p).tip;
				expect(close(t[0], x, 1e-9) && close(t[1], y, 1e-9)).toBe(true);
			}
			expect(s.a.t2).toBeGreaterThan(0);
			expect(s.b.t2).toBeLessThan(0);
		}
	});

	test('届かない点・根元・境界', () => {
		const far = inverseArm2(1, 0.8, 3, 0);
		expect(far.kind).toBe('out');
		if (far.kind === 'out') expect(far.tooFar).toBe(true);
		const near = inverseArm2(1, 0.5, 0.2, 0);
		expect(near.kind).toBe('out');
		if (near.kind === 'out') expect(near.tooFar).toBe(false);
		expect(inverseArm2(1, 1, 0, 0).kind).toBe('origin');
		const edge = inverseArm2(1, 0.8, 0, 1.8);
		expect(edge.kind).toBe('edge');
		expect(close(arm2Det(1, 0.8, edge.a), 0, 1e-6)).toBe(true);
		const t = forwardArm2(1, 0.8, edge.a).tip;
		expect(close(t[0], 0, 1e-6) && close(t[1], 1.8, 1e-6)).toBe(true);
		// 丸めで acos の中身が 1 を少し越えても NaN にならない
		const s = inverseArm2(0.1, 0.2, 0.30000000000000004, 0);
		expect(Number.isFinite(s.a.t1) && Number.isFinite(s.a.t2)).toBe(true);
	});

	test('補間は近い回り方で、端で目標の姿勢', () => {
		const p = lerpPose({ t1: 3, t2: 0 }, { t1: -3, t2: 1 }, 0.5);
		expect(Math.abs(Math.cos(p.t1) - Math.cos(Math.PI))).toBeLessThan(0.02);
		const q = lerpPose({ t1: 0.2, t2: 0.4 }, { t1: 1, t2: -1 }, 1);
		expect(close(q.t1, 1) && close(q.t2, -1)).toBe(true);
	});

	test('解けない入力は null', () => {
		expect(parseArm2('')).not.toBeNull();
		expect(parseArm2('L1=0')).toBeNull();
		expect(parseArm2('L1=-1')).toBeNull();
		expect(parseArm2('L1=1 L2=0.0001')).toBeNull();
		expect(parseArm2('L1=1 L1=2')).toBeNull();
		expect(parseArm2('x=1 word')).toBeNull();
		expect(parseArm2('z=1')).toBeNull();
	});
});

describe('遊星歯車', () => {
	test('内歯車を固定し太陽歯車から入れると 1 + Zr/Zs で減速する', () => {
		const sp = planetSpeeds(24, 72, 24, 'ring', 'sun', 1000);
		expect(close(1000 / sp.carrier, 1 + 72 / 24)).toBe(true);
		expect(sp.ring).toBe(0);
		// 遊星歯車はキャリアに対して −(Zs/Zp)(ns − nc)、内歯車にも (Zr/Zp)(nr − nc) で合う
		expect(close(sp.planetRel, -(24 / 24) * (1000 - 250))).toBe(true);
		expect(close(sp.planetRel, (72 / 24) * (0 - 250))).toBe(true);
	});

	test('キャリアを固定すると −Zr/Zs（向きが逆）', () => {
		expect(close(1 / planetRatio(30, 90, 'carrier', 'sun'), -3)).toBe(true);
		expect(close(1 / planetRatio(30, 90, 'carrier', 'ring'), -1 / 3)).toBe(true);
	});

	test('回転数 0 でも速度比は出る（n に依らない）', () => {
		const p = parsePlanet('Zs=24 Zr=72 fix=ring in=sun n=0')!;
		expect(p.n).toBe(0);
		expect(close(1 / planetRatio(p.Zs, p.Zr, p.fix, p.inp), 4)).toBe(true);
	});

	test('6 通りの組み合わせは、逆の組と逆数になる', () => {
		const rows = planetTable(20, 80);
		expect(rows.length).toBe(6);
		for (const r of rows) {
			const back = rows.find(x => x.fix === r.fix && x.inp === r.out)!;
			expect(close(r.ratio * back.ratio, 1)).toBe(true);
			expect(r.out).toBe(outputMember(r.fix, r.inp));
		}
	});

	test('同軸・組立・隣接の条件', () => {
		expect(planetChecks(24, 72, 24, 3)).toEqual({ coaxial: true, assembly: true, adjacency: true });
		// (24 + 72)/5 は整数でない
		expect(planetChecks(24, 72, 24, 5).assembly).toBe(false);
		// 遊星歯車 6 個は隣どうしが当たる: (24 + 24) sin 30° = 24 < 26
		expect(planetChecks(24, 72, 24, 6).adjacency).toBe(false);
		expect(planetChecks(24, 70, 24, 3).coaxial).toBe(false);
		expect(planetChecks(24, 72, 24, 1).adjacency).toBe(true);
	});

	test('Zp を書かなければ (Zr − Zs)/2、解けない入力は null', () => {
		expect(parsePlanet('Zs=20 Zr=80')!.Zp).toBe(30);
		expect(parsePlanet('Zs=20 Zr=81')).toBeNull();
		expect(parsePlanet('Zs=20 Zr=81 Zp=30')!.Zp).toBe(30);
		expect(parsePlanet('Zs=24.5')).toBeNull();
		expect(parsePlanet('Zs=80 Zr=40')).toBeNull();
		expect(parsePlanet('fix=sun in=sun')).toBeNull();
		expect(parsePlanet('fix=planet')).toBeNull();
		expect(parsePlanet('N=0')).toBeNull();
		expect(parsePlanet('N=13')).toBeNull();
		expect(parsePlanet('Zp=2')).toBeNull();
		expect(parsePlanet('Zp=1e1')).toBeNull();
		expect(parsePlanet('n=1e6')).toBeNull();
		expect(parsePlanet('Zs=24 Zs=30')).toBeNull();
	});
});

describe('工房の見本と上限', () => {
	test('見本はそれぞれの読み取りで読め、上限の表に入っている', () => {
		const parsers: Record<string, (s: string) => unknown> = { cam: parseCam, arm2: parseArm2, planet: parsePlanet };
		for (const [name, parse] of Object.entries(parsers)) {
			const e = MFM_CATALOG.find(x => x.name === name)!;
			expect(e.field).toBe('mechanism');
			expect(parse(exampleBody(e)!)).not.toBeNull();
		}
		expect(builderForm(MFM_CATALOG.find(x => x.name === 'cam')!)).not.toBeNull();
		expect(builderForm(MFM_CATALOG.find(x => x.name === 'arm2')!)).not.toBeNull();
		// fix= と in= が数でないので、組み立て器は使わない
		expect(builderForm(MFM_CATALOG.find(x => x.name === 'planet')!)).toBeNull();
		const src = readFileSync(resolve(import.meta.dirname, '../../../frontend-shared/js/mfm-extra.ts'), 'utf-8');
		const limit = (name: string) => Number(new RegExp(`\\n\\t${name}: (\\d+),`).exec(src)?.[1]);
		expect(limit('cam')).toBe(4);
		expect(limit('arm2')).toBe(4);
		expect(limit('planet')).toBe(8);
	});
});
