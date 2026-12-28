/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 力学の砂場（Mech-Misskey で追加）の再生を、画面の部品につなぐ。編集のページと添付の帯で使う。
// 画面が隠れたとき・ほかのページに移ったとき・部品が消えたときに止める（押すまで再び動かさない）

import { onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import type { Ref } from 'vue';
import type { DynDoc } from '@/utility/dyn-model.js';
import type { DynPose } from '@/utility/dyn-edit.js';
import { DynPlayer, DynRecorder } from '@/utility/dyn-play.js';
import { DynSim, dynProblems } from '@/utility/dyn-solver.js';
import type { DynEnergy, DynStatus } from '@/utility/dyn-solver.js';
import { themeManager } from '@/theme.js';

/** 数とグラフを直す間隔 [ms]（図は毎コマ描く） */
const READOUT_MS = 100;

/** draw は図を描き直す関数。止まっている間も、始めの形に戻したときなどに呼ぶ */
export function useDynPlayer(doc: Readonly<Ref<DynDoc>>, draw: () => void) {
	let player: DynPlayer | null = null;
	const recorder = shallowRef<DynRecorder | null>(null);
	const playing = ref(false);
	/** 始めの形から進めてあるか（最初に戻すまで、置き直せない） */
	const started = ref(false);
	const time = ref(0);
	const status = ref<DynStatus>('ok');
	const slow = ref(false);
	const speed = ref(1);
	const energy = shallowRef<DynEnergy | null>(null);
	/** グラフを描き直す合図 */
	const tick = ref(0);
	let readAt = -Infinity;

	function read(now = performance.now()): void {
		if (player == null) return;
		readAt = now;
		time.value = player.sim.t;
		energy.value = (player.sim as DynSim).energy();
		tick.value++;
	}

	function onFrame(): void {
		if (player == null) return;
		const now = performance.now();
		const ended = playing.value && !player.playing;
		playing.value = player.playing;
		status.value = player.sim.status;
		slow.value = player.slow;
		if (ended || !player.playing || now - readAt >= READOUT_MS) read(now);
		draw();
	}

	/** 計算を用意する。始められない形なら false */
	function prepare(): boolean {
		if (player != null) return true;
		const d = doc.value;
		if (d.bodies.length === 0 || dynProblems(d).length > 0) return false;
		const sim = new DynSim(d);
		const rec = new DynRecorder(d.bodies.length);
		rec.push(sim);
		player = new DynPlayer(sim, d.bodies.length, { onStep: () => rec.push(sim), onFrame });
		player.speed = speed.value;
		recorder.value = rec;
		status.value = sim.status;
		read();
		return true;
	}

	function play(): void {
		if (window.document.hidden || !prepare()) return;
		player?.play();
		playing.value = player?.playing ?? false;
		started.value ||= playing.value;
	}

	function pause(): void {
		if (player == null || !player.playing) return;
		player.pause();
		onFrame();
	}

	function step(): void {
		if (!prepare()) return;
		started.value = true;
		player?.stepOnce();
	}

	/** 最初に戻す */
	function reset(): void {
		const had = player != null;
		player?.pause();
		player = null;
		recorder.value = null;
		playing.value = false;
		started.value = false;
		slow.value = false;
		time.value = 0;
		status.value = 'ok';
		energy.value = null;
		readAt = -Infinity;
		if (had) draw();
	}

	/** 描くときの、物体の位置（始めの形のままなら undefined） */
	function pose(): ((i: number) => DynPose) | undefined {
		const p = player;
		return p == null ? undefined : i => p.pose(i);
	}

	watch(speed, v => {
		if (player != null) player.speed = v;
	});
	// 形を変えたら、始めから
	watch(doc, reset, { flush: 'sync' });

	function onVisibility(): void {
		if (window.document.hidden) pause();
	}

	/** 残っているだけのページでは描かない（戻ったときに描く） */
	let active = true;

	/** 図の色はテーマから取るので、止まっている間も描き直す */
	function onThemeChanged(): void {
		if (active) draw();
	}

	onMounted(() => {
		window.document.addEventListener('visibilitychange', onVisibility);
		themeManager.on('themeChanged', onThemeChanged);
	});
	onActivated(() => {
		active = true;
	});
	onDeactivated(() => {
		active = false;
		pause();
	});
	onUnmounted(() => {
		window.document.removeEventListener('visibilitychange', onVisibility);
		themeManager.off('themeChanged', onThemeChanged);
		player?.pause();
		player = null;
	});

	return { recorder, playing, started, time, status, slow, speed, energy, tick, play, pause, step, reset, pose };
}
