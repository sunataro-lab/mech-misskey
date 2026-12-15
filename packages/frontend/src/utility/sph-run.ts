/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// SPH の MFM の「流す・止める」（Mech-Misskey で追加。mech.9）。
// 見えたら初めの粒子の並びだけを描き（計算はしない）、押したときだけ計算する。
// 画面の外に出たとき・タブが隠れたとき・部品が消えたときは計算を止める（再開はせず、押すと初めから）

import { onUnmounted, ref, shallowRef, watch } from 'vue';
import type { Ref, ShallowRef } from 'vue';
import { createRun } from '@/utility/sph-cases.js';
import type { SphInfo, SphRequest, SphSnapshot } from '@/utility/sph-cases.js';
import { startSph } from '@/utility/sph-client.js';
import type { SphEnd, SphJob } from '@/utility/sph-client.js';

/** idle: まだ流していない、running: 計算中、hidden: 見えなくなったので止めた、ほかは SphEnd */
export type SphState = 'idle' | 'running' | 'hidden' | SphEnd;

export function useSphRun(el: Readonly<Ref<Element | null | undefined>>, req: SphRequest | null, onFrame?: (s: SphSnapshot) => void): {
	info: ShallowRef<SphInfo | null>;
	snapshot: ShallowRef<SphSnapshot | null>;
	state: Ref<SphState>;
	prepare: () => void;
	start: () => void;
	stop: () => void;
} {
	const info = shallowRef<SphInfo | null>(null);
	const snapshot = shallowRef<SphSnapshot | null>(null);
	const state = ref<SphState>('idle');
	let job: SphJob | null = null;
	let observer: IntersectionObserver | null = null;

	/** 初めの並びを描くために作る（粒子の数は読み取りの時点で上限の中に収まっている） */
	function prepare() {
		if (req == null || info.value != null) return;
		const run = createRun(req);
		if (run == null) return;
		info.value = run.info;
		snapshot.value = run.snapshot();
	}

	function finish(next: SphState) {
		const j = job;
		job = null;
		if (j != null) {
			state.value = next;
			j.cancel();
		}
	}

	function start() {
		if (req == null) return;
		finish('cancelled');
		const j = startSph(req, {
			onInfo: (i, s) => { info.value = i; snapshot.value = s; onFrame?.(s); },
			onFrame: (s) => { snapshot.value = s; onFrame?.(s); },
		});
		job = j;
		state.value = 'running';
		j.promise.then((end) => {
			if (job !== j) return;
			job = null;
			state.value = end;
		});
	}

	function onVisibility() {
		if (window.document.visibilityState === 'hidden') finish('hidden');
	}

	watch(el, (e) => {
		observer?.disconnect();
		observer = null;
		if (e == null || typeof IntersectionObserver === 'undefined') return;
		observer = new IntersectionObserver((entries) => {
			if (!entries.some(entry => entry.isIntersecting)) finish('hidden');
		});
		observer.observe(e);
	}, { immediate: true });
	window.document.addEventListener('visibilitychange', onVisibility);

	onUnmounted(() => {
		observer?.disconnect();
		observer = null;
		window.document.removeEventListener('visibilitychange', onVisibility);
		finish('cancelled');
	});

	return { info, snapshot, state, prepare, start, stop: () => finish('cancelled') };
}
