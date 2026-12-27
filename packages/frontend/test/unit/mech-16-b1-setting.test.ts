/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 設定の「起動画面」。選んだ値を端末に残す。読むのは public/loader/boot.js（mech-16-b1-splash.test.ts で見る）

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { ref } from 'vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';
import Preferences from '@/pages/settings/preferences.vue';

const { suggestReload, slotsOnly } = vi.hoisted(() => ({
	suggestReload: vi.fn(),
	slotsOnly: { default: { inheritAttrs: false, setup: (_: unknown, { slots }: { slots: Record<string, (() => unknown) | undefined> }) => () => [slots.label?.(), slots.default?.()] } },
}));
vi.mock('@/utility/reload-suggest.js', () => ({ suggestReload }));
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: async () => ({}), misskeyApiGet: async () => [] }));
vi.mock('@/i.js', async importOriginal => ({ ...await importOriginal<object>(), ensureSignin: () => ({ id: 'me', policies: {} }) }));
// 折りたたみは、はじめから開いておく。設定の同期などのメニューは要らないので、中身だけを出す
vi.mock('@/components/MkFolder.vue', () => slotsOnly);
vi.mock('@/components/MkPreferenceContainer.vue', () => slotsOnly);

const KEY = 'miux:mechSplash';
const text = i18n.ts._mech._splash;

/** 「起動画面」の選択肢 */
function mount() {
	// テーマを読んでいないので、背景の色を比べる panel は外す
	const { getByText } = render(Preferences, { global: { directives: { ...directives, panel: {} }, components } });
	const option = (label: string) => getByText(label).closest<HTMLElement>('[role=checkbox]')!;
	return {
		blueprint: option(text.blueprint),
		gears: option(text.gears),
	};
}

const checked = (el: HTMLElement) => el.getAttribute('aria-checked') === 'true';

describe('設定の起動画面', () => {
	beforeEach(() => {
		window.localStorage.removeItem(KEY);
		// ほかの項目は、描けるだけの仮の値にする
		Object.assign(prefer, { model: () => ref(null) });
		Object.assign(prefer.r, { pinnedUserLists: ref([]) });
		suggestReload.mockClear();
		vi.spyOn(console, 'warn').mockImplementation(() => {}); // 仮の値の型の警告
	});

	afterEach(() => {
		cleanup();
		window.localStorage.removeItem(KEY);
		vi.restoreAllMocks();
	});

	test('何も選んでいなければ設計図。歯車を選ぶと端末に残り、設計図に戻すと消える', async () => {
		const { blueprint, gears } = mount();
		expect([checked(blueprint), checked(gears)]).toEqual([true, false]);
		await fireEvent.click(gears);
		expect([checked(blueprint), checked(gears)]).toEqual([false, true]);
		expect(window.localStorage.getItem(KEY)).toBe('gears');
		await fireEvent.click(blueprint);
		expect(window.localStorage.getItem(KEY)).toBeNull();
		// 次に開いたときの画面なので、再読み込みはすすめない
		expect(suggestReload).not.toHaveBeenCalled();
	});

	test('前に選んだほうが選ばれている。知らない値なら設計図', () => {
		window.localStorage.setItem(KEY, 'gears');
		expect(checked(mount().gears)).toBe(true);
		cleanup();
		window.localStorage.setItem(KEY, 'other');
		expect(checked(mount().blueprint)).toBe(true);
	});
});
