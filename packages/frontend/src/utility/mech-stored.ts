/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 端末の保存が、ほかの画面で書き換わったことの受け渡し（Mech-Misskey で追加）。
// storage イベントは書いた側の文書には届かないので、同じタブの画面（本体とウィンドウなど）には、書いた側が知らせる

export type StoredWatch = {
	start(): void;
	stop(): void;
	/** 書いたあとに呼ぶ。自分には届かない */
	notify(key: string): void;
};

export function watchStored(onChange: (key: string) => void): StoredWatch {
	let notifying = false;
	const receive = (ev: StorageEvent) => {
		if (!notifying && ev.key != null) onChange(ev.key);
	};
	return {
		start: () => window.addEventListener('storage', receive),
		stop: () => window.removeEventListener('storage', receive),
		notify: (key) => {
			notifying = true;
			window.dispatchEvent(new StorageEvent('storage', { key }));
			notifying = false;
		},
	};
}
