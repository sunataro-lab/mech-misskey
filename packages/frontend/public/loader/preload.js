/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

'use strict';

// 起動に要るファイルを、まとめて先に読み始める（Mech-Misskey で追加）。import の入れ子を順にたどるのを待たない。
// HTML の中の script は、それより前にある stylesheet が届くまで動かないので、boot.js とは分けて stylesheet より前に置く。
// 先読みに失敗したときの扱いは、boot.js の import に任せる
(() => {
	try {
		const signedIn = localStorage.getItem('account') != null;
		// トップの起動画面の説明文は、ログインしていない人にだけ出す。見た目は style.css の splashAbout
		if (!signedIn) document.documentElement.dataset.mechVisitor = '';

		if (PRELOADS == null) return;

		// 言語の決め方は boot.js と同じ。保存しておくので、boot.js もこれを使う
		let lang = localStorage.getItem('lang');
		if (!LANGS.includes(lang)) {
			lang = LANGS.includes(navigator.language) ? navigator.language : LANGS.find(x => x.split('-')[0] === navigator.language) ?? 'en-US';
			localStorage.setItem('lang', lang);
		}

		const extra = signedIn ? PRELOADS.signedIn : location.pathname === '/' ? PRELOADS.entrance : [];
		// フォントは大きいので、JS と CSS のあとにする
		const files = [...PRELOADS.startup, ...extra].sort((a, b) => a.endsWith('.woff2') - b.endsWith('.woff2'));
		for (const file of files) {
			const link = document.createElement('link');
			if (file.endsWith('.js')) {
				link.rel = 'modulepreload';
			} else {
				link.rel = 'preload';
				link.as = file.endsWith('.css') ? 'style' : 'font';
				link.crossOrigin = 'anonymous'; // Vite が CSS を読むときの形と、フォントの決まりに合わせる。合わないと二重に読まれる
			}
			link.href = `/vite/${file.replace('scripts', lang)}`;
			document.head.appendChild(link);
		}
	} catch (err) {
		console.error(err);
	}
})();
