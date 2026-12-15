/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工房（/mech-sph）の衝突の題材 2 つ（バードストライクとデブリの衝突）をまとめる（Mech-Misskey で追加。mech.9）。
// 条件のファイル（*.mechsph.json、version 1）は case で読み分ける。知らない case は読まない

import { BIRD_MAX_MS, birdToFile, createBird, planBird, validateBirdFile } from '@/utility/sph-bird.js';
import type { BirdInfo, BirdInput, BirdSnapshot } from '@/utility/sph-bird.js';
import { DEBRIS_MAX_MS, createDebris, debrisToFile, planDebris, validateDebrisFile } from '@/utility/sph-debris.js';
import type { DebrisInfo, DebrisInput, DebrisSnapshot } from '@/utility/sph-debris.js';
import type { Advance, ImpactFrame } from '@/utility/sph-impact-common.js';

export type ImpactInput = { case: 'bird'; bird: BirdInput } | { case: 'debris'; debris: DebrisInput };
export type ImpactInfo = BirdInfo | DebrisInfo;
export type ImpactSnapshot = BirdSnapshot | DebrisSnapshot;

export type ImpactRun = {
	info: ImpactInfo;
	advance: Advance;
	snapshot: () => ImpactSnapshot;
	takeFrames: () => ImpactFrame[];
};

/** 1 回の計算の時間の上限 [ms] */
export function impactMaxMs(input: ImpactInput): number {
	return input.case === 'bird' ? BIRD_MAX_MS : DEBRIS_MAX_MS;
}

export function createImpact(input: ImpactInput): ImpactRun | null {
	if (input.case === 'bird') return createBird(input.bird);
	if (input.case === 'debris') return createDebris(input.debris);
	return null;
}

export function impactPlanOk(input: ImpactInput): boolean {
	return input.case === 'bird' ? planBird(input.bird).ok : planDebris(input.debris).ok;
}

export function impactToFile(input: ImpactInput) {
	return input.case === 'bird' ? birdToFile(input.bird) : debrisToFile(input.debris);
}

/** 読み込んだ JSON を確かめて入力にする。知らない case・項目・範囲の外・数えて上限を超えるものは null */
export function validateSphFile(v: unknown): ImpactInput | null {
	if (typeof v !== 'object' || v == null || Array.isArray(v)) return null;
	const c = (v as Record<string, unknown>).case;
	if (c === 'bird') {
		const bird = validateBirdFile(v);
		return bird != null ? { case: 'bird', bird } : null;
	}
	if (c === 'debris') {
		const debris = validateDebrisFile(v);
		return debris != null ? { case: 'debris', debris } : null;
	}
	return null;
}
