/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 3 次元 CAE の画面の欄に、読み上げの名前を付ける（Mech-Misskey で追加）。
// MkInput と MkSelect の見出しは、フォーカスの当たる要素と結び付いていないので、使う側で aria-label を付ける

import type { ObjectDirective } from 'vue';

type FieldName = {
	/** 単位や向きも含めた名前 */
	name: string;
	/** いまの値が使えないか */
	invalid?: boolean;
};

function put(el: HTMLElement, { name, invalid }: FieldName): void {
	const target = el.querySelector<HTMLElement>('input, [tabindex="0"]');
	if (target == null) {
		if (_DEV_) console.warn(`[v-field-name] 名前を付ける欄が見つからない: ${name}`);
		return;
	}
	target.setAttribute('aria-label', name);
	if (target.tagName === 'INPUT') {
		target.setAttribute('aria-invalid', String(invalid === true));
	} else {
		// MkSelect の欄は div で、押すとメニューが開く
		target.setAttribute('role', 'button');
		target.setAttribute('aria-haspopup', 'menu');
	}
}

export const vFieldName: ObjectDirective<HTMLElement, FieldName> = {
	mounted: (el, { value }) => put(el, value),
	updated: (el, { value }) => put(el, value),
};
