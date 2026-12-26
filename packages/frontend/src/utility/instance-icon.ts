/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { instance } from '@/instance.js';
import { getProxiedImageUrl } from '@/utility/media-proxy.js';

/**
 * 画面に小さく出すサーバーのアイコンの URL。元の画像は大きいことが多いので、メディアプロキシで縮めたものを使う。
 * 起動画面（backend の HtmlTemplateService）も同じ URL を使い、読み込みを 1 回で済ませる
 */
export function getInstanceIconUrl(): string {
	if (!instance.iconUrl) return '/favicon.ico';
	if (!/^https?:\/\//.test(instance.iconUrl)) return instance.iconUrl;
	return getProxiedImageUrl(instance.iconUrl, 'avatar');
}
