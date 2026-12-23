/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 大きさの変化の見張り（ResizeObserver）を、画面全体で 1 つにまとめる（Mech-Misskey で追加。数式の多いタイムラインで、式の数だけ作らないため）

type Callback = () => void;

const callbacks = new Map<Element, Set<Callback>>();
let observer: ResizeObserver | null = null;

/** el の大きさが変わったら cb を呼ぶ。返り値を呼ぶとやめる（最後の 1 つがやめたら、見張りも片付ける） */
export function observeResize(el: Element, cb: Callback): () => void {
	if (typeof ResizeObserver === 'undefined') return () => { /* 見張れない環境 */ };
	observer ??= new ResizeObserver(entries => {
		for (const e of entries) {
			for (const f of [...(callbacks.get(e.target) ?? [])]) f();
		}
	});
	let set = callbacks.get(el);
	if (set == null) {
		set = new Set();
		callbacks.set(el, set);
		observer.observe(el);
	}
	const own = set;
	own.add(cb);
	return () => {
		if (!own.delete(cb) || own.size > 0) return;
		callbacks.delete(el);
		observer?.unobserve(el);
		if (callbacks.size === 0) {
			observer?.disconnect();
			observer = null;
		}
	};
}
