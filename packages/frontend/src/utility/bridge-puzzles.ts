/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 橋を架けるゲーム（/mech-bridge?puzzle=…。Mech-Misskey で追加。mech.9）の 10 問。
// 計算は bridge.ts。合格は、車なし（自重だけ）と車のすべての位置で、どの部材も安全率をかけた使用率が 1 以下で、崩れないこと。
// 費用が目安（見本の解の費用。試験で見本が合格し、目安以下であることを確かめる）以下なら ★

import type { BridgePuzzle, BridgeVehicle } from '@/utility/bridge.js';

/** 車: 乗用車・トラック・重い車（3 軸）・2 台の列（トラック 2 台が 8 m 空けて同じ向きに進む） */
export const BRIDGE_VEHICLES = {
	car: { axles: [0, 2.5], loads: [8, 8] },
	truck: { axles: [0, 4], loads: [40, 100] },
	heavy: { axles: [0, 3.5, 4.8], loads: [60, 120, 120] },
	convoy: { axles: [0, 4, 12, 16], loads: [40, 100, 40, 100] },
} as const satisfies Record<string, BridgeVehicle>;

export type BridgeVehicleKey = keyof typeof BRIDGE_VEHICLES;

type PuzzleDef = Omit<BridgePuzzle, 'vehicle'> & { vehicleKey: BridgeVehicleKey };

const DEFS: PuzzleDef[] = [
	// 道路 1 本で渡れる
	{ key: 'first', anchors: [[0, 0], [6, 0]], area: { x0: 0, x1: 6, y0: -4, y1: 4 }, zones: [], vehicleKey: 'car', par: 150 },
	// 道路の長さの上限（8 m）より広いので、真ん中を支える
	{ key: 'truss', anchors: [[0, 0], [12, 0]], area: { x0: 0, x1: 12, y0: -6, y1: 6 }, zones: [], vehicleKey: 'car', par: 393 },
	// トラックで道路の曲げが効く
	{ key: 'long', anchors: [[0, 0], [24, 0]], area: { x0: 0, x1: 24, y0: -6, y1: 6 }, zones: [], vehicleKey: 'truck', par: 1455 },
	// 真ん中の島に支点がある。島の両側の川の中には入れない
	{
		key: 'island', anchors: [[0, 0], [30, 0], [15, -4]], area: { x0: 0, x1: 30, y0: -8, y1: 6 },
		zones: [{ x0: 0, x1: 12, y0: -8, y1: -1 }, { x0: 18, x1: 30, y0: -8, y1: -1 }], vehicleKey: 'truck', par: 1710,
	},
	// 船が通るので、真ん中の道路より下には入れない
	{ key: 'ship', anchors: [[0, 0], [20, 0]], area: { x0: 0, x1: 20, y0: -6, y1: 6 }, zones: [{ x0: 2, x1: 18, y0: -6, y1: 0 }], vehicleKey: 'truck', par: 1226 },
	// 上を電線が通るので、道路より上には入れない。両岸の下にも支点がある
	{
		key: 'low', anchors: [[0, 0], [20, 0], [0, -5], [20, -5]], area: { x0: 0, x1: 20, y0: -6, y1: 6 },
		zones: [{ x0: 0, x1: 20, y0: 0, y1: 6 }], vehicleKey: 'truck', par: 1073,
	},
	// 道路より下には入れない。両岸の塔の上からケーブルで吊る
	{
		key: 'cable', anchors: [[0, 0], [30, 0], [0, 8], [30, 8]], area: { x0: 0, x1: 30, y0: -4, y1: 8 },
		zones: [{ x0: 0, x1: 30, y0: -4, y1: 0 }], vehicleKey: 'truck', par: 1414,
	},
	{ key: 'heavy', anchors: [[0, 0], [16, 0]], area: { x0: 0, x1: 16, y0: -6, y1: 6 }, zones: [], vehicleKey: 'heavy', par: 1425 },
	{ key: 'convoy', anchors: [[0, 0], [20, 0]], area: { x0: 0, x1: 20, y0: -6, y1: 6 }, zones: [], vehicleKey: 'convoy', par: 1157 },
	// 目安の費用が厳しい
	{ key: 'cheap', anchors: [[0, 0], [32, 0]], area: { x0: 0, x1: 32, y0: -6, y1: 6 }, zones: [], vehicleKey: 'truck', par: 2254 },
];

export const BRIDGE_PUZZLES: (BridgePuzzle & { vehicleKey: BridgeVehicleKey })[] = DEFS.map(d => ({ ...d, vehicle: BRIDGE_VEHICLES[d.vehicleKey] }));

export function bridgePuzzleIndexOf(key: string | undefined): number {
	if (key == null) return 0;
	const i = BRIDGE_PUZZLES.findIndex(p => p.key === key);
	return i >= 0 ? i : 0;
}

/** 合格して、費用が目安以下なら ★ */
export function bridgeStar(p: BridgePuzzle, pass: boolean, cost: number): boolean {
	return pass && cost <= p.par + 1e-9;
}
