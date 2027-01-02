/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { onActivated, onMounted, onUnmounted, readonly, ref } from 'vue';
import { ui } from '@@/js/config.js';
import type { Ref } from 'vue';
import { isSteamDay, nextMidnight, resetSteam } from '@/utility/mech-steam.js';
import { miLocalStorage } from '@/local-storage.js';

/**
 * 蒸気機関の日（Mech-Misskey で追加）の帯を出すか。4 月 1 日の間だけ true になる。
 * 開いたまま日付が変わったときも切り替える。アドレスに ?steam=1 を付けると、ほかの日でも試せる
 */
export function useMechSteam(): { shown: Readonly<Ref<boolean>>; turnOff: () => void } {
	const shown = ref(false);
	if (ui === 'deck') return { shown: readonly(shown), turnOff: () => {} };

	const trial = new URLSearchParams(window.location.search).get('steam') === '1';
	let off = false;
	let timer: number | null = null;

	function update(): void {
		if (timer != null) window.clearTimeout(timer);
		const now = new Date();
		const turnedOff = trial ? off : miLocalStorage.getItem('miux:mechSteamOffYear') === String(now.getFullYear());
		shown.value = (trial || isSteamDay(now)) && !turnedOff;
		// 端末が眠っていた分だけ遅れることがあるので、画面に戻ったときにも見直す
		timer = window.setTimeout(update, nextMidnight(now) - now.getTime() + 500);
	}

	function onVisibilityChange(): void {
		if (window.document.visibilityState === 'visible') update();
	}

	onMounted(() => {
		update();
		window.document.addEventListener('visibilitychange', onVisibilityChange);
	});
	onActivated(update);
	onUnmounted(() => {
		if (timer != null) window.clearTimeout(timer);
		window.document.removeEventListener('visibilitychange', onVisibilityChange);
	});

	return {
		shown: readonly(shown),
		/** その日は、この端末でもう出さない */
		turnOff: () => {
			off = true;
			if (!trial) miLocalStorage.setItem('miux:mechSteamOffYear', String(new Date().getFullYear()));
			resetSteam();
			update();
		},
	};
}
