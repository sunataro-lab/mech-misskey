/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 格子法の CFD の「流す・止める」（Mech-Misskey で追加。2026.12.0-mech.6）。$[cfd] と /mech-cfd で使う。
// 見えたら初めの形だけを描き（流体は解かない）、押したときだけ Worker で解く。Worker が無ければ流さない。
// 画面の外に出たとき・タブが隠れたとき・部品が消えたときは止める（再開はせず、押すと初めから）。止めても最後の様子は残す

import { onUnmounted, ref, shallowRef, watch } from 'vue';
import type { Ref, ShallowRef } from 'vue';
import { CFD_MAX_MS, prepareCfd } from '@/utility/cfd-cases.js';
import type { CfdInfo, CfdInput, CfdSnapshot } from '@/utility/cfd-cases.js';
import { prepareSketch } from '@/utility/cfd-sketch.js';
import type { SketchFlowInput } from '@/utility/cfd-sketch-plan.js';
import { startCfd } from '@/utility/sph-client.js';
import type { SphJob } from '@/utility/sph-client.js';
import type { SphState } from '@/utility/sph-run.js';

export function useCfdRun(el: Readonly<Ref<Element | null | undefined>>, req: () => CfdInput | SketchFlowInput | null, onFrame?: (s: CfdSnapshot) => void): {
	info: ShallowRef<CfdInfo | null>;
	snapshot: ShallowRef<CfdSnapshot | null>;
	state: Ref<SphState>;
	/** 初めの形を描く（入力が変わったときも呼ぶ。流している途中なら止める） */
	prepare: () => void;
	start: () => void;
	stop: () => void;
} {
	const info = shallowRef<CfdInfo | null>(null);
	const snapshot = shallowRef<CfdSnapshot | null>(null);
	const state = ref<SphState>('idle');
	let job: SphJob | null = null;
	let observer: IntersectionObserver | null = null;

	function finish(next: SphState) {
		const j = job;
		job = null;
		if (j != null) {
			state.value = next;
			j.cancel();
		}
	}

	function prepare() {
		finish('cancelled');
		state.value = 'idle';
		const input = req();
		const p = input == null ? null : input.kind === 'sketch' ? prepareSketch(input) : prepareCfd(input);
		info.value = p?.info ?? null;
		snapshot.value = p?.snapshot ?? null;
	}

	function start() {
		const input = req();
		if (input == null) return;
		finish('cancelled');
		const j = startCfd(input, CFD_MAX_MS, {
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
