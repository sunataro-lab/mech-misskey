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
};

const Loading: FunctionalComponent = () => h('span', { style: { ...cardStyle, minHeight: '140px' }, 'aria-busy': 'true' });
const LoadError: FunctionalComponent = () => h('span', { style: cardStyle }, [h('i', { class: 'ti ti-alert-triangle' }), ` ${i18n.ts.cannotLoad}`]);
LoadError.props = ['error'];

/** 機械の MFM の部品を、使うノートが出たときに読む形にする（Mech-Misskey で追加） */
export function defineMfmComponent(loader: AsyncComponentLoader) {
	return defineAsyncComponent({
		loader,
		delay: 0,
		loadingComponent: Loading,
		errorComponent: LoadError,
		// ページの Suspense に数えると、図が 1 つ届くまでページ全体が読み込み中になる
		suspensible: false,
	});
}
