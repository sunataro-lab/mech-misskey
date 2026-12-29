/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { url as localUrl } from '@@/js/config.js';
import { MediaProxy } from '@@/js/media-proxy.js';
import type * as Misskey from 'misskey-js';

/**
 * 小さく出すアイコンの URL（Mech-Misskey で追加）。メディアプロキシで縮めたものにする。
 * 元のまま返すものと、できる URL は、frontend の utility/small-icon.ts と同じにする
 */
export function getSmallIconUrl(iconUrl: string, type: 'avatar' | 'emoji', serverMetadata: Misskey.entities.MetaDetailed): string {
	if (!/^https?:\/\//.test(iconUrl)) return iconUrl;
	if (/\.svg(?:[?#]|$)/i.test(iconUrl)) return iconUrl;
	if (iconUrl.startsWith(`${serverMetadata.mediaProxy}/`)) return iconUrl;
	if (iconUrl.startsWith(`${localUrl}/`) && !iconUrl.startsWith(`${localUrl}/files/`)) return iconUrl;
	const proxied = new MediaProxy(serverMetadata, localUrl).getProxiedImageUrl(iconUrl, type);
	return type === 'avatar' ? `${proxied}&small=1` : proxied;
}

/** 小さく出すサーバーのアイコンの URL */
export function getInstanceIconUrl(serverMetadata: Misskey.entities.MetaDetailed): string {
	return serverMetadata.iconUrl ? getSmallIconUrl(serverMetadata.iconUrl, 'avatar', serverMetadata) : '/favicon.ico';
}
