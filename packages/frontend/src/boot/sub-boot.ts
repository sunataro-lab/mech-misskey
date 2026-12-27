/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createApp, defineAsyncComponent } from 'vue';
import { common } from './common.js';
import { emojiPicker } from '@/utility/emoji-picker.js';
import UiMinimum from '@/ui/minimum.vue';
import { $i } from '@/i.js';
import { emojiPickerDialog } from '@/utility/preloaded-component.js';

export async function subBoot() {
	const { isClientUpdated } = await common(async () => createApp(UiMinimum));

	emojiPicker.init();
	// 共有の画面の投稿フォームで使う。読めなければ開くときに読み直す
	if ($i) emojiPickerDialog.load().catch(() => { /* empty */ });
}
