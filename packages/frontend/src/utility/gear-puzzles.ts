/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 歯車のパズル（/mech-sandbox?puzzle=N。Mech Lab. の一覧から開く。Mech-Misskey で追加）の課題と、解けたかの判定。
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
	/** 出力の軸と、ねらいの回転数 [rpm]（向きを含む。時計回りが正）。outputKind が rack なら、出力はラックで、ねらいは速さ [mm/s]（進む向きが正） */
	output: string;
	target: number;
	outputKind?: 'rack';
	stock: PuzzleStock[];
	/** 止める（ブレーキ）を変えられる軸。遊星の課題だけ */
	brakeable?: string[];
	module: number;
	/** 部品の数の目安（足した部品とベルトの数がこれ以内で解くと星）。部品を足さない課題には無い。使える部品は、目安より多い数でも解ける（遠回りの解き方がある）だけ渡す（試験で確かめる） */
	par?: number;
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
		stock: [{ kind: 'gear', z: 20, count: 3 }, { kind: 'gear', z: 30, count: 2 }, { kind: 'gear', z: 40, count: 1 }],
		module: 2,
		par: 2,
	},
	{
		key: 'sameWay',
		start: () => ({ ...emptyDoc(), shafts: [shaft('motor', 0, 0, { motor: { rpm: 100, torque: 1 } }), shaft('out', 100, 0, { output: true })] }),
		fixed: ['motor', 'out'],
		output: 'out',
		target: 100,
		stock: [{ kind: 'gear', z: 20, count: 2 }, { kind: 'gear', z: 30, count: 3 }, { kind: 'gear', z: 40, count: 1 }],
		module: 2,
		par: 3,
	},
	{
		key: 'quarter',
		start: () => ({ ...emptyDoc(), shafts: [shaft('motor', 0, 0, { motor: { rpm: 200, torque: 1 } }), shaft('out', 60, 60, { output: true })] }),
		fixed: ['motor', 'out'],
		output: 'out',
		target: 50,
		stock: [{ kind: 'gear', z: 20, count: 4 }, { kind: 'gear', z: 40, count: 2 }],
		module: 2,
		par: 4,
	},
	{
		key: 'belt',
		start: () => ({ ...emptyDoc(), shafts: [shaft('motor', 0, 0, { motor: { rpm: 300, torque: 1 } }), shaft('out', 300, 0, { output: true })] }),
		fixed: ['motor', 'out'],
		output: 'out',
		target: -100,
		stock: [{ kind: 'pulley', d: 30, count: 1 }, { kind: 'pulley', d: 60, count: 2 }, { kind: 'pulley', d: 90, count: 1 }, { kind: 'belt', count: 2 }],
		module: 2,
		par: 3,
	},
	{
		key: 'trap',
		// モーターの隣に、もう 1 枚かみ合っている。出力の軸は 2 枚の両方から 40 mm（正三角形）なので、同じ層に置くと 3 枚の輪で固着する
		start: () => ({
			...emptyDoc(),
			shafts: [shaft('motor', 0, 0, { motor: { rpm: 100, torque: 1 } }), shaft('a', 40, 0), shaft('out', 20, 20 * Math.sqrt(3), { output: true })],
			parts: [
				{ id: 'gm', kind: 'gear', shaft: 'motor', layer: 0, z: 20, m: 2 },
				{ id: 'ga', kind: 'gear', shaft: 'a', layer: 0, z: 20, m: 2 },
			],
		}),
		fixed: ['motor', 'a', 'out'],
		output: 'out',
		target: 100,
		stock: [{ kind: 'gear', z: 20, count: 4 }, { kind: 'gear', z: 30, count: 1 }, { kind: 'gear', z: 40, count: 1 }],
		module: 2,
		par: 2,
	},
	{
		key: 'compound',
		start: () => ({ ...emptyDoc(), shafts: [shaft('motor', 0, 0, { motor: { rpm: 160, torque: 1 } }), shaft('out', 60, 100, { output: true })] }),
		fixed: ['motor', 'out'],
		output: 'out',
		// 3/8 = (20/40)·(30/40)。向きを逆にするには、2 段目にアイドラ（z24）を挟む
		target: -60,
		stock: [{ kind: 'gear', z: 20, count: 1 }, { kind: 'gear', z: 24, count: 3 }, { kind: 'gear', z: 30, count: 1 }, { kind: 'gear', z: 40, count: 2 }],
		module: 2,
		par: 5,
	},
	{
		key: 'rack',
		// 軸受け mid は動かせない。mid の層 1 の歯車（z20 だけがラックに届く）がラックを押す。速さは mid の回転数で決まる
		start: () => ({
			...emptyDoc(),
			shafts: [shaft('motor', 0, 0, { motor: { rpm: 60, torque: 1 } }), shaft('mid', 0, -60)],
			parts: [{ id: 'rk', kind: 'rack', x: -150, y: -80, angle: 0, length: 300, layer: 1, m: 2 }],
		}),
		fixed: ['motor', 'mid'],
		output: 'rk',
		outputKind: 'rack',
		// z20 → z40 で mid は −30 rpm（−π rad/s）、ラックは 20 mm × −π = −20π mm/s（左向き）
		target: -20 * Math.PI,
		stock: [{ kind: 'gear', z: 20, count: 2 }, { kind: 'gear', z: 30, count: 3 }, { kind: 'gear', z: 40, count: 1 }],
		module: 2,
		par: 3,
	},
	{
		key: 'planetary',
		start: () => planetarySet('arm'),
		fixed: ['motor', 'arm', 'ring', 'p1', 'p2', 'p3'],
		output: 'arm',
		// 内歯車を止めると 140·24/(24 + 60) = 40
		target: 40,
		stock: [],
		brakeable: ['ring', 'arm', 'motor'],
		module: 2,
	},
	{
		key: 'planetaryReverse',
		start: () => planetarySet('ring'),
		fixed: ['motor', 'arm', 'ring', 'p1', 'p2', 'p3'],
		output: 'ring',
		// キャリアを止めると −140·24/60 = −56
		target: -56,
		stock: [],
		brakeable: ['ring', 'arm', 'motor'],
		module: 2,
	},
	{
		key: 'economy',
		start: () => ({ ...emptyDoc(), shafts: [shaft('motor', 0, 0, { motor: { rpm: 180, torque: 1 } }), shaft('out', 100, 60, { output: true })] }),
		fixed: ['motor', 'out'],
		output: 'out',
		// 1/6 = (1/3)·(1/2)。1 段では歯数が足りない（z120 が要る）ので、2 段の 4 枚が最少
		target: 30,
		stock: [{ kind: 'gear', z: 20, count: 3 }, { kind: 'gear', z: 30, count: 2 }, { kind: 'gear', z: 40, count: 2 }, { kind: 'gear', z: 60, count: 1 }],
		module: 2,
		par: 4,
	},
];

/** 遊星歯車のひとそろい（太陽 z24 にモーター・遊星 z18 が 3 つ・内歯車 z60）。output の軸に出力の目盛り */
function planetarySet(output: 'arm' | 'ring'): SandboxDoc {
	return {
		...emptyDoc(),
		shafts: [
			shaft('motor', 0, 0, { motor: { rpm: 140, torque: 1 } }),
			shaft('arm', 0, 0, { output: output === 'arm' }),
			shaft('ring', 0, 0, { output: output === 'ring' }),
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
	};
}

/** 解けたか: 固着せず、ぶつかりが無く、出力の軸（ラック）がねらいの回転数（速さ）の 0.5% 以内で動く */
export function puzzleSolved(p: GearPuzzle, sol: SandboxSolution): boolean {
	if (sol.jammed || sol.collisions.length > 0) return false;
	const out = p.outputKind === 'rack'
		? (sol.racks[p.output] as SandboxSolution['racks'][string] | undefined)
		: (sol.shafts[p.output] as SandboxSolution['shafts'][string] | undefined);
	if (out?.state !== 'driven') return false;
	const value = 'speed' in out ? out.speed : out.rpm;
	return Math.abs(value - p.target) <= Math.abs(p.target) * 0.005;
}

/** 足した部品とベルトの数（星の目安と比べる） */
export function usedParts(p: GearPuzzle, doc: SandboxDoc): number {
	const start = p.start();
	return doc.parts.length - start.parts.length + doc.belts.length - start.belts.length;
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
