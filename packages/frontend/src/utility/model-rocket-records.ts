/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// モデルロケット（/mech-rocket。Mech-Misskey で追加）の、端末に残した記録を読む。壊れていたら、記録が無いのと同じに扱う

import type { EngineClass } from '@/utility/model-rocket.js';
import { ENGINE_CLASSES } from '@/utility/model-rocket.js';
import { decodeRocket } from '@/utility/model-rocket-link.js';
import { ROCKET_MISSIONS } from '@/utility/model-rocket-missions.js';

/** エンジンの級ごとの最高高度 [m] と、その設計（model-rocket-link.ts の文字） */
export type RocketBest = { value: number; rocket: string };
export type RocketBests = Partial<Record<EngineClass, RocketBest>>;

export function readBests(src: string | null): RocketBests {
	const found: RocketBests = {};
	try {
		const v = JSON.parse(src ?? '{}');
		for (const k of ENGINE_CLASSES) {
			const b = v?.[k];
			if (Number.isFinite(b?.value) && b.value >= 0 && decodeRocket(b.rocket)?.design.engine === k) found[k] = { value: b.value, rocket: b.rocket };
		}
	} catch {
		// 何も足さない
	}
	return found;
}

/** 解いたお題の鍵。知らない鍵は捨てる */
export function readSolved(src: string | null): string[] {
	try {
		const v: unknown = JSON.parse(src ?? '[]');
		return Array.isArray(v) ? ROCKET_MISSIONS.map(m => m.key).filter(k => v.includes(k)) : [];
	} catch {
		return [];
	}
}
