/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 渦パネル法を、輪郭の点から解く形に分けた分の試験。NACA の値が分ける前と 1 ビットも変わらないことと、解析解（円柱）との一致

import { describe, expect, test } from 'vitest';
import type { Point } from '@/utility/naca4.js';
import { naca4Params } from '@/utility/naca4.js';
import {
	attachedDrag, panelNodes, simpleAero, simpleAeroOf, solveAirfoil, solveNodes, stallAngle, surfaceAt, trySolveAirfoil, trySolveNodes,
} from '@/utility/panel.js';

const DEG = Math.PI / 180;

/** 分ける前の panel.ts を流して控えた値 */
const BEFORE: Record<string, number[]> = {
	'2412': [-0.03748031414364753, -0.1479876747371893, 1.0624375920489753, 1.173341028925596, 0.13936311916882038, 0.7325017940332856, -0.06160049451132523, 0.7410874889223265, 0.28623399732707, 0.969287655366923, 0.013916148470773654, 1.000774763882555, 0.3572123903134607, -1.5656123976849088, 0.23395555688102193],
	'2421': [-0.03852078972738648, -0.14277443589132885, 0.995606443494243, 1.2461912939465623, 0.11950427841669312, 0.7896348853237934, -0.06903479921793562, 0.8006179432028375, 0.3141592653589793, 1.0425082192560977, 0.01689458709773216, 1.162702994446357, 0.3572123903134607, -2.2232785012347067, 0.04774373835241955],
	'4415': [-0.075382692393569, -0.1413764295576357, 1.0607455745248149, 1.2729743220744338, 0.16083726303523146, 1.0139439767514327, -0.11961422790534881, 1.0268243378283295, 0.3141592653589793, 1.2553296957690345, 0.019606821160636615, 1.0680837424855965, 0.3572123903134607, -1.8784463708774044, 0.035228486146099934],
	'6409': [-0.11041569930376566, -0.1391868239522046, 1.0920961960924145, 1.2975675456070639, 0.2041632242697337, 1.2056475768592443, -0.16861834110265295, 1.2192871108183316, 0.3141592653589793, 1.4360026120962626, 0.022296828015578314, 0.9951168066141591, 0.3572123903134607, -1.5552693608648602, 0.025150902278759928],
	'0012': [6.570842943115628e-16, -0.1528726089980603, 1.0407481217275492, 1.099997113020532, 0.10938823055261593, 0.4767885298826323, -0.00644585343838253, 0.4823724094702039, 0.25132741228718347, 0.7142117016794997, 0.010480786838527413, 0.9217644183706921, 0.3572123903134607, -1.0141908561312605, 0.23395555688102193],
	'0006': [2.971062446831113e-16, -0.156204391396239, 1.0447336757803634, 1.0506062204529336, 0.12312963004815923, 0.4553055870155436, -0.003326102014273102, 0.4601235237330263, 0.1780235837034216, 0.6817840525132142, 0.00891863595409073, 0.736931833438097, 0.3572123903134607, -0.6830121936404616, 0.23395555688102193],
};

describe('NACA の結果は、分ける前と同じ', () => {
	test.each(Object.keys(BEFORE))('%s', (code) => {
		const s = solveAirfoil(naca4Params(code)!);
		const r = surfaceAt(s, 4 * DEG);
		const a = simpleAero(s, 6 * DEG);
		const b = simpleAero(s, 25 * DEG);
		const n = simpleAero(s, -20 * DEG);
		const now = [
			s.alphaZeroLift, s.gammaCos[7], s.gammaSin[44], s.vtCos[60], s.vtSin[3], r.cl, r.cm, r.clCirculation, stallAngle(s.params),
			a.cl, a.cd, b.cl, b.cd, n.cl, n.cd,
		];
		now.forEach((v, i) => expect(v, `${code} [${i}]`).toBe(BEFORE[code][i]));
	});

	test('パネルの数を変えたときも同じ', () => {
		const s = solveAirfoil(naca4Params('2412')!, 40);
		expect([s.alphaZeroLift, s.gammaCos[3], surfaceAt(s, 0.1).cl]).toEqual([-0.03740908359162379, -0.14511250113404278, 0.9248676717444633]);
	});

	test('番号から解いても、輪郭の点から解いても同じ', () => {
		const params = naca4Params('2412')!;
		const { params: got, ...rest } = solveAirfoil(params);
		expect(got).toEqual(params);
		expect(rest).toEqual(solveNodes(panelNodes(params)));
		expect(trySolveAirfoil(params)).toEqual({ params, ...rest });
		expect(simpleAeroOf(rest, { t: 0.12, m: 0.02 }, 0.1)).toEqual(simpleAero({ params, ...rest }, 0.1));
	});
});

describe('輪郭の点から解く', () => {
	/** 直径 1 の円。後ろの端 (1, 0) から下を回る */
	const circle = (n: number): Point[] => Array.from({ length: n + 1 }, (_, i): Point => {
		if (i === 0 || i === n) return [1, 0];
		const a = -2 * Math.PI * i / n;
		return [0.5 + 0.5 * Math.cos(a), 0.5 * Math.sin(a)];
	});

	test('円柱: 迎角 0 で揚力 0、圧力係数は 1 − 4 sin²θ に近く、パネルを倍にするとずれは半分以下になる', () => {
		const worst = (n: number) => {
			const s = solveNodes(circle(n));
			const r = surfaceAt(s, 0);
			expect(r.cl).toBeCloseTo(0, 9);
			return Math.max(...s.mid.map(([x, y], i) => Math.abs(r.cp[i] - (1 - 4 * (y / Math.hypot(x - 0.5, y)) ** 2))));
		};
		expect(worst(80)).toBeLessThan(0.1);
		expect(worst(160)).toBeLessThan(worst(80) / 2 + 1e-3);
	});

	test('円柱: 後ろの端で流れが離れる条件では、揚力係数は 4π sin α（循環 4πRV sin α、R = 1/2）', () => {
		const s = solveNodes(circle(80));
		for (const a of [3, 10]) expect(surfaceAt(s, a * DEG).clCirculation / (4 * Math.PI * Math.sin(a * DEG))).toBeCloseTo(1, 1);
	});

	test('自分と交わる輪郭と、値が有限でない輪郭は null', () => {
		const nodes = panelNodes(naca4Params('0012')!);
		expect(trySolveNodes(nodes)).not.toBeNull();
		// 上面と下面を前半だけ入れ替えて、8 の字にする
		expect(trySolveNodes(nodes.map(([x, y]): Point => [x, x < 0.5 ? -y : y]))).toBeNull();
		expect(trySolveNodes(nodes.map(([x, y]): Point => [x, y * NaN]))).toBeNull();
	});

	test('翼型の抗力の目安は Cd0 + k Cl²（Cd0 = 0.004 + 0.02 t、k = 0.008）', () => {
		expect(attachedDrag({ t: 0.12, m: 0 }, 0)).toBeCloseTo(0.0064, 12);
		expect(attachedDrag({ t: 0.1, m: 0.02 }, 0.5)).toBeCloseTo(0.008, 12);
	});
});
