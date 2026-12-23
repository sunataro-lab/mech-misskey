/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey の橋を架けるゲーム（mech.9）の計算の試験。
// 静定のトラスの手計算、座屈の式、道路の曲げ、動く荷重の山、ケーブルの外し・戻し、組み方の確かめ、端末に残す形、上限、見本の解

import { describe, expect, test } from 'vitest';
import {
	BRIDGE_COLLAPSE_DISP, BRIDGE_LIMITS, BRIDGE_MATERIALS, BRIDGE_NODE_COST, BRIDGE_SF, BRIDGE_STEEL,
	boxSection, bridgeFromSave, bridgeToSave, checkDesign, compressionCapacity, designCost, emptyDesign, pipeSection, runBridge, segmentCrossesZone,
	simpleBeamMaxMoment, tensionCapacity,
} from '@/utility/bridge.js';
import type { BridgeDesign, BridgeMaterialKey, BridgePuzzle } from '@/utility/bridge.js';
import { BRIDGE_PUZZLES, BRIDGE_VEHICLES, bridgePuzzleIndexOf, bridgeStar } from '@/utility/bridge-puzzles.js';

type Seg = [number, number, number, number, BridgeMaterialKey];

/** 部材を両端の座標で並べた形から、節点の番号の形にする（支点が先頭） */
function build(p: BridgePuzzle, segs: readonly Seg[]): BridgeDesign {
	const nodes: [number, number][] = p.anchors.map(a => [a[0], a[1]]);
	const idx = (x: number, y: number): number => {
		let i = nodes.findIndex(n => n[0] === x && n[1] === y);
		if (i < 0) {
			nodes.push([x, y]);
			i = nodes.length - 1;
		}
		return i;
	};
	return { nodes, members: segs.map(s => ({ a: idx(s[0], s[1]), b: idx(s[2], s[3]), mat: s[4] })) };
}

function solve(p: BridgePuzzle, segs: readonly Seg[]) {
	const r = runBridge(p, build(p, segs));
	if (!r.ok) throw new Error(JSON.stringify(r.problems));
	return r.result;
}

function puzzle(over: Partial<BridgePuzzle> = {}): BridgePuzzle {
	return { key: 't', anchors: [[0, 0], [8, 0]], area: { x0: 0, x1: 8, y0: -6, y1: 6 }, zones: [], vehicle: { axles: [0], loads: [50] }, par: 0, ...over };
}

const weight = (mat: BridgeMaterialKey, L: number): number => BRIDGE_STEEL.gamma * BRIDGE_MATERIALS[mat].A * L;

/** 見本の解（費用が目安以下で合格する組み方。試験だけに置き、画面には出さない） */
const REFERENCES: Record<string, Seg[]> = {
	first: [
		[0, 0, 6, 0, 'road'],
	],
	truss: [
		[0, 0, 6, 0, 'road'], [6, 0, 12, 0, 'road'], [6, 0, 6, -1, 'thin'], [0, 0, 6, -1, 'cable'], [6, -1, 12, 0, 'cable'],
	],
	long: [
		[0, 0, 4, 0, 'road'], [0, 0, 2, -3, 'cable'], [2, -3, 4, 0, 'thick'], [2, -3, 6, -3, 'cable'], [4, 0, 8, 0, 'road'], [4, 0, 6, -3, 'thin'],
		[6, -3, 8, 0, 'thick'], [6, -3, 10, -3, 'thick'], [8, 0, 12, 0, 'road'], [8, 0, 10, -3, 'thin'], [10, -3, 12, 0, 'thin'], [10, -3, 14, -3, 'thick'],
		[12, 0, 16, 0, 'road'], [12, 0, 14, -3, 'thin'], [14, -3, 16, 0, 'thin'], [14, -3, 18, -3, 'thick'], [16, 0, 20, 0, 'road'], [16, 0, 18, -3, 'thin'],
		[18, -3, 20, 0, 'thin'], [18, -3, 22, -3, 'cable'], [20, 0, 24, 0, 'road'], [20, 0, 22, -3, 'thick'], [22, -3, 24, 0, 'cable'],
	],
	island: [
		[0, 0, 4, 0, 'road'], [0, 0, 2, 2, 'thin'], [2, 2, 4, 0, 'cable'], [2, 2, 6, 2, 'thick'], [4, 0, 8, 0, 'road'], [4, 0, 6, 2, 'thin'],
		[6, 2, 8, 0, 'thin'], [6, 2, 10, 2, 'thick'], [8, 0, 12, 0, 'road'], [8, 0, 10, 2, 'cable'], [10, 2, 12, 0, 'thin'], [18, 0, 22, 0, 'road'],
		[18, 0, 20, 2, 'thin'], [20, 2, 22, 0, 'cable'], [20, 2, 24, 2, 'thick'], [22, 0, 26, 0, 'road'], [22, 0, 24, 2, 'thin'], [24, 2, 26, 0, 'thin'],
		[24, 2, 28, 2, 'thick'], [26, 0, 30, 0, 'road'], [26, 0, 28, 2, 'cable'], [28, 2, 30, 0, 'thin'], [12, 0, 15, 0, 'road'], [15, 0, 18, 0, 'road'],
		[15, -4, 12, 0, 'thick'], [15, -4, 15, 0, 'thick'], [15, -4, 18, 0, 'thick'],
	],
	ship: [
		[0, 0, 4, 0, 'road'], [4, 0, 8, 0, 'road'], [8, 0, 12, 0, 'road'], [12, 0, 16, 0, 'road'], [16, 0, 20, 0, 'road'], [4, 3, 8, 3, 'thick'],
		[8, 3, 12, 3, 'thick'], [12, 3, 16, 3, 'thick'], [0, 0, 4, 3, 'thick'], [20, 0, 16, 3, 'thick'], [4, 0, 4, 3, 'cable'], [8, 0, 8, 3, 'thin'],
		[12, 0, 12, 3, 'thin'], [16, 0, 16, 3, 'cable'], [4, 3, 8, 0, 'thin'], [8, 3, 12, 0, 'thin'], [12, 0, 16, 3, 'thin'],
	],
	low: [
		[0, 0, 4, 0, 'road'], [0, 0, 2, -3, 'cable'], [2, -3, 4, 0, 'thick'], [2, -3, 6, -3, 'cable'], [4, 0, 8, 0, 'road'], [4, 0, 6, -3, 'cable'],
		[6, -3, 8, 0, 'thin'], [6, -3, 10, -3, 'cable'], [8, 0, 12, 0, 'road'], [8, 0, 10, -3, 'thin'], [10, -3, 12, 0, 'thin'], [10, -3, 14, -3, 'cable'],
		[12, 0, 16, 0, 'road'], [12, 0, 14, -3, 'thin'], [14, -3, 16, 0, 'cable'], [14, -3, 18, -3, 'cable'], [16, 0, 20, 0, 'road'],
		[16, 0, 18, -3, 'thick'], [18, -3, 20, 0, 'cable'], [0, -5, 2, -3, 'thin'], [20, -5, 18, -3, 'thin'],
	],
	cable: [
		[0, 0, 4, 0, 'road'], [4, 0, 8, 0, 'road'], [8, 0, 12, 0, 'road'], [12, 0, 15, 0, 'road'], [15, 0, 18, 0, 'road'], [18, 0, 22, 0, 'road'],
		[22, 0, 26, 0, 'road'], [26, 0, 30, 0, 'road'], [0, 8, 4, 0, 'cable'], [0, 8, 8, 0, 'cable'], [0, 8, 12, 0, 'cable'], [30, 8, 18, 0, 'cable'],
		[30, 8, 22, 0, 'cable'], [30, 8, 26, 0, 'cable'], [0, 8, 15, 3, 'cable'], [30, 8, 15, 3, 'cable'], [15, 3, 15, 0, 'cable'],
	],
	// 鋼管を STK400（235 N/mm²）にしたので組み直した。費用の目安は変えていない
	heavy: [
		[0, 0, 2, 0, 'road'], [2, 0, 4, 0, 'road'], [4, 0, 6, 0, 'road'], [6, 0, 8, 0, 'road'], [8, 0, 10, 0, 'road'], [10, 0, 12, 0, 'road'],
		[12, 0, 14, 0, 'road'], [14, 0, 16, 0, 'road'], [3, 2, 5, 2, 'thick'], [5, 2, 5, 3, 'cable'], [5, 3, 6, 4, 'thick'], [6, 4, 10, 3, 'thick'],
		[10, 3, 11, 3, 'thick'], [11, 3, 14, 2, 'thick'], [0, 0, 3, 2, 'thick'], [16, 0, 14, 2, 'thick'], [2, 0, 3, 2, 'cable'], [6, 0, 5, 3, 'cable'],
		[8, 0, 6, 4, 'cable'], [10, 0, 10, 3, 'thin'], [12, 0, 11, 3, 'thin'], [14, 0, 14, 2, 'cable'], [3, 2, 4, 0, 'thin'], [5, 3, 8, 0, 'thick'],
		[8, 0, 10, 3, 'thin'], [10, 0, 11, 3, 'thin'], [12, 0, 14, 2, 'thin'], [10, 3, 5, 2, 'thick'], [5, 3, 4, 0, 'thin'], [5, 3, 0, 0, 'thick'],
	],
	convoy: [
		[0, 0, 4, 0, 'road'], [0, 0, 2, -3, 'cable'], [2, -3, 4, 0, 'thick'], [2, -3, 6, -3, 'cable'], [4, 0, 8, 0, 'road'], [4, 0, 6, -3, 'thin'],
		[6, -3, 8, 0, 'thin'], [6, -3, 10, -3, 'thick'], [8, 0, 12, 0, 'road'], [8, 0, 10, -3, 'thin'], [10, -3, 12, 0, 'thin'], [10, -3, 14, -3, 'thick'],
		[12, 0, 16, 0, 'road'], [12, 0, 14, -3, 'thin'], [14, -3, 16, 0, 'thin'], [14, -3, 18, -3, 'cable'], [16, 0, 20, 0, 'road'],
		[16, 0, 18, -3, 'thick'], [18, -3, 20, 0, 'cable'],
	],
	cheap: [
		[0, 0, 4, 0, 'road'], [0, 0, 2, -4, 'cable'], [2, -4, 4, 0, 'thick'], [2, -4, 6, -4, 'cable'], [4, 0, 8, 0, 'road'], [4, 0, 6, -4, 'cable'],
		[6, -4, 8, 0, 'thick'], [6, -4, 10, -4, 'thick'], [8, 0, 12, 0, 'road'], [8, 0, 10, -4, 'thin'], [10, -4, 12, 0, 'thick'], [10, -4, 14, -4, 'thick'],
		[12, 0, 16, 0, 'road'], [12, 0, 14, -4, 'thin'], [14, -4, 16, 0, 'thin'], [14, -4, 18, -4, 'thick'], [16, 0, 20, 0, 'road'], [16, 0, 18, -4, 'thin'],
		[18, -4, 20, 0, 'thin'], [18, -4, 22, -4, 'thick'], [20, 0, 24, 0, 'road'], [20, 0, 22, -4, 'thick'], [22, -4, 24, 0, 'thin'],
		[22, -4, 26, -4, 'thick'], [24, 0, 28, 0, 'road'], [24, 0, 26, -4, 'thick'], [26, -4, 28, 0, 'thin'], [26, -4, 30, -4, 'cable'],
		[28, 0, 32, 0, 'road'], [28, 0, 30, -4, 'thick'], [30, -4, 32, 0, 'cable'],
	],
};

describe('問題の並び', () => {
	test('10 問で、鍵が重ならず、支点は格子の上、道路の両端は y = 0', () => {
		expect(BRIDGE_PUZZLES.length).toBe(10);
		expect(new Set(BRIDGE_PUZZLES.map(p => p.key)).size).toBe(10);
		for (const p of BRIDGE_PUZZLES) {
			expect(p.anchors[0][1]).toBe(0);
			expect(p.anchors[1][1]).toBe(0);
			expect(p.anchors[0][0]).toBeLessThan(p.anchors[1][0]);
			for (const a of p.anchors) {
				expect(Number.isInteger(a[0]) && Number.isInteger(a[1])).toBe(true);
				expect(p.zones.some(z => a[0] > z.x0 && a[0] < z.x1 && a[1] > z.y0 && a[1] < z.y1)).toBe(false);
			}
			expect(p.vehicle.axles.length).toBe(p.vehicle.loads.length);
		}
	});

	test('見本の解は合格し、費用は目安以下で、目安との差は 1 未満', () => {
		for (const p of BRIDGE_PUZZLES) {
			const res = solve(p, REFERENCES[p.key]);
			expect(res.failure, p.key).toBeNull();
			expect(res.pass, p.key).toBe(true);
			expect(res.cost, p.key).toBeLessThanOrEqual(p.par);
			expect(p.par - res.cost, p.key).toBeLessThan(1);
			expect(bridgeStar(p, res.pass, res.cost)).toBe(true);
			expect(bridgeStar(p, res.pass, p.par + 1)).toBe(false);
			expect(bridgeStar(p, false, res.cost)).toBe(false);
		}
	});

	test('鍵から番号を引く（知らない鍵は 0）', () => {
		expect(bridgePuzzleIndexOf('cable')).toBe(BRIDGE_PUZZLES.findIndex(p => p.key === 'cable'));
		expect(bridgePuzzleIndexOf('nope')).toBe(0);
		expect(bridgePuzzleIndexOf(undefined)).toBe(0);
	});

	test('道路だけ（費用は 1 m あたりの値 × 長さ）', () => {
		const p = BRIDGE_PUZZLES[0];
		const res = solve(p, [[0, 0, 6, 0, 'road']]);
		expect(res.cost).toBeCloseTo(6 * BRIDGE_MATERIALS.road.costPerM, 9);
	});
});

describe('断面と強さ', () => {
	test('鋼管と箱の断面', () => {
		const thin = pipeSection(101.6, 3.2);
		expect(thin.A * 1e6).toBeCloseTo(989.2, 0);
		expect(thin.I * 1e12 / 1e6).toBeCloseTo(1.199, 2);
		const thick = pipeSection(165.2, 4.5);
		expect(thick.A * 1e6).toBeCloseTo(2272, 0);
		expect(thick.I * 1e12 / 1e6).toBeCloseTo(7.34, 1);
		const box = boxSection(300, 200, 9);
		expect(box.A * 1e6).toBeCloseTo(8676, 0);
		expect(box.Zstrong * 1e9 / 1e5).toBeCloseTo(7.325, 2);
	});

	test('座屈: 長い太い鋼管はオイラー、短い細い鋼管はジョンソンの放物線', () => {
		const { E } = BRIDGE_STEEL;
		const fy = BRIDGE_MATERIALS.thin.fy;
		const lc = Math.PI * Math.sqrt(2 * E / fy);
		const thick = BRIDGE_MATERIALS.thick;
		const lam = 8 / Math.sqrt(thick.I / thick.A);
		expect(lam).toBeGreaterThan(lc);
		expect(compressionCapacity(thick, 8)).toBeCloseTo(Math.PI ** 2 * E / lam ** 2 * thick.A, 6);
		// 手計算: I = π(165.2⁴ − 156.2⁴)/64 = 7.339×10⁶ mm⁴、π²EI/L² = π² × 200 GPa × I / (8 m)² ≈ 226 kN
		expect(compressionCapacity(thick, 8)).toBeCloseTo(226, 0);
		const thin = BRIDGE_MATERIALS.thin;
		const lam2 = 2 / Math.sqrt(thin.I / thin.A);
		expect(lam2).toBeLessThan(lc);
		expect(compressionCapacity(thin, 2)).toBeCloseTo((fy - fy ** 2 / (4 * Math.PI ** 2 * E) * lam2 ** 2) * thin.A, 6);
		// λc で 2 つの式がつながる（σ = σy / 2）
		const Lc = lc * Math.sqrt(thin.I / thin.A);
		expect(compressionCapacity(thin, Lc * (1 - 1e-9)) / thin.A).toBeCloseTo(fy / 2, 3);
		expect(compressionCapacity(thin, Lc * (1 + 1e-9)) / thin.A).toBeCloseTo(fy / 2, 3);
		expect(compressionCapacity(BRIDGE_MATERIALS.cable, 3)).toBe(0);
		expect(tensionCapacity(thin)).toBeCloseTo(fy * thin.A, 9);
		// ケーブルは丸鋼なら径約 39 mm なので 235 N/mm²: 235 × 1,200 = 282 kN
		expect(tensionCapacity(BRIDGE_MATERIALS.cable)).toBeCloseTo(282, 6);
		expect(Math.sqrt(4 * BRIDGE_MATERIALS.cable.A / Math.PI) * 1e3).toBeGreaterThan(16);
		expect(Math.sqrt(4 * BRIDGE_MATERIALS.cable.A / Math.PI) * 1e3).toBeLessThanOrEqual(40);
	});

	test('単純ばりの曲げモーメントの最大', () => {
		expect(simpleBeamMaxMoment(4, [{ a: 2, P: 10 }], 0)).toBeCloseTo(10, 12);
		expect(simpleBeamMaxMoment(4, [], 3)).toBeCloseTo(3 * 16 / 8, 12);
		expect(simpleBeamMaxMoment(4, [{ a: 1, P: 8 }], 0)).toBeCloseTo(8 * 1 * 3 / 4, 12);
		// 点の荷重と一様な荷重: せん断が 0 になる所が点の荷重の外にある
		const w = 5;
		const best = Array.from({ length: 4001 }, (_, i) => i / 1000).reduce((m, x) => {
			const RA = w * 4 / 2 + 1 * 3.5 / 4;
			const M = RA * x - w * x * x / 2 - (x > 0.5 ? 1 * (x - 0.5) : 0);
			return Math.max(m, M);
		}, 0);
		expect(simpleBeamMaxMoment(4, [{ a: 0.5, P: 1 }], w)).toBeCloseTo(best, 5);
		// 端の上の荷重は曲げを生まない
		expect(simpleBeamMaxMoment(4, [{ a: 0, P: 50 }, { a: 4, P: 50 }], 0)).toBe(0);
	});
});

describe('手計算と比べる', () => {
	// 道路 A(0,0)–C(4,0)–B(8,0) と、C の下の束 C–D(4,−3)、D から両端への斜めの材（どれも細い鋼管）
	const king: Seg[] = [[0, 0, 4, 0, 'road'], [4, 0, 8, 0, 'road'], [4, 0, 4, -3, 'thin'], [0, 0, 4, -3, 'thin'], [4, -3, 8, 0, 'thin']];
	const P = 50;
	const wC = weight('road', 4) + weight('thin', 3) / 2;
	const wD = weight('thin', 3) / 2 + weight('thin', 5);

	test('束と斜めの材の軸力、道路の曲げ（車軸 1 つ、50 kN）', () => {
		const res = solve(puzzle(), king);
		expect(res.failure).toBeNull();
		// 束: 車軸が C の真上の時の圧縮 = P + C の自重の分
		expect(res.members[2].nMin).toBeCloseTo(-(P + wC), 6);
		expect(res.members[2].at).toBeCloseTo(4, 9);
		expect(res.members[2].govern).toBe('compression');
		expect(res.members[2].use).toBeCloseTo(BRIDGE_SF * (P + wC) / compressionCapacity(BRIDGE_MATERIALS.thin, 3), 6);
		// 斜めの材: 2T·(3/5) = 束の力 + D の自重の分
		expect(res.members[3].nMax).toBeCloseTo((P + wC + wD) * 5 / 6, 6);
		expect(res.members[4].nMax).toBeCloseTo((P + wC + wD) * 5 / 6, 6);
		// 道路: 両端が動かない向きでは軸力 0。曲げは 4 m の真ん中に車軸がある時 PL/4 + wL²/8
		expect(Math.abs(res.members[0].nMax) + Math.abs(res.members[0].nMin)).toBeLessThan(1e-6);
		const w = BRIDGE_STEEL.gamma * BRIDGE_MATERIALS.road.A;
		expect(res.members[0].mMax).toBeCloseTo(P * 4 / 4 + w * 16 / 8, 6);
		expect(res.members[0].govern).toBe('bending');
		expect(res.members[0].use).toBeCloseTo(BRIDGE_SF * res.members[0].mMax / (BRIDGE_MATERIALS.road.fy * BRIDGE_MATERIALS.road.Z), 9);
		expect(res.pass).toBe(true);
	});

	test('トラック: 束の圧縮の山は、重い後ろの車軸（100 kN）が C の真上に来た時', () => {
		const res = solve(puzzle({ vehicle: BRIDGE_VEHICLES.truck }), king);
		expect(res.members[2].nMin).toBeCloseTo(-(100 + wC), 6);
		expect(res.members[2].at).toBeCloseTo(8, 9);
	});

	test('車なし（自重だけ）も調べる: 道路から離れた材は、車が来ても力が変わらない', () => {
		const segs: Seg[] = [[0, 0, 8, 0, 'road'], [0, 0, 4, -3, 'thin'], [4, -3, 8, 0, 'thin']];
		const res = solve(puzzle(), segs);
		expect(res.members[1].at).toBeNull();
		expect(res.members[1].nMax).toBeCloseTo(weight('thin', 5) * 5 / 6, 6);
		expect(res.positions).toBeGreaterThan(1);
	});

	test('安全率で使用率が増える', () => {
		const p = puzzle({ vehicle: { axles: [0], loads: [1] } });
		const res = solve(p, [[0, 0, 4, 0, 'road'], [4, 0, 8, 0, 'road'], [4, 0, 4, -3, 'thin'], [0, 0, 4, -3, 'cable'], [4, -3, 8, 0, 'cable']]);
		const N = res.members[3].nMax;
		expect(res.members[3].use).toBeCloseTo(BRIDGE_SF * N / tensionCapacity(BRIDGE_MATERIALS.cable), 9);
		expect(BRIDGE_SF).toBe(1.5);
	});
});

describe('ケーブル', () => {
	test('X の筋かいのケーブルは、荷重の位置で張る側が入れ替わり、縮む側は力 0', () => {
		const p = puzzle({ anchors: [[0, 0], [12, 0]], area: { x0: 0, x1: 12, y0: -6, y1: 6 }, vehicle: { axles: [0], loads: [30] } });
		const segs: Seg[] = [
			[0, 0, 4, 0, 'road'], [4, 0, 8, 0, 'road'], [8, 0, 12, 0, 'road'], [0, 0, 4, 3, 'thick'], [4, 3, 8, 3, 'thick'], [8, 3, 12, 0, 'thick'],
			[4, 0, 4, 3, 'thin'], [8, 0, 8, 3, 'thin'], [4, 3, 8, 0, 'cable'], [4, 0, 8, 3, 'cable'],
		];
		const res = solve(p, segs);
		expect(res.failure).toBeNull();
		expect(res.members[8].nMin).toBe(0);
		expect(res.members[9].nMin).toBe(0);
		expect(res.members[8].nMax).toBeGreaterThan(1);
		expect(res.members[9].nMax).toBeGreaterThan(1);
		expect(res.factorizations).toBeGreaterThan(1);
	});

	test('下から押すケーブルは外れ、上のケーブルだけで持つ', () => {
		const p = puzzle({ anchors: [[0, 0], [8, 0], [0, 4], [8, 4], [4, -3]] });
		const segs: Seg[] = [[0, 0, 4, 0, 'road'], [4, 0, 8, 0, 'road'], [0, 4, 4, 0, 'cable'], [8, 4, 4, 0, 'cable'], [4, 0, 4, -3, 'cable']];
		const res = solve(p, segs);
		expect(res.failure).toBeNull();
		expect(res.members[4].nMax).toBe(0);
		expect(res.members[4].nMin).toBe(0);
		// 車軸が C の真上: 2T·(4/√32) = P + C の自重の分
		const wC = weight('road', 4) + weight('cable', 4 * Math.SQRT2) / 2 * 2 + weight('cable', 3) / 2;
		// 外したケーブルに残す小さな剛さの分（10⁻⁶ 程度）だけずれる
		expect(res.members[2].nMax).toBeCloseTo((50 + wC) / 2 / (4 / Math.sqrt(32)), 3);
	});

	test('下のケーブルだけで支えた所は崩れる（どの節点か分かる）', () => {
		const p = puzzle({ anchors: [[0, 0], [8, 0], [4, -3]] });
		const res = solve(p, [[0, 0, 4, 0, 'road'], [4, 0, 8, 0, 'road'], [4, 0, 4, -3, 'cable']]);
		expect(res.pass).toBe(false);
		expect(res.failure).toEqual({ kind: 'unstable', node: 3, at: null });
		expect(BRIDGE_COLLAPSE_DISP).toBe(1);
	});

	test('力が 0 のケーブル（2 つの支点の間）は使用率 0 で、丸めの誤差で崩れたことにしない', () => {
		// 2026.12.0-mech.2 の全体の審査で足した（再審査の軽微）。両端が動かないケーブルは伸びも縮みもせず、力は 0
		const p = puzzle({ anchors: [[0, 0], [8, 0], [0, 4], [8, 4]] });
		const king: Seg[] = [[0, 0, 4, 0, 'road'], [4, 0, 8, 0, 'road'], [4, 0, 4, -3, 'thin'], [0, 0, 4, -3, 'thin'], [4, -3, 8, 0, 'thin']];
		const base = solve(p, king);
		const res = solve(p, [...king, [0, 4, 8, 4, 'cable']]);
		expect(res.failure).toBeNull();
		expect(res.pass).toBe(true);
		const c = res.members[5];
		expect(Math.abs(c.nMax)).toBeLessThan(1e-9);
		expect(Math.abs(c.nMin)).toBeLessThan(1e-9);
		expect(Number.isFinite(c.use)).toBe(true);
		expect(c.use).toBeLessThan(1e-9);
		// ほかの部材の力は、ケーブルの無いときと同じ（自重の分だけ。ケーブルは支点にしかつながらない）
		for (let e = 0; e < king.length; e++) {
			expect(res.members[e].nMax).toBeCloseTo(base.members[e].nMax, 6);
			expect(res.members[e].nMin).toBeCloseTo(base.members[e].nMin, 6);
		}
	});

	test('鋼管だけでも支えの無い節点は崩れる', () => {
		const res = solve(puzzle(), [[0, 0, 4, 0, 'road'], [4, 0, 8, 0, 'road']]);
		expect(res.failure).toEqual({ kind: 'unstable', node: 2, at: null });
	});
});

describe('組み方の確かめ', () => {
	const p = puzzle({ zones: [{ x0: 2, x1: 6, y0: -6, y1: -1 }] });
	const kinds = (d: BridgeDesign): string[] => {
		const c = checkDesign(p, d);
		return c.ok ? [] : c.problems.map(q => q.kind);
	};
	const base = (): BridgeDesign => build(p, [[0, 0, 4, 0, 'road'], [4, 0, 8, 0, 'road'], [0, 0, 4, 3, 'thin'], [4, 3, 8, 0, 'thin'], [4, 0, 4, 3, 'thin']]);

	test('正しい組み方は通り、道路の並びを返す', () => {
		const c = checkDesign(p, base());
		expect(c.ok && c.road).toEqual([0, 2, 1]);
	});

	test('禁止の所: 中の節点と、中を通る材は止め、ふちに沿う材は通す', () => {
		const d = base();
		d.nodes.push([4, -3]);
		expect(kinds(d)).toContain('nodeInZone');
		const d2 = base();
		d2.nodes.push([4, -1]);
		d2.members.push({ a: 0, b: d2.nodes.length - 1, mat: 'thin' });
		expect(kinds(d2)).toEqual([]);
		const d3 = base();
		d3.nodes.push([7, -3]);
		d3.members.push({ a: 0, b: d3.nodes.length - 1, mat: 'thick' });
		expect(kinds(d3)).toContain('memberInZone');
		expect(segmentCrossesZone([0, 0], [8, 0], { x0: 2, x1: 6, y0: 0, y1: 3 })).toBe(false);
		expect(segmentCrossesZone([0, 1], [8, 1], { x0: 2, x1: 6, y0: 0, y1: 3 })).toBe(true);
		expect(segmentCrossesZone([0, 3], [2, 0], { x0: 2, x1: 6, y0: 0, y1: 3 })).toBe(false);
	});

	test('節点: 格子の外、範囲の外、重なり、支点の付け替え', () => {
		const d = base();
		d.nodes[3] = [4.5, 3];
		expect(kinds(d)).toContain('nodeOffGrid');
		const d2 = base();
		d2.nodes[3] = [4, 7];
		expect(kinds(d2)).toContain('nodeOutside');
		const d3 = base();
		d3.nodes.push([4, 3]);
		expect(kinds(d3)).toContain('duplicateNode');
		const d4 = base();
		d4.nodes[1] = [9, 0];
		expect(kinds(d4)).toEqual(['anchors']);
		const d5 = base();
		d5.nodes[3] = [Number.NaN, 3];
		expect(kinds(d5)).toContain('nodeOffGrid');
	});

	test('部材: 番号、種類、重なり、長さ', () => {
		const d = base();
		d.members.push({ a: 0, b: 99, mat: 'thin' });
		expect(kinds(d)).toContain('badIndex');
		const d2 = base();
		d2.members.push({ a: 0, b: 0, mat: 'thin' });
		expect(kinds(d2)).toContain('badIndex');
		const d3 = base();
		d3.members.push({ a: 3, b: 0, mat: 'thin' });
		expect(kinds(d3)).toContain('duplicateMember');
		const d4 = base();
		d4.members.push({ a: 0, b: 1, mat: 'thin' });
		expect(kinds(d4)).toContain('tooLong');
		const d5 = base();
		d5.members[2] = { a: 0, b: 3, mat: 'steel' as BridgeMaterialKey };
		expect(kinds(d5)).toContain('badMaterial');
	});

	test('道路: 無い、とぎれる、枝分かれ、逆向き、急な坂', () => {
		expect(kinds(build(p, [[0, 0, 4, 3, 'thin'], [4, 3, 8, 0, 'thin']]))).toEqual(['noRoad']);
		expect(kinds(build(p, [[0, 0, 4, 0, 'road'], [4, 0, 4, 3, 'thin'], [4, 3, 8, 0, 'thin']]))).toEqual(['roadBroken']);
		expect(kinds(build(p, [[0, 0, 4, 0, 'road'], [4, 0, 8, 0, 'road'], [4, 0, 4, 3, 'road']]))).toContain('roadBranch');
		expect(kinds(build(p, [[0, 0, 3, 0, 'road'], [3, 0, 2, 1, 'road'], [2, 1, 8, 0, 'road']]))).toEqual(['roadBackward']);
		// 勾配 0.2 までは通す（幅 10 m の問題で 5 m 進んで 1 m 上がる）
		const p10 = puzzle({ anchors: [[0, 0], [10, 0]], area: { x0: 0, x1: 10, y0: -6, y1: 6 } });
		const c10 = checkDesign(p10, build(p10, [[0, 0, 5, 1, 'road'], [5, 1, 10, 0, 'road']]));
		expect(c10.ok).toBe(true);
		expect(kinds(build(p, [[0, 0, 4, 1, 'road'], [4, 1, 8, 0, 'road']]))).toEqual(['roadSlope']);
		// 道路が 2 本の道に分かれる（1 本は使われない）
		expect(kinds(build(p, [[0, 0, 4, 0, 'road'], [4, 0, 8, 0, 'road'], [1, 3, 2, 3, 'road']]))).toEqual(['roadBroken']);
	});

	test('上限を超える入力は解かない', () => {
		const d = emptyDesign(p);
		for (let i = 0; i < BRIDGE_LIMITS.nodes; i++) d.nodes.push([i % 8, 4 + Math.floor(i / 8)]);
		expect(kinds(d)).toEqual(['tooManyNodes']);
		const d2 = base();
		for (let i = 0; i < BRIDGE_LIMITS.members; i++) d2.members.push({ a: 0, b: 2, mat: 'road' });
		expect(kinds(d2)).toEqual(['tooManyMembers']);
	});

	test('費用: 材につながった節点だけ数え、支点は数えない', () => {
		const d = base();
		d.nodes.push([1, 5]);
		const L = 5;
		expect(designCost(p, d)).toBeCloseTo(8 * BRIDGE_MATERIALS.road.costPerM + (2 * L + 3) * BRIDGE_MATERIALS.thin.costPerM + 2 * BRIDGE_NODE_COST, 9);
	});
});

describe('端末に残す形', () => {
	const p = BRIDGE_PUZZLES[1];
	const d = build(p, REFERENCES[p.key]);

	test('書いて読むと同じ', () => {
		expect(bridgeFromSave(p, bridgeToSave(d))).toEqual(d);
		expect(bridgeFromSave(p, bridgeToSave(emptyDesign(p)))).toEqual(emptyDesign(p));
	});

	test('壊れた値・知らない版・別の問題の支点・大きすぎるものは読まない', () => {
		expect(bridgeFromSave(p, null)).toBeNull();
		expect(bridgeFromSave(p, '{')).toBeNull();
		expect(bridgeFromSave(p, 'null')).toBeNull();
		expect(bridgeFromSave(p, '[]')).toBeNull();
		const o = JSON.parse(bridgeToSave(d));
		expect(bridgeFromSave(p, JSON.stringify({ ...o, version: 2 }))).toBeNull();
		expect(bridgeFromSave(BRIDGE_PUZZLES[2], bridgeToSave(d))).toBeNull();
		expect(bridgeFromSave(p, JSON.stringify({ ...o, members: [[0, 99, 'road']] }))).toBeNull();
		expect(bridgeFromSave(p, JSON.stringify({ ...o, members: [[0, 1, 'gold']] }))).toBeNull();
		expect(bridgeFromSave(p, JSON.stringify({ ...o, nodes: [...o.nodes, ['x', 1]] }))).toBeNull();
		expect(bridgeFromSave(p, JSON.stringify({ ...o, nodes: [...o.nodes, [1e400, 1]] }))).toBeNull();
		expect(bridgeFromSave(p, JSON.stringify({ ...o, nodes: Array.from({ length: BRIDGE_LIMITS.nodes + 1 }, () => [0, 0]) }))).toBeNull();
		expect(bridgeFromSave(p, 'x'.repeat(20000))).toBeNull();
	});
});

describe('重い入力', () => {
	test('ケーブルの X の筋かいが張る側を何度も入れ替える 36 m のトラスと 4 軸の車列でも、上限の中で数秒以内に解ける', () => {
		const p: BridgePuzzle = {
			key: 'w', anchors: [[0, 0], [36, 0]], area: { x0: 0, x1: 36, y0: -6, y1: 6 }, zones: [], vehicle: BRIDGE_VEHICLES.convoy, par: 0,
		};
		const segs: Seg[] = [];
		for (let i = 0; i < 9; i++) {
			const x = 4 * i;
			segs.push(
				[x, 0, x + 2, 0, 'road'], [x + 2, 0, x + 4, 0, 'road'], [x, 3, x + 4, 3, 'thick'],
				[x, 0, x + 4, 3, 'cable'], [x, 3, x + 4, 0, 'cable'], [x + 2, 0, x, 3, 'cable'], [x + 2, 0, x + 4, 3, 'cable'],
			);
		}
		for (let i = 0; i <= 9; i++) segs.push([4 * i, 0, 4 * i, 3, 'thick']);
		const d = build(p, segs);
		expect(d.members.length).toBeGreaterThan(70);
		const t0 = performance.now();
		const r = runBridge(p, d);
		const ms = performance.now() - t0;
		expect(r.ok).toBe(true);
		if (r.ok) {
			expect(r.result.failure).toBeNull();
			expect(r.result.positions).toBeLessThanOrEqual(BRIDGE_LIMITS.positions);
			expect(r.result.factorizations).toBeGreaterThan(10);
			expect(r.result.factorizations).toBeLessThanOrEqual(BRIDGE_LIMITS.factorizations);
		}
		expect(ms).toBeLessThan(5000);
	});

	test('分解の回数が上限を超えたら、解くのをやめる', () => {
		const p: BridgePuzzle = {
			key: 'w', anchors: [[0, 0], [36, 0]], area: { x0: 0, x1: 36, y0: -6, y1: 6 }, zones: [], vehicle: BRIDGE_VEHICLES.convoy, par: 0,
		};
		const segs: Seg[] = [];
		for (let i = 0; i < 9; i++) {
			const x = 4 * i;
			segs.push(
				[x, 0, x + 2, 0, 'road'], [x + 2, 0, x + 4, 0, 'road'], [x, 3, x + 4, 3, 'thick'],
				[x, 0, x + 4, 3, 'cable'], [x, 3, x + 4, 0, 'cable'], [x + 2, 0, x, 3, 'cable'], [x + 2, 0, x + 4, 3, 'cable'],
			);
		}
		for (let i = 0; i <= 9; i++) segs.push([4 * i, 0, 4 * i, 3, 'thick']);
		const limits = BRIDGE_LIMITS as { factorizations: number };
		const keep = limits.factorizations;
		limits.factorizations = 5;
		try {
			const r = runBridge(p, build(p, segs));
			expect(r.ok && r.result.failure).toEqual({ kind: 'tooHeavy' });
			expect(r.ok && r.result.pass).toBe(false);
		} finally {
			limits.factorizations = keep;
		}
	});

	// ケーブルの多い X の筋かいの形（上の 2 つと同じ）
	function cableTruss(): { p: BridgePuzzle; d: BridgeDesign } {
		const p: BridgePuzzle = {
			key: 'w', anchors: [[0, 0], [36, 0]], area: { x0: 0, x1: 36, y0: -6, y1: 6 }, zones: [], vehicle: BRIDGE_VEHICLES.convoy, par: 0,
		};
		const segs: Seg[] = [];
		for (let i = 0; i < 9; i++) {
			const x = 4 * i;
			segs.push(
				[x, 0, x + 2, 0, 'road'], [x + 2, 0, x + 4, 0, 'road'], [x, 3, x + 4, 3, 'thick'],
				[x, 0, x + 4, 3, 'cable'], [x, 3, x + 4, 0, 'cable'], [x + 2, 0, x, 3, 'cable'], [x + 2, 0, x + 4, 3, 'cable'],
			);
		}
		for (let i = 0; i <= 9; i++) segs.push([4 * i, 0, 4 * i, 3, 'thick']);
		return { p, d: build(p, segs) };
	}

	test('解き直しの回数の合計にも上限があり、超えたら解くのをやめる', () => {
		const { p, d } = cableTruss();
		const r0 = runBridge(p, d);
		expect(r0.ok && r0.result.failure).toBeNull();
		if (r0.ok) {
			expect(r0.result.solves).toBeGreaterThan(r0.result.positions);
			expect(r0.result.solves).toBeLessThanOrEqual(BRIDGE_LIMITS.solves);
		}
		const limits = BRIDGE_LIMITS as { solves: number };
		const keep = limits.solves;
		limits.solves = 50;
		try {
			const r = runBridge(p, d);
			expect(r.ok && r.result.failure).toEqual({ kind: 'tooHeavy' });
			expect(r.ok && r.result.pass).toBe(false);
		} finally {
			limits.solves = keep;
		}
	});

	test('ケーブルの外し・戻しが回数のうちに決まらなければ、「張り方が決まらない」で止める', () => {
		const { p, d } = cableTruss();
		const nCable = d.members.filter(m => m.mat === 'cable').length;
		const limits = BRIDGE_LIMITS as { cableExtra: number };
		const keep = limits.cableExtra;
		// 1 つの位置で外し・戻しを 1 回もできないようにする
		limits.cableExtra = -2 * nCable;
		try {
			const r = runBridge(p, d);
			expect(r.ok && r.result.failure).toEqual({ kind: 'undetermined', at: null });
			expect(r.ok && r.result.pass).toBe(false);
		} finally {
			limits.cableExtra = keep;
		}
	});
});
