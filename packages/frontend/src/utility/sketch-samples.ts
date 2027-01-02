/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 描く板のサンプル（/mech-sketch。Mech-Misskey で追加）。座標は板の座標（sketch.ts）

import { traceTargets } from '@/utility/sketch-cae.js';
import type { Part } from '@/utility/sketch-cae.js';
import type { Pt, Stroke } from '@/utility/sketch.js';

function arc(cx: number, cy: number, rx: number, ry: number, from: number, to: number, n: number): Pt[] {
	return Array.from({ length: n }, (_, i) => {
		const a = (from + (to - from) * i / (n - 1)) * Math.PI / 180;
		return [Math.round(cx + rx * Math.cos(a)), Math.round(cy + ry * Math.sin(a))];
	});
}

/** 一周を n 点で（始点を重ねない） */
const ellipse = (cx: number, cy: number, rx: number, ry: number, n: number): Pt[] => arc(cx, cy, rx, ry, 0, 360 - 360 / n, n);

function star(cx: number, cy: number, outer: number, inner: number): Pt[] {
	return Array.from({ length: 10 }, (_, i) => {
		const r = i % 2 === 0 ? outer : inner;
		const a = (i * 36 - 90) * Math.PI / 180;
		return [Math.round(cx + r * Math.cos(a)), Math.round(cy + r * Math.sin(a))];
	});
}

export const FLOW_SAMPLES = ['circle', 'star', 'fish', 'car'] as const;
export type FlowSample = typeof FLOW_SAMPLES[number];

export function flowSample(name: FlowSample): Stroke[] {
	switch (name) {
		case 'circle': return [{ width: 0, points: ellipse(120, 90, 50, 50, 40) }];
		case 'star': return [{ width: 0, points: star(120, 92, 62, 28) }];
		// 流れに向かって（左向きに）泳ぐ魚
		case 'fish': return [
			{ width: 0, points: [...arc(100, 90, 62, 32, 20, 340, 28)] },
			{ width: 0, points: [[150, 90], [202, 58], [190, 90], [202, 122]] },
		];
		case 'car': return [
			{ width: 0, points: [[22, 116], [26, 94], [66, 86], [92, 58], [152, 58], [184, 86], [214, 92], [218, 116]] },
			{ width: 0, points: ellipse(70, 118, 17, 17, 20) },
			{ width: 0, points: ellipse(172, 118, 17, 17, 20) },
		];
	}
}

export const PART_SAMPLES = ['beam', 'hook', 'star'] as const;
export type PartSample = typeof PART_SAMPLES[number];

export function partSample(name: PartSample): Part {
	const with_ = (outline: Pt[], holes: Part['holes'], hold: Pt[], push: Pt[]): Part => {
		const bare: Part = { outline, holes, holds: [], pushes: [] };
		return { ...bare, holds: traceTargets(bare, hold), pushes: traceTargets(bare, push) };
	};
	switch (name) {
		// 左を持って、右の上を押す
		case 'beam': return with_(
			[[20, 70], [180, 70], [220, 70], [220, 110], [20, 110]],
			[{ x: 100, y: 90, r: 10 }],
			[[20, 80], [20, 100]],
			[[190, 70], [210, 70]],
		);
		// 上の穴で掛けて、内側の底を下へ押す
		case 'hook': return with_(
			[
				[100, 12], [140, 12], [140, 62],
				...arc(120, 110, 54, 54, -62, 170, 22),
				[88, 104],
				...arc(120, 110, 28, 28, 160, -50, 16),
				[104, 72],
			],
			[{ x: 120, y: 30, r: 8 }],
			[[120, 30]],
			[[108, 136], [120, 138], [132, 136]],
		);
		// 下の 2 本の先で立って、上の先を押す
		case 'star': return with_(
			star(120, 96, 80, 36),
			[],
			[[73, 161], [167, 161]],
			[[112, 38], [120, 16], [128, 38]],
		);
	}
}
