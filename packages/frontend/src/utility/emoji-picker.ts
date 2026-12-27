/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { shallowRef, ref, watch } from 'vue';
import { popupPreloaded } from '@/os.js';
import { emojiPickerDialog } from '@/utility/preloaded-component.js';
import { prefer } from '@/preferences.js';

/**
 * 絵文字ピッカーを表示する。
 * 類似の機能として{@link ReactionPicker}が存在しているが、この機能とは動きが異なる。
 * 投稿フォームなどで絵文字を選択する時など、絵文字ピックアップ後でもダイアログが消えずに残り、
 * 一度表示したダイアログを連続で使用できることが望ましいシーンでの利用が想定される。
 */
class EmojiPicker {
	private emojisRef = ref<string[]>([]);

	constructor() {
		// nop
	}

	public init() {
		watch([prefer.r.emojiPaletteForMain, prefer.r.emojiPalettes], ([newId, newPalettes]) => {
			this.emojisRef.value = newId == null ? newPalettes[0].emojis : newPalettes.find(palette => palette.id === newId)?.emojis ?? [];
		}, {
			immediate: true,
		});
	}

	public show(
		anchorElement: HTMLElement,
		onChosen?: (emoji: string) => void,
		onClosed?: () => void,
	) {
		const anchorRef = shallowRef(anchorElement);

		// defineAsyncComponentはiOS等でユーザーアクティベーションが失われてfocusが効かなくなるため使用不可
		const { dispose } = popupPreloaded(emojiPickerDialog, {
			anchorElement: anchorRef,
			pinnedEmojis: this.emojisRef,
			asReactionPicker: false,
			choseAndClose: false,
		}, {
			done: (emoji: string) => {
				if (onChosen) onChosen(emoji);
			},
			closed: () => {
				if (onClosed) onClosed();
				dispose();
			},
		}, () => onClosed?.());
	}
}

export const emojiPicker = new EmojiPicker();
