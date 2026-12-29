/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent, h } from 'vue';
import type { AsyncComponentLoader, FunctionalComponent } from 'vue';
import { i18n } from '@/i18n.js';

// MkMfmMechCard の枠と同じ幅。届くまでの場所取りと、読めなかったときの表示に使う
const cardStyle = {
	display: 'inline-block',
	verticalAlign: 'middle',
	width: '22em',
	maxWidth: 'calc(100% - 26px)',
	margin: '4px 2px',
	padding: '6px 10px',
	border: 'solid 1px var(--MI_THEME-divider)',
	borderRadius: '8px',
	fontSize: '95%',
	// 区切りの無い長い原文でも枠からはみ出さない
	overflowWrap: 'anywhere',
};

const Loading: FunctionalComponent = () => h('span', { style: { ...cardStyle, minHeight: '140px' }, 'aria-busy': 'true' });

// error のほかに、MFM の部品に渡した値がそのまま届く。原文（source か code）だけを出し、残りは属性にしない
function defineLoadError(name?: string): FunctionalComponent<Record<string, unknown>> {
	const LoadError: FunctionalComponent<Record<string, unknown>> = (_props, { attrs }) => {
		const source = [attrs.source, attrs.code].find(x => typeof x === 'string') ?? '';
		return h('span', { style: cardStyle }, [
			h('i', { class: 'ti ti-alert-triangle' }),
			` ${i18n.ts.cannotLoad} `,
			h('code', name == null ? source : source === '' ? `$[${name}]` : `$[${name} ${source}]`),
		]);
	};
	LoadError.props = ['error'];
	LoadError.inheritAttrs = false;

	return LoadError;
}

/**
 * 機械の MFM の部品を、使うノートが出たときに読む形にする（Mech-Misskey で追加）。
 * name は MFM の関数の名前で、読めなかったときに「$[名前 原文]」と出すのに使う
 */
export function defineMfmComponent(loader: AsyncComponentLoader, name?: string) {
	return defineAsyncComponent({
		loader,
		delay: 0,
		loadingComponent: Loading,
		errorComponent: defineLoadError(name),
		// ページの Suspense に数えると、図が 1 つ届くまでページ全体が読み込み中になる
		suspensible: false,
	});
}
