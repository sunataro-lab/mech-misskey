/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 押して動かす MFM（mech.6 の熱伝導・2 自由度・二重振り子）の時間の進め方（Mech-Misskey で追加）。
// 押したときだけ動き、画面の外では止まり、部品が消えたら止める。経過時間は 0.05 秒で頭打ち（裏にいた分は飛ばす）。
// 押して始めるので、動きを減らす設定でも動かす（mech.3・mech.4 と同じ扱い）

import { onUnmounted, ref, watch } from 'vue';
import type { Ref } from 'vue';

export function usePlayLoop(el: Readonly<Ref<Element | null | undefined>>, step: (dt: number) => boolean): { playing: Ref<boolean>; toggle: () => void; play: () => void; pause: () => void } {
	const playing = ref(false);
	let visible = false;
	let raf: number | null = null;
	let last: number | null = null;
	let observer: IntersectionObserver | null = null;

	function frame(now: number) {
		raf = null;
		if (!playing.value || !visible) {
			last = null;
			return;
		}
		if (last != null) {
			const dt = Math.min((now - last) / 1000, 0.05);
			if (!step(dt)) {
				playing.value = false;
				last = null;
				return;
			}
		}
		last = now;
		raf = window.requestAnimationFrame(frame);
	}

	function schedule() {
		if (raf == null && playing.value && visible) {
			last = null;
			raf = window.requestAnimationFrame(frame);
		}
	}

	watch(el, (e) => {
		observer?.disconnect();
		observer = null;
		if (e == null) return;
		if (typeof IntersectionObserver === 'undefined') {
			visible = true;
			schedule();
			return;
		}
		observer = new IntersectionObserver((entries) => {
			visible = entries.some(entry => entry.isIntersecting);
			schedule();
		});
		observer.observe(e);
	}, { immediate: true });

	onUnmounted(() => {
		observer?.disconnect();
		observer = null;
		if (raf != null) window.cancelAnimationFrame(raf);
		raf = null;
		playing.value = false;
	});

	return {
		playing,
		play: () => { playing.value = true; schedule(); },
		pause: () => { playing.value = false; },
		toggle: () => { playing.value = !playing.value; schedule(); },
	};
}
