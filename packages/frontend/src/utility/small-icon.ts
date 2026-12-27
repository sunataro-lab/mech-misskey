/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { url as localUrl } from '@@/js/config.js';
import { instance } from '@/instance.js';
import { getProxiedImageUrl } from '@/utility/media-proxy.js';

/**
 * 小さく出すアイコン（サーバーのアイコン・ロールのバッジ）の URL。元の画像は大きいことが多いので、メディアプロキシで縮めたもの（avatar は高さ 192 px、emoji は 128 px）を使う。
 * プロキシを通すと出なくなったり粗くなったりするもの（相対の URL・SVG・すでにプロキシの URL・このサーバーの /files/ 以外）は元のまま返す。
 * 判定は backend の HtmlTemplateService の getSplashIconUrl と同じにする（同じ URL なら読み込みが 1 回で済む）
 */
export function getSmallIconUrl(iconUrl: string, type: 'avatar' | 'emoji'): string {
	if (!/^https?:\/\//.test(iconUrl)) return iconUrl;
	if (/\.svg(?:[?#]|$)/i.test(iconUrl)) return iconUrl;
	if (iconUrl.startsWith(`${instance.mediaProxy}/`)) return iconUrl;
	if (iconUrl.startsWith(`${localUrl}/`) && !iconUrl.startsWith(`${localUrl}/files/`)) return iconUrl;
	return type === 'avatar' ? `${getProxiedImageUrl(iconUrl, type)}&small=1` : getProxiedImageUrl(iconUrl, type);
}

/** ノートの一覧などに小さく出すアバターの URL。高さ 320 px のものを、192 px のものに替える。このサーバーのプロキシのアバターでなければ、そのまま返す */
export function getSmallAvatarUrl(avatarUrl: string): string {
	return avatarUrl.startsWith(`${localUrl}/proxy/avatar.webp?`) ? `${avatarUrl}&small=1` : avatarUrl;
}

/** 画面に小さく出すサーバーのアイコンの URL */
export function getInstanceIconUrl(): string {
	return instance.iconUrl ? getSmallIconUrl(instance.iconUrl, 'avatar') : '/favicon.ico';
}
