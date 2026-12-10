/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 歯車のパズル（/mech-sandbox?puzzle=N。/games にカードを置く。Mech-Misskey で追加）の課題と、解けたかの判定。
// 課題ごとに、モーターの軸と出力の軸は動かせない。使える部品の種類と数が決まっている。

import type { SandboxDoc, SandboxSolution } from '@/utility/gear-sandbox.js';
import { emptyDoc } from '@/utility/gear-sandbox.js';

/** 使える部品（歯車は歯数、ベルト車は直径、遊星はひとそろい） */
export type PuzzleStock = { kind: 'gear'; z: number; count: number } | { kind: 'pulley'; d: number; count: number } | { kind: 'belt'; count: number };

export type GearPuzzle = {
	/** 翻訳の _mech._gearPuzzle の題と説明の番号 */
	key: string;
	/** 始めの形（動かせない軸は fixed に入れる） */
	start: () => SandboxDoc;
	fixed: string[];
	/** 出力の軸と、ねらいの回転数 [rpm]（向きを含む。時計回りが正） */
	output: string;
	target: number;
	stock: PuzzleStock[];
	/** 止める（ブレーキ）を変えられる軸。遊星の課題だけ */
	brakeable?: string[];
	module: number;
};

const shaft = (id: string, x: number, y: number, extra: Partial<SandboxDoc['shafts'][number]> = {}): SandboxDoc['shafts'][number] =>
	({ id, x, y, mount: null, motor: null, brake: false, output: false, ...extra });

export const GEAR_PUZZLES: GearPuzzle[] = [
	{
		key: 'half',
		start: () => ({ ...emptyDoc(), shafts: [shaft('motor', 0, 0, { motor: { rpm: 120, torque: 1 } }), shaft('out', 60, 0, { output: true })] }),
		fixed: ['motor', 'out'],
		output: 'out',
		target: -60,
		stock: [{ kind: 'gear', z: 20, count: 1 }, { kind: 'gear', z: 30, count: 2 }, { kind: 'gear', z: 40, count: 1 }],
		module: 2,
	},
	{
		key: 'sameWay',
		start: () => ({ ...emptyDoc(), shafts: [shaft('motor', 0, 0, { motor: { rpm: 100, torque: 1 } }), shaft('out', 100, 0, { output: true })] }),
		fixed: ['motor', 'out'],
		output: 'out',
		target: 100,
		stock: [{ kind: 'gear', z: 20, count: 2 }, { kind: 'gear', z: 30, count: 1 }, { kind: 'gear', z: 40, count: 1 }],
		module: 2,
	},
	{
		key: 'quarter',
		start: () => ({ ...emptyDoc(), shafts: [shaft('motor', 0, 0, { motor: { rpm: 200, torque: 1 } }), shaft('out', 60, 60, { output: true })] }),
		fixed: ['motor', 'out'],
		output: 'out',
		target: 50,
		stock: [{ kind: 'gear', z: 20, count: 2 }, { kind: 'gear', z: 40, count: 2 }],
		module: 2,
	},
	{
		key: 'belt',
		start: () => ({ ...emptyDoc(), shafts: [shaft('motor', 0, 0, { motor: { rpm: 300, torque: 1 } }), shaft('out', 300, 0, { output: true })] }),
		fixed: ['motor', 'out'],
		output: 'out',
		target: -100,
		stock: [{ kind: 'pulley', d: 30, count: 1 }, { kind: 'pulley', d: 60, count: 1 }, { kind: 'pulley', d: 90, count: 1 }, { kind: 'belt', count: 1 }],
		module: 2,
	},
	{
		key: 'planetary',
		start: () => ({
			...emptyDoc(),
			shafts: [
				shaft('motor', 0, 0, { motor: { rpm: 140, torque: 1 } }),
				shaft('arm', 0, 0, { output: true }),
				shaft('ring', 0, 0),
				// 3 つを等間隔に組めるのは (zs + zr)/3 が整数のとき（(24 + 60)/3 = 28）
				shaft('p1', 42, 0, { mount: 'k' }),
				shaft('p2', -21, 21 * Math.sqrt(3), { mount: 'k' }),
				shaft('p3', -21, -21 * Math.sqrt(3), { mount: 'k' }),
			],
			parts: [
				{ id: 's', kind: 'gear', shaft: 'motor', layer: 0, z: 24, m: 2 },
				{ id: 'k', kind: 'carrier', shaft: 'arm', layer: 1 },
				{ id: 'g1', kind: 'gear', shaft: 'p1', layer: 0, z: 18, m: 2 },
				{ id: 'g2', kind: 'gear', shaft: 'p2', layer: 0, z: 18, m: 2 },
				{ id: 'g3', kind: 'gear', shaft: 'p3', layer: 0, z: 18, m: 2 },
				{ id: 'r', kind: 'ring', shaft: 'ring', layer: 0, z: 60, m: 2 },
			],
		}),
		fixed: ['motor', 'arm', 'ring', 'p1', 'p2', 'p3'],
		output: 'arm',
		// 内歯車を止めると 140·24/(24 + 60) = 40
		target: 40,
		stock: [],
		brakeable: ['ring', 'arm', 'motor'],
		module: 2,
	},
];

/** 解けたか: 固着せず、ぶつかりが無く、出力の軸がねらいの回転数（0.5% 以内）で回る */
export function puzzleSolved(p: GearPuzzle, sol: SandboxSolution): boolean {
	if (sol.jammed || sol.collisions.length > 0) return false;
	const out = sol.shafts[p.output] as SandboxSolution['shafts'][string] | undefined;
	if (out?.state !== 'driven') return false;
	return Math.abs(out.rpm - p.target) <= Math.abs(p.target) * 0.005;
}

/** 残りの数（置いたものを引く） */
export function remainingStock(p: GearPuzzle, doc: SandboxDoc): PuzzleStock[] {
	const start = p.start();
	const startIds = new Set(start.parts.map(x => x.id));
	return p.stock.map(s => {
		let used = 0;
		if (s.kind === 'belt') used = doc.belts.length - start.belts.length;
		else if (s.kind === 'gear') used = doc.parts.filter(x => !startIds.has(x.id) && x.kind === 'gear' && x.z === s.z).length;
		else used = doc.parts.filter(x => !startIds.has(x.id) && x.kind === 'pulley' && x.d === s.d).length;
		return { ...s, count: s.count - used };
	});
}
