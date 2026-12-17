/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// キャプションの無い画像を投稿する前の確認（Mech-Misskey で追加。mech.11 の画面の改善 B）。
// 本家の MkPostForm の post() の頭から 1 行で呼ぶ。設定は最初はオフで、この端末だけ（localStorage）。
// 判定は mech-community.ts（試験はそちら）

import type * as Misskey from 'misskey-js';
import type { UploaderItem } from '@/composables/use-uploader.js';
import { AskedOnce, CAPTION_PROMPT_KEY, missingCaptions } from '@/utility/mech-community.js';
import type { MissingCaption } from '@/utility/mech-community.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { misskeyApi } from '@/utility/misskey-api.js';

const asked = new AskedOnce();

export function captionPromptEnabled(): boolean {
	try {
		return window.localStorage.getItem(CAPTION_PROMPT_KEY) === '1';
	} catch {
		return false;
	}
}

export function setCaptionPromptEnabled(on: boolean): void {
	try {
		if (on) window.localStorage.setItem(CAPTION_PROMPT_KEY, '1');
		else window.localStorage.removeItem(CAPTION_PROMPT_KEY);
	} catch {
		// 保存できない端末では、いつもオフのまま
	}
}

async function editCaption(target: MissingCaption): Promise<void> {
	const current = target.kind === 'file' ? target.file.comment : target.item.caption;
	const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkFileCaptionEditWindow.vue').then(x => x.default), {
		default: current ?? null,
		...(target.kind === 'file' ? { file: target.file as Misskey.entities.DriveFile } : {}),
	}, {
		done: (caption: string) => {
			const value = caption.trim().length === 0 ? null : caption;
			if (target.kind === 'item') {
				target.item.caption = value;
				return;
			}
			misskeyApi('drive/files/update', { fileId: target.file.id, comment: value }).then(() => {
				target.file.comment = value;
			}).catch(() => { /* 失敗したら本家の添付のメニューから付け直せる */ });
		},
		closed: () => dispose(),
	});
}

/**
 * 投稿してよければ true。設定がオフ・キャプションの無い画像が無い・この投稿ですでに聞いた、のときは聞かずに true。
 * 「キャプションを付ける」を選んだら、最初の 1 枚のキャプションの画面を開いて false（投稿は押し直す）
 */
export async function confirmMechCaptions(files: readonly Misskey.entities.DriveFile[], items: readonly UploaderItem[]): Promise<boolean> {
	if (!captionPromptEnabled()) return true;
	const missing = missingCaptions(files, items);
	if (missing.length === 0 || !asked.shouldAsk(missing)) return true;
	asked.remember(missing);

	const { canceled, result } = await os.actions({
		type: 'question',
		text: i18n.tsx._mech._captionPrompt.confirm({ n: missing.length }),
		actions: [{
			value: 'caption',
			text: i18n.ts.describeFile,
			primary: true,
		}, {
			value: 'post',
			text: i18n.ts._mech._captionPrompt.post,
		}, {
			value: 'cancel',
			text: i18n.ts.cancel,
		}],
	});
	if (canceled || result === 'cancel') return false;
	if (result === 'post') return true;
	await editCaption(missing[0]);
	return false;
}
