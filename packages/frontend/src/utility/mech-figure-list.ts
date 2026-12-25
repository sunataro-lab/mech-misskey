/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 本文から、画像にできる独自の MFM の図を探す（Mech-Misskey で追加。mech.16）。描く側（mech-figure-image.ts）より軽いので、分けてある

import * as mfm from 'mfm-js';
import { MFM_CATALOG } from '@/utility/mech-mfm-catalog.js';

/** 画像にできない理由。run: 押してから計算する、clock: 時刻で変わる、math: 数式で描く */
export type FigureUnsupportedReason = 'run' | 'clock' | 'math';

const UNSUPPORTED: ReadonlyMap<string, FigureUnsupportedReason> = new Map([
	['cae', 'run'],
	['cfd', 'run'],
	['orifice', 'run'],
	['poiseuille', 'run'],
	['hele', 'run'],
	['countdown', 'clock'],
	['sandglass', 'clock'],
	['matrix', 'math'],
]);

const NAMES: ReadonlySet<string> = new Set(MFM_CATALOG.map(e => e.name));

export type CollectedFigure = {
	/** MFM の名前（gear など） */
	name: string;
	/** 元の MFM の文（$[gear m2 z20 z40]） */
	source: string;
	supported: boolean;
	/** 画像にできない理由。できるなら null */
	reason: FigureUnsupportedReason | null;
};

/** その名前の図を画像にできない理由。できるなら null。目録に無い名前は undefined */
export function figureUnsupportedReason(name: string): FigureUnsupportedReason | null | undefined {
	if (!NAMES.has(name)) return undefined;
	return UNSUPPORTED.get(name) ?? null;
}

/**
 * 本文の中の図を、出てくる順に返す。同じ文は 1 つにまとめる。
 * コードと <plain> の中は図として描かれないので拾わない。引用・拡大・色などの中にある図は拾う
 */
export function collectFigures(text: string): CollectedFigure[] {
	const found = new Map<string, CollectedFigure>();
	const visit = (nodes: mfm.MfmNode[]) => {
		for (const node of nodes) {
			if (node.type === 'plain' || node.type === 'inlineCode' || node.type === 'blockCode') continue;
			if (node.type === 'fn') {
				const reason = figureUnsupportedReason(node.props.name);
				if (reason !== undefined) {
					const source = mfm.toString([node]);
					if (!found.has(source)) found.set(source, { name: node.props.name, source, supported: reason == null, reason });
					// 図の中身は値の並びなので、中の書式は図として数えない
					continue;
				}
			}
			if (node.children != null) visit(node.children);
		}
	};
	if (text !== '') visit(mfm.parse(text));
	return [...found.values()];
}
