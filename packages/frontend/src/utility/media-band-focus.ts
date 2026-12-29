/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { nextTick } from 'vue';

/**
 * 押したままの Enter と Space の繰り返しを、離すまで止める。覆いを Enter で開いて押し続けると、
 * 繰り返しが移った先のボタンに届いて、読み始めや開け閉めが続くため
 */
function ignoreHeldKey(): void {
	const isPress = (ev: KeyboardEvent) => ev.key === 'Enter' || ev.key === ' ';
	const release = () => {
		window.removeEventListener('keydown', onKeydown, true);
		window.removeEventListener('keyup', onKeyup, true);
		window.removeEventListener('blur', release);
	};
	const onKeydown = (ev: KeyboardEvent) => {
		// 新しく押したのなら、前のキーはもう離してある
		if (!ev.repeat) release();
		else if (isPress(ev)) ev.preventDefault();
	};
	// 先に押していた Tab や Shift を離しただけでは、やめない
	const onKeyup = (ev: KeyboardEvent) => {
		if (isPress(ev)) release();
	};
	window.addEventListener('keydown', onKeydown, true);
	window.addEventListener('keyup', onKeyup, true);
	window.addEventListener('blur', release);
}

/**
 * 添付の帯の、閲覧注意の覆いを外すときに使う（Mech-Misskey で追加）。覆いのボタンは押すと消えてフォーカスが外れるので、
 * 押す前に呼んでおき、覆いを外したあとに返した関数を呼ぶと、帯のいちばん前のボタン（無ければダウンロード）へ移す。
 * 覆いにフォーカスが無かったときは、何もしない
 */
export function holdBandFocus(band: HTMLElement | null): () => Promise<void> {
	const held = band != null && band.contains(window.document.activeElement);
	return async () => {
		if (!held) return;
		await nextTick();
		const target = band.querySelector<HTMLElement>('button, a[href]');
		if (target == null) return;
		target.focus({ preventScroll: true });
		ignoreHeldKey();
	};
}
