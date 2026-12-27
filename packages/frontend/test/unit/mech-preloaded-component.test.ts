/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 投稿フォームと絵文字ピッカーを、起動のときに読んでおいて開く仕組み

import { afterEach, describe, expect, test, vi } from 'vitest';
import { defineComponent } from 'vue';
import { PreloadedComponent, emojiPickerDialog } from '@/utility/preloaded-component.js';
import { emojiPicker } from '@/utility/emoji-picker.js';
import { reactionPicker } from '@/utility/reaction-picker.js';
import { popupPreloaded, popups } from '@/os.js';

const Dialog = defineComponent({ emits: ['closed'], render: () => null });

afterEach(() => {
	vi.useRealTimers();
	popups.value = [];
	window.document.body.removeAttribute('inert');
});

describe('PreloadedComponent', () => {
	test('何度呼んでも 1 回だけ読む', async () => {
		const loader = vi.fn(() => Promise.resolve({ default: Dialog }));
		const target = new PreloadedComponent(loader);
		expect(target.component).toBeNull();
		expect(await Promise.all([target.load(), target.load()])).toEqual([Dialog, Dialog]);
		expect(target.component).toBe(Dialog);
		await target.load();
		expect(loader).toHaveBeenCalledTimes(1);
	});

	test('失敗したら、次に呼んだときに読み直す', async () => {
		const loader = vi.fn(() => Promise.resolve({ default: Dialog })).mockRejectedValueOnce(new Error('404'));
		const target = new PreloadedComponent(loader);
		await expect(target.load()).rejects.toThrow('404');
		expect(await target.load()).toBe(Dialog);
	});
});

describe('popupPreloaded', () => {
	test('読んであれば、呼んだその場で開く（iOS で入力欄にフォーカスできる）', async () => {
		const target = new PreloadedComponent(() => Promise.resolve({ default: Dialog }));
		await target.load();
		const { dispose } = popupPreloaded(target, {}, {}, () => { throw new Error('呼ばれない'); });
		expect(popups.value.map(x => x.component)).toEqual([Dialog]);
		dispose();
		await vi.waitFor(() => expect(popups.value).toHaveLength(0));
	});

	test('読んでいなければ、読んでから開く。待っているあいだの 2 回目は開かずに終える', async () => {
		let arrive = (_: { default: typeof Dialog }) => { };
		const target = new PreloadedComponent(() => new Promise<{ default: typeof Dialog }>(resolve => arrive = resolve));
		const [onFailed1, onFailed2] = [vi.fn(), vi.fn()];
		const { dispose } = popupPreloaded(target, {}, {}, onFailed1);
		popupPreloaded(target, {}, {}, onFailed2);
		expect(onFailed2).toHaveBeenCalledTimes(1);
		expect(popups.value).toHaveLength(0);
		arrive({ default: Dialog });
		await vi.waitFor(() => expect(popups.value.map(x => x.component)).toEqual([Dialog]));
		expect(onFailed1).not.toHaveBeenCalled();
		await vi.waitFor(() => expect(target.opening).toBe(false));
		dispose();
		await vi.waitFor(() => expect(popups.value).toHaveLength(0));
	});

	test('読めなければ、エラーを出して終わりを知らせ、次に押したときは開ける', async () => {
		const loader = vi.fn(() => Promise.resolve({ default: Dialog })).mockRejectedValueOnce(new Error('404'));
		const target = new PreloadedComponent(loader);
		const onFailed = vi.fn();
		popupPreloaded(target, {}, {}, onFailed);
		await vi.waitFor(() => expect(onFailed).toHaveBeenCalledTimes(1));
		expect(popups.value.map(x => x.props.type)).toEqual(['error']);
		await vi.waitFor(() => expect(target.opening).toBe(false));
		popups.value = [];
		popupPreloaded(target, {}, {}, onFailed);
		await vi.waitFor(() => expect(popups.value.map(x => x.component)).toEqual([Dialog]));
		expect(onFailed).toHaveBeenCalledTimes(1);
	});
});

test('絵文字ピッカーを読んでいるあいだに押したリアクションのピッカーは、次に押せば開く', async () => {
	let arrive = (_: { default: typeof Dialog }) => { };
	(emojiPickerDialog as unknown as { loader: () => Promise<unknown> }).loader = () => new Promise(resolve => arrive = resolve as typeof arrive);
	emojiPicker.show(window.document.body);
	const closed = vi.fn();
	reactionPicker.show(window.document.body, null, () => {}, closed);
	expect(closed).toHaveBeenCalledTimes(1);
	arrive({ default: Dialog });
	await vi.waitFor(() => expect(popups.value).toHaveLength(1));
	popups.value = [];
	reactionPicker.show(window.document.body, null);
	expect(popups.value).toHaveLength(1);
});
