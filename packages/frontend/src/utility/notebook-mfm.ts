/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工学ノートブックの文章のセルで使う MFM の範囲（Mech-Misskey で追加。2026.12.0-mech.9）

import * as mfm from 'mfm-js';

/** 文章のセルで使う MFM。ほかは書いた文字のまま出す（メンション・ハッシュタグ・絵文字・$[…] など） */
const TEXT_NODES: ReadonlySet<mfm.MfmNode['type']> = new Set(['text', 'bold', 'italic', 'strike', 'quote', 'inlineCode', 'blockCode', 'link', 'url', 'mathInline', 'mathBlock']);

function restrict(nodes: readonly mfm.MfmNode[]): mfm.MfmNode[] {
	return nodes.map((node): mfm.MfmNode => {
		if (!TEXT_NODES.has(node.type)) return { type: 'text', props: { text: mfm.toString(node) } };
		if (node.children == null) return node;
		return { ...node, children: restrict(node.children) } as mfm.MfmNode;
	});
}

/** 文章のセルの MFM を読む（使える書き方だけにしたもの） */
export function parseNotebookText(text: string): mfm.MfmNode[] {
	return restrict(mfm.parse(text));
}

/** 文章のセルの数式の数 */
export function countNotebookMath(text: string): number {
	// 数式は $ か \ で始まるので、どちらも無ければ読まない
	if (!/[$\\]/.test(text)) return 0;
	let n = 0;
	const walk = (nodes: readonly mfm.MfmNode[]) => {
		for (const node of nodes) {
			if (node.type === 'mathInline' || node.type === 'mathBlock') n++;
			if (node.children != null) walk(node.children);
		}
	};
	walk(parseNotebookText(text));
	return n;
}
