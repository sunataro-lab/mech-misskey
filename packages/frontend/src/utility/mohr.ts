/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[mohr sx=80 sy=-20 txy=30]: 平面応力のモールの応力円（Mech-Misskey で追加。mech.5）

import { finiteNumber, onlyKeys, splitKeyValues } from '@/utility/mech-expr.js';

export type MohrParams = { sx: number; sy: number; txy: number; unit: string };

export type MohrResult = {
	center: number;
	radius: number;
	s1: number;
	s2: number;
	tauMax: number;
	/** x 軸から最大主応力の向きまでの角度 [°]（反時計回りが正、−90〜90） */
	thetaP: number;
	/** 最大せん断の面の角度 [°] */
	thetaS: number;
	/** ミーゼスの相当応力（平面応力） */
	mises: number;
};

const MAX = 1e9;
const UNITS = ['MPa', 'kPa', 'Pa', 'GPa', 'psi', 'ksi', 'N/mm2', 'kgf/mm2'];

/** `sx=80 sy=-20 txy=30`（並べるだけの `80 -20 30` も）。単位は `unit=` で、既定 MPa */
export function parseMohr(src: string): MohrParams | null {
	const { kv, rest } = splitKeyValues(src);
	if (!onlyKeys(kv, ['sx', 'sy', 'txy', 't', 'unit'])) return null;
	let sx = finiteNumber(kv.get('sx'));
	let sy = finiteNumber(kv.get('sy'));
	let txy = finiteNumber(kv.get('txy') ?? kv.get('t'));
	if (rest.length > 0) {
		if (rest.length !== 3 || sx != null || sy != null || txy != null) return null;
		const vals = rest.map(finiteNumber);
		// 並べた語に数でないものがあれば読めない（0 で埋めない）
		if (vals.some(v => v == null)) return null;
		[sx, sy, txy] = vals;
	}
	sx ??= kv.has('sx') ? null : 0;
	sy ??= kv.has('sy') ? null : 0;
	txy ??= kv.has('txy') || kv.has('t') ? null : 0;
	if (sx == null || sy == null || txy == null) return null;
	if ([sx, sy, txy].some(v => Math.abs(v) > MAX)) return null;
	const unit = kv.get('unit') ?? 'MPa';
	if (!UNITS.includes(unit)) return null;
	return { sx, sy, txy, unit: unit === 'N/mm2' ? 'N/mm²' : unit === 'kgf/mm2' ? 'kgf/mm²' : unit };
}

export function mohr({ sx, sy, txy }: MohrParams): MohrResult {
	const center = (sx + sy) / 2;
	const radius = Math.hypot((sx - sy) / 2, txy);
	const thetaP = radius === 0 ? 0 : 0.5 * Math.atan2(2 * txy, sx - sy) * 180 / Math.PI;
	let thetaS = thetaP - 45;
	if (thetaS < -90) thetaS += 180;
	return {
		center,
		radius,
		s1: center + radius,
		s2: center - radius,
		tauMax: radius,
		thetaP,
		thetaS,
		mises: Math.sqrt(sx * sx - sx * sy + sy * sy + 3 * txy * txy),
	};
}
