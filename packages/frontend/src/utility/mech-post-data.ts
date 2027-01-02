/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 投稿の中身を組み立てる部品（Mech-Misskey で追加）。
// 本家の MkPostForm.vue の post() と、続けて投稿（mech-thread-post.ts）が同じものを使う

import type * as Misskey from 'misskey-js';
import type { PollEditorModelValue } from '@/components/MkPollEditor.vue';
import { getPluginHandlers } from '@/plugin.js';
import { deepClone } from '@/utility/clone.js';

/** notes/create に渡す中身 */
export type NotePostData = {
	text: string | null;
	fileIds?: string[];
	replyId?: string;
	renoteId?: string;
	channelId?: string;
	poll: PollEditorModelValue | null;
	cw: string | null;
	localOnly: boolean;
	visibility: (typeof Misskey.noteVisibilities)[number];
	visibleUserIds?: string[];
	reactionAcceptance: Misskey.entities.Note['reactionAcceptance'];
};

/** ハッシュタグの欄を、本文の末尾の行に足す */
export function withPostHashtags(text: string | null, field: string): string | null {
	if (!field || field.trim() === '') return text;
	const hashtags = field.trim().split(' ').map(x => x.startsWith('#') ? x : '#' + x).join(' ');
	if (!text) return hashtags;
	const lines = text.split('\n');
	const last = lines.length - 1;
	lines[last] += (lines[last].trim() === '' ? '' : ' ') + hashtags;
	return lines.join('\n');
}

/** プラグインの note_post_interruptor を前から順に通す。失敗したものは飛ばす */
export async function interruptNotePost(data: NotePostData): Promise<NotePostData> {
	let result = data;
	for (const interruptor of getPluginHandlers('note_post_interruptor')) {
		try {
			result = await interruptor.handler(deepClone(result)) as NotePostData;
		} catch (err) {
			console.error(err);
		}
	}
	return result;
}
