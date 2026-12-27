/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 独自の MFM の「静止画モード」（Mech-Misskey で追加。mech.16）。図を画像にするとき、画面の外に描いた図へ provide で渡す。
// 部品の側は「見えたものとして扱う」「自動で動かさない」「描き終わるまで hold しておく」の 3 つをする。
// ふつうの表示では null なので、何も変わらない

import { hasInjectionContext, inject, isVNode } from 'vue';
import type { InjectionKey, VNode } from 'vue';

export type MechStill = {
	/** canvas に描く部品が使う、画素の細かさ（端末の devicePixelRatio の代わり） */
	pixelRatio: number;
	/** 描き終わるまで待ってもらう。返ってきた関数を、描き終わったら呼ぶ（2 回呼んでもよい） */
	hold: () => () => void;
	/** 図が欠けたまま描き終わるときに呼ぶ（読み込みの失敗など）。画像は作らない */
	fail: () => void;
};

export const MECH_STILL_KEY: InjectionKey<MechStill> = Symbol('mechStill');

/** 静止画モードなら、その窓口。ふつうの表示では null（setup の中で呼ぶ） */
export function useMechStill(): MechStill | null {
	return hasInjectionContext() ? inject(MECH_STILL_KEY, null) : null;
}

/** 静止画モードの親の側。何個の部品が描いている途中かを数える */
export function createMechStill(pixelRatio: number): { still: MechStill; isIdle: () => boolean; isFailed: () => boolean } {
	let holding = 0;
	let failed = false;
	return {
		still: {
			pixelRatio,
			hold: () => {
				holding++;
				let released = false;
				return () => {
					if (released) return;
					released = true;
					holding--;
				};
			},
			fail: () => { failed = true; },
		},
		isIdle: () => holding === 0,
		isFailed: () => failed,
	};
}

/**
 * まだ届いていない部品（defineAsyncComponent）があるか。root は、アプリを mount した要素。
 * 届くまで描くもの（空のコメント、読み込み中の箱、読めなかったときの表示）は部品ごとに違い、DOM では図と区別が付かないので、
 * Vue の部品の木をたどって、届いた部品そのものを描いているかを見る
 */
export function hasUnloadedComponent(root: Element): boolean {
	const pending = (node: unknown): boolean => {
		if (Array.isArray(node)) return node.some(pending);
		if (!isVNode(node)) return false;
		if (node.component != null) {
			const subTree = node.component.subTree as VNode | undefined;
			const { __asyncLoader, __asyncResolved } = node.type as { __asyncLoader?: unknown; __asyncResolved?: unknown };
			// 届いてから描き直すまでのあいだは、__asyncResolved があっても、まだ別のものを描いている
			if (__asyncLoader != null && (__asyncResolved == null || subTree?.type !== __asyncResolved)) return true;
			return pending(subTree);
		}
		return pending(node.children);
	};
	return pending((root as { _vnode?: unknown })._vnode);
}

/**
 * 表示の切り替えのボタンの組か（全部に aria-pressed があり、押されているのが 1 つだけ）。
 * 初めからなどの操作のボタンが混ざる列は当たらない
 */
function isTabs(buttons: Element[]): boolean {
	return buttons.length > 1 && buttons.every(b => b.hasAttribute('aria-pressed')) && buttons.filter(b => b.getAttribute('aria-pressed') === 'true').length === 1;
}

/**
 * 描き終わった図から、絵にしても使えない操作の部品（スライダー・再生などのボタン）を消す。
 * 表示の切り替えのボタンは、何を描いた図か分かるように、選ばれている名前だけを字として残す。
 * スライダーの名前と値は残す。図そのものを包むボタン（$[step]）も残す
 */
export function hideStillControls(root: HTMLElement): void {
	const emptied = new Set<HTMLElement>();
	const hide = (el: HTMLElement) => {
		el.style.display = 'none';
		if (el.parentElement != null) emptied.add(el.parentElement);
	};
	for (const range of root.querySelectorAll<HTMLElement>('input[type="range"]')) {
		range.style.display = 'none';
		// 右端にそろえてあった値を、名前のすぐ隣に寄せる
		if (range.nextElementSibling instanceof HTMLElement) Object.assign(range.nextElementSibling.style, { minWidth: '0', width: 'auto', textAlign: 'left' });
	}
	const buttons = [...root.querySelectorAll<HTMLElement>('button')];
	const tabs = new Set(buttons.filter(b => b.parentElement != null && isTabs([...b.parentElement.children].filter(c => c.tagName === 'BUTTON'))));
	for (const button of buttons) {
		if (button.querySelector('svg, canvas') != null) continue;
		if (tabs.has(button) && button.getAttribute('aria-pressed') === 'true') {
			Object.assign(button.style, { padding: '0', border: 'none', background: 'none', color: 'inherit', fontWeight: 'bold' });
			continue;
		}
		hide(button);
	}
	// ボタンだけが並んでいた行は、すき間も残さない
	for (const row of emptied) {
		if (row === root) continue;
		const empty = [...row.childNodes].every(n => n instanceof HTMLElement ? n.style.display === 'none' : n instanceof Comment || (n.textContent ?? '').trim() === '');
		if (empty) row.style.display = 'none';
	}
}
