/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[bridge …]: ひずみゲージのホイートストンブリッジ（Mech-Misskey で追加。mech.5）。
// 4 辺の抵抗を R1〜R4 とし、出力 e = E (R1R3 − R2R4) / ((R1 + R2)(R3 + R4))。
// ゲージの抵抗の変化は ΔR/R = K ε（K はゲージ率）。ゲージの無い辺は固定の抵抗

import { finiteNumber, splitKeyValues } from '@/utility/mech-expr.js';

export type BridgeKind = 'quarter' | 'half' | 'full';

export type BridgeParams = {
	kind: BridgeKind;
	/** ブリッジの電圧 [V] */
	voltage: number;
	/** ゲージ率 */
	gf: number;
	/** ひずみ [µε] */
	strain: number;
};

/** 辺ごとのひずみの係数（R1〜R4）。half と full は曲げ（隣り合う辺が逆の向き） */
export const ARMS: Record<BridgeKind, [number, number, number, number]> = {
	quarter: [1, 0, 0, 0],
	half: [1, -1, 0, 0],
	full: [1, -1, 1, -1],
};

/** 線形の近似の、出力の係数（e ≈ E K ε × これ） */
export const LINEAR_FACTOR: Record<BridgeKind, number> = { quarter: 1 / 4, half: 1 / 2, full: 1 };

const KINDS: Record<string, BridgeKind> = {
	quarter: 'quarter', '1': 'quarter', '1gauge': 'quarter', '1ゲージ': 'quarter',
	half: 'half', '2': 'half', '2gauge': 'half', '2ゲージ': 'half',
	full: 'full', '4': 'full', '4gauge': 'full', '4ゲージ': 'full',
};

/** `quarter V=5 K=2.1 e=1000`（e は µε） */
export function parseBridge(src: string): BridgeParams | null {
	const { kv, rest } = splitKeyValues(src);
	if (rest.length > 1) return null;
	const kind = rest.length === 0 ? 'quarter' : (Object.hasOwn(KINDS, rest[0].toLowerCase()) ? KINDS[rest[0].toLowerCase()] : undefined);
	if (kind == null) return null;
	const voltage = finiteNumber(kv.get('V') ?? '2');
	const gf = finiteNumber(kv.get('K') ?? kv.get('GF') ?? '2');
	const strain = finiteNumber(kv.get('e') ?? '1000');
	if (voltage == null || !(voltage > 0) || voltage > 100) return null;
	if (gf == null || !(gf > 0) || gf > 1000) return null;
	// ±10 % を超えるひずみはゲージの範囲の外
	if (strain == null || Math.abs(strain) > 1e5) return null;
	// 抵抗の変化 Kε が大きすぎると、腕の抵抗が負になる（ゲージの範囲の外）。|Kε| は 0.5 まで
	if (Math.abs(gf * strain * 1e-6) > 0.5) return null;
	return { kind, voltage, gf, strain };
}

/** 出力の電圧 [mV]（厳密） */
export function bridgeOutput(kind: BridgeKind, voltage: number, gf: number, strainMicro: number): number {
	const x = gf * strainMicro * 1e-6;
	const [r1, r2, r3, r4] = ARMS[kind].map(c => 1 + c * x);
	return voltage * (r1 * r3 - r2 * r4) / ((r1 + r2) * (r3 + r4)) * 1000;
}

/** 線形の近似の出力 [mV] */
export function bridgeLinear(kind: BridgeKind, voltage: number, gf: number, strainMicro: number): number {
	return voltage * gf * strainMicro * 1e-6 * LINEAR_FACTOR[kind] * 1000;
}

/** 線形の近似のずれ [%]（厳密な値に対して） */
export function nonlinearity(p: BridgeParams): number {
	const exact = bridgeOutput(p.kind, p.voltage, p.gf, p.strain);
	if (exact === 0) return 0;
	return (bridgeLinear(p.kind, p.voltage, p.gf, p.strain) - exact) / exact * 100;
}
