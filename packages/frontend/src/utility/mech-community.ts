/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 投稿の画面の小さな足し（Mech-Misskey で追加。mech.11 の画面の改善 B）。
// 本家の MkPostForm には呼び出しを 1〜2 行だけ置き、判定と表はここに持つ（本家に合わせ直すときの衝突を減らすため）。
// ここは vue や os を読まない（bun の単体試験で読めるように）。確認の画面は mech-caption-prompt.ts

/** 分野のハッシュタグの候補（# は付けない。本家の最近使ったハッシュタグと同じ形） */
export const MECH_FIELD_HASHTAGS = [
	'材料力学', '流体力学', '熱力学', '機械力学', '制御', '機構',
	'機械要素', '設計製図', '加工', '航空宇宙', 'CAE', '計測',
] as const;

/** 候補の数の上限（最近使ったものと合わせて。datalist が長くなりすぎないように） */
export const HASHTAG_SUGGESTION_MAX = 64;

function normalizeTag(tag: string): string {
	return tag.trim().replace(/^#+/, '').toLowerCase();
}

/**
 * 最近使ったハッシュタグのあとに、分野の候補のうちまだ無いものを足す。
 * 最近使ったものの順は変えない。文字列でないものと空のものは落とす
 */
export function withFieldHashtags(recent: unknown): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	const push = (tag: unknown): void => {
		if (typeof tag !== 'string') return;
		const key = normalizeTag(tag);
		if (key === '' || seen.has(key) || out.length >= HASHTAG_SUGGESTION_MAX) return;
		seen.add(key);
		out.push(tag.trim().replace(/^#+/, ''));
	};
	if (Array.isArray(recent)) for (const t of recent) push(t);
	for (const t of MECH_FIELD_HASHTAGS) push(t);
	return out;
}

/** キャプションの確認の設定（この端末だけ。最初はオフ。2026-12-17 の決定） */
export const CAPTION_PROMPT_KEY = 'miux:mechCaptionPrompt';

/** 投稿済みのドライブのファイル（本家の DriveFile の要る所だけ） */
export type CaptionFile = { id: string; type: string; comment: string | null };
/** まだ上げていないファイル（本家の UploaderItem の要る所だけ） */
export type CaptionItem = { id: string; file: { type: string }; caption?: string | null };

export type MissingCaption =
	| { kind: 'file'; id: string; file: CaptionFile }
	| { kind: 'item'; id: string; item: CaptionItem };

function blank(s: string | null | undefined): boolean {
	return s == null || s.trim() === '';
}

/** キャプションの無い画像（動画・音声・ほかのファイルは数えない） */
export function missingCaptions(files: readonly CaptionFile[], items: readonly CaptionItem[]): MissingCaption[] {
	const out: MissingCaption[] = [];
	for (const f of files) {
		if (typeof f.type === 'string' && f.type.startsWith('image/') && blank(f.comment)) out.push({ kind: 'file', id: `f:${f.id}`, file: f });
	}
	for (const it of items) {
		if (typeof it.file?.type === 'string' && it.file.type.startsWith('image/') && blank(it.caption)) out.push({ kind: 'item', id: `i:${it.id}`, item: it });
	}
	return out;
}

/**
 * 1 つの投稿で確認は 1 回だけにするための覚え（聞いたファイルの印）。
 * 聞いたあとに「このまま投稿する」を選んで投稿が失敗し、もう一度押したときに同じことを聞かない
 */
export class AskedOnce {
	private asked = new Set<string>();
	constructor(private readonly max = 256) {}

	/** まだ聞いていないものが 1 つでもあれば true */
	shouldAsk(missing: readonly MissingCaption[]): boolean {
		return missing.some(m => !this.asked.has(m.id));
	}

	remember(missing: readonly MissingCaption[]): void {
		for (const m of missing) {
			if (this.asked.size >= this.max) this.asked.clear();
			this.asked.add(m.id);
		}
	}
}
