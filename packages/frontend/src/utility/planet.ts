/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 遊星歯車（単純遊星歯車列）$[planet]（Mech-Misskey で追加。mech.11）。
// 太陽歯車 s・内歯車 r・キャリア c の角速度は Willis の式 (ωs − ωc)/(ωr − ωc) = −Zr/Zs で結ばれる。
// 遊星歯車の角速度は ωp − ωc = −(Zs/Zp)(ωs − ωc)。

import { readNumbers, splitArgs } from '@/utility/mech-args.js';

export const PLANET_MEMBERS = ['sun', 'ring', 'carrier'] as const;
export type PlanetMember = typeof PLANET_MEMBERS[number];

export type PlanetInput = { Zs: number; Zr: number; Zp: number; N: number; fix: PlanetMember; inp: PlanetMember; n: number };

export const PLANET_RANGES = {
	Zs: { def: 24, min: 6, max: 200 },
	Zr: { def: 72, min: 12, max: 400 },
	N: { def: 3, min: 1, max: 12 },
	n: { def: 1000, min: -1e5, max: 1e5 },
} as const;

const ZP_MIN = 6;
const ZP_MAX = 200;

function isMember(s: string | undefined): s is PlanetMember {
	return s != null && (PLANET_MEMBERS as readonly string[]).includes(s);
}

/** `$[planet Zs=24 Zr=72 Zp=24 N=3 fix=ring in=sun n=1000]` の中身。読めなければ null */
export function parsePlanet(src: string): PlanetInput | null {
	const args = splitArgs(src);
	if (args == null || args.dup.length > 0 || args.rest.length > 0) return null;
	const nums = readNumbers(args.kv, PLANET_RANGES, ['Zp', 'fix', 'in']);
	if (nums == null) return null;
	if (![nums.Zs, nums.Zr, nums.N].every(Number.isInteger)) return null;
	if (nums.Zr <= nums.Zs) return null;
	let Zp: number;
	if (args.kv.has('Zp')) {
		const raw = args.kv.get('Zp');
		Zp = raw != null && /^\d+$/.test(raw) ? Number(raw) : NaN;
		if (!Number.isInteger(Zp)) return null;
	} else {
		// 同軸の条件 Zr = Zs + 2 Zp から。割り切れなければ書いてもらう
		Zp = (nums.Zr - nums.Zs) / 2;
		if (!Number.isInteger(Zp)) return null;
	}
	if (Zp < ZP_MIN || Zp > ZP_MAX) return null;
	const fix = args.kv.get('fix') ?? 'ring';
	const inp = args.kv.get('in') ?? 'sun';
	if (!isMember(fix) || !isMember(inp) || fix === inp) return null;
	return { Zs: nums.Zs, Zr: nums.Zr, Zp, N: nums.N, fix, inp, n: nums.n };
}

/** 固定・入力から出力の部材 */
export function outputMember(fix: PlanetMember, inp: PlanetMember): PlanetMember {
	return PLANET_MEMBERS.find(m => m !== fix && m !== inp)!;
}

export type PlanetSpeeds = { sun: number; ring: number; carrier: number; planet: number; planetRel: number };

/** 固定した部材を 0、入力を n としたときの各部材の回転数（同じ単位） */
export function planetSpeeds(Zs: number, Zr: number, Zp: number, fix: PlanetMember, inp: PlanetMember, n: number): PlanetSpeeds {
	const k = Zr / Zs;
	// ωs + k ωr − (1 + k) ωc = 0 の係数
	const coef: Record<PlanetMember, number> = { sun: 1, ring: k, carrier: -(1 + k) };
	const out = outputMember(fix, inp);
	const w: Record<PlanetMember, number> = { sun: 0, ring: 0, carrier: 0 };
	w[inp] = n;
	w[out] = -coef[inp] * n / coef[out];
	const planetRel = -(Zs / Zp) * (w.sun - w.carrier);
	return { ...w, planet: w.carrier + planetRel, planetRel };
}

/** 出力の回転数 ÷ 入力の回転数 */
export function planetRatio(Zs: number, Zr: number, fix: PlanetMember, inp: PlanetMember): number {
	const s = planetSpeeds(Zs, Zr, Zs, fix, inp, 1);
	return s[outputMember(fix, inp)];
}

/** 6 通りの組み合わせ（固定・入力・出力・速度比） */
export function planetTable(Zs: number, Zr: number): { fix: PlanetMember; inp: PlanetMember; out: PlanetMember; ratio: number }[] {
	const rows: { fix: PlanetMember; inp: PlanetMember; out: PlanetMember; ratio: number }[] = [];
	for (const fix of PLANET_MEMBERS) {
		for (const inp of PLANET_MEMBERS) {
			if (inp === fix) continue;
			rows.push({ fix, inp, out: outputMember(fix, inp), ratio: planetRatio(Zs, Zr, fix, inp) });
		}
	}
	return rows;
}

export type PlanetChecks = {
	/** 同軸の条件 Zr = Zs + 2 Zp */
	coaxial: boolean;
	/** 組立の条件 (Zs + Zr)/N が整数（遊星を等間隔に置くとき） */
	assembly: boolean;
	/** 隣接の条件 (Zs + Zp) sin(π/N) > Zp + 2（歯先円どうしが当たらない。標準の歯先の高さ 1 モジュール） */
	adjacency: boolean;
};

export function planetChecks(Zs: number, Zr: number, Zp: number, N: number): PlanetChecks {
	return {
		coaxial: Zr === Zs + 2 * Zp,
		assembly: Number.isInteger((Zs + Zr) / N),
		// N = 1 は隣が無い
		adjacency: N === 1 || (Zs + Zp) * Math.sin(Math.PI / N) > Zp + 2,
	};
}
