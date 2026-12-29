<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 入口の画面の場面（Mech-Misskey で追加）。時刻で変わる空の前で、歯車が回り、傾けた 2 本の軌道を星とロケットが回る -->

<template>
<div :class="{ [$style.moving]: moving, [$style.paused]: !active, [$style.appear]: appear }">
	<div :class="$style.sky" :style="{ backgroundImage: sky.gradient }" aria-hidden="true">
		<svg v-if="sky.starOpacity > 0" :class="$style.stars" :style="{ opacity: sky.starOpacity }" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
			<circle v-for="(s, i) in STARS" :key="i" :cx="s.x * 1600" :cy="s.y * 1000" :r="s.r" :opacity="s.o" fill="#fff"/>
		</svg>
		<div v-if="sky.sunOpacity > 0" :class="$style.sun" :style="{ left: `${sky.sunX}%`, top: `max(${sky.sunY}%, 190px)`, opacity: sky.sunOpacity, '--sun': sky.sun }"></div>
	</div>

	<div :class="[$style.stage, narrow ? $style.strip : $style.wide]" aria-hidden="true">
		<div ref="sceneEl" :class="$style.scene">
			<!-- 重なりの順は orbitLayer() -->
			<div v-for="gear in gears" :key="gear.z" :class="$style.gear" :style="gear.place">
				<div :class="$style.spin" :style="gear.spin"></div>
			</div>
			<div :class="$style.lines" :style="{ zIndex: 100, backgroundImage: lines.back }"></div>
			<div :class="$style.lines" :style="{ zIndex: 1001, backgroundImage: lines.front }"></div>
			<div ref="starEl" :class="$style.star"></div>
			<canvas ref="rocketEl" :class="$style.rocket" :width="narrow ? 256 : 720" :height="narrow ? 256 : 720"></canvas>
		</div>
	</div>

	<!-- 帯が画面の外にある間は、止めるものが無く、カードにかぶるだけなので消す -->
	<button v-if="inView" v-tooltip="label" class="_button" :class="$style.button" type="button" :aria-label="label" @click="toggle" @keydown.enter.stop>
		<i :class="moving ? 'ti ti-player-pause' : 'ti ti-player-play'"></i>
	</button>
</div>
</template>

<script lang="ts" setup>
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue';
import type { CSSProperties } from 'vue';
import { i18n } from '@/i18n.js';
import { miLocalStorage } from '@/local-storage.js';
import { prefer } from '@/preferences.js';
import { cssRgb, localSun, skyColors, skyGradient, stars, sunPlace } from '@/utility/mech-sky.js';
import { ENTRANCE_MODULE, GEAR_DAY, GEAR_NIGHT, cssDataUri, entranceOrbits, flatGear, gearSize, gearTrain, orbitLines } from '@/utility/mech-entrance-art.js';
import { drawRocket, orbitAt, orbitLayer } from '@/utility/mech-rocket.js';

const emit = defineEmits<{
	/** 描いている途中で例外が出た */
	(ev: 'fail'): void;
}>();

/** 停止・再生のボタンで選んだほう。'on' か 'off'。押していなければ無い */
const CHOICE_KEY = 'miux:mechEntranceMotion';
const STARS = stars(80);
/** 1 周の秒数。軌道 1 本に 1 つずつ、内側を星、外側をロケットが回る */
const STAR_PERIOD = 34;
const ROCKET_PERIOD = 24;

const sceneEl = useTemplateRef('sceneEl');
const starEl = useTemplateRef('starEl');
const rocketEl = useTemplateRef('rocketEl');

//#region 動かすか
const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const reduce = ref(reduceQuery.matches);
/** 設定のままで動くか */
const movesByDefault = computed(() => prefer.r.animation.value && !reduce.value);
const saved = miLocalStorage.getItem(CHOICE_KEY);
const choice = ref<boolean | null>(saved === 'on' ? true : saved === 'off' ? false : null);
/** 動かす設定になっているか。押して選んだほうを、設定より優先する */
const moving = computed(() => choice.value ?? movesByDefault.value);

const pageVisible = ref(window.document.visibilityState !== 'hidden');
const activated = ref(true);
const inView = ref(true);
/** いま実際に動いているか。見えていない間は止める */
const active = computed(() => moving.value && pageVisible.value && activated.value && inView.value);

/** はじめから動くときだけ、歯車をゆっくり現す */
const appear = moving.value;

const label = computed(() => moving.value ? i18n.ts._mech._entrance.pause : i18n.ts._mech._entrance.play);

function toggle(): void {
	const next = !moving.value;
	if (next && movesByDefault.value) {
		// 設定のままで動くなら、選択を残さない。残すと、あとで動きを減らす設定にしても動き続ける
		choice.value = null;
		miLocalStorage.removeItem(CHOICE_KEY);
		return;
	}
	choice.value = next;
	miLocalStorage.setItem(CHOICE_KEY, next ? 'on' : 'off');
}

function onReduceChange(): void {
	reduce.value = reduceQuery.matches;
}
//#endregion

//#region 空。1 分に 1 回だけ計算し直す
const now = ref(new Date());
let timer: number | null = null;

const sky = computed(() => {
	const sun = localSun(now.value);
	const colors = skyColors(sun.altitude, sun.hourAngle < 0);
	const place = sunPlace(sun, sun.south);
	return {
		gradient: skyGradient(colors),
		sun: cssRgb(colors.sun),
		sunOpacity: colors.sunOpacity,
		starOpacity: colors.starOpacity,
		sunX: place.x,
		sunY: place.y,
	};
});

watch([pageVisible, activated], () => {
	if (timer != null) window.clearInterval(timer);
	timer = null;
	if (!pageVisible.value || !activated.value) return;
	now.value = new Date();
	timer = window.setInterval(() => { now.value = new Date(); }, 60_000);
}, { immediate: true });

function onVisibilityChange(): void {
	pageVisible.value = window.document.visibilityState !== 'hidden';
}
//#endregion

//#region 置き場所。広い画面ではカードの右、狭い画面ではカードの上の帯
const narrowQuery = window.matchMedia('(max-width: 1200px)');
const narrow = ref(narrowQuery.matches);

function onNarrowChange(): void {
	narrow.value = narrowQuery.matches;
}

/** 夜の色にするか（星がはっきり見えるころから）。夕方は昼の色のまま */
const night = computed(() => sky.value.starOpacity > 0.5);

/** 単位 --u の長さ */
const u = (v: number): string => `calc(var(--u) * ${v.toFixed(2)})`;
const image = (svg: string): string => `url("${cssDataUri(svg)}")`;

const lines = computed(() => ({ back: image(orbitLines(false, narrow.value)), front: image(orbitLines(true, narrow.value)) }));

const gears = computed(() => {
	const colors = night.value ? [GEAR_NIGHT.main, GEAR_NIGHT.upper, GEAR_NIGHT.amber] : [GEAR_DAY.mist, GEAR_DAY.pale, GEAR_DAY.amber];
	return gearTrain({ z: 40, period: 44 }, narrow.value
		? [{ z: 25, direction: -12 }, { z: 19, direction: 170 }]
		: [{ z: 25, direction: -50 }, { z: 19, direction: 40 }],
	).map((g, i) => {
		const size = gearSize(g.z) * ENTRANCE_MODULE;
		return {
			z: g.z,
			place: {
				left: u(g.x * ENTRANCE_MODULE - size / 2),
				top: u(g.y * ENTRANCE_MODULE - size / 2),
				width: u(size),
				height: u(size),
				rotate: `${g.rotation}deg`,
				// 奥と手前が入れ替わる所に掛かる歯車（広い画面の右上、帯の左）は、軌道の線と奥の物のうしろに置く
				zIndex: i === (narrow.value ? 2 : 1) ? 1 : 1000,
			} satisfies CSSProperties,
			spin: {
				backgroundImage: image(flatGear(g.z, colors[i], [8, 6, 5][i])),
				animationDuration: `${Math.abs(g.period)}s`,
				animationDirection: g.period < 0 ? 'reverse' : 'normal',
			} satisfies CSSProperties,
		};
	});
});
//#endregion

//#region 軌道を回る星とロケット
/** 場面の時刻 [s]。止まっている間は進めない。初めはロケットが手前の見やすい所にいる */
let clock = 17.5;
let lastFrame: number | null = null;
let raf: number | null = null;

function moveTo(el: HTMLElement, a: number, [x, y, z]: [number, number, number], scale = 1): void {
	el.style.transform = `translate(${u(x)}, ${u(y)}) scale(${scale.toFixed(3)})`;
	el.style.zIndex = String(orbitLayer(a, z));
}

function draw(): void {
	const orbits = entranceOrbits(narrow.value);
	if (starEl.value != null) {
		const a = -2 * Math.PI * (clock / STAR_PERIOD + 0.385);
		const { p } = orbitAt(orbits.star, a);
		moveTo(starEl.value, a, p, 1 + 0.2 * p[2] / orbits.star.radius);
	}
	const canvas = rocketEl.value;
	const ctx = canvas?.getContext('2d');
	if (canvas == null || ctx == null) return;
	const a = -2 * Math.PI * clock / ROCKET_PERIOD;
	const { p, u: heading } = orbitAt(orbits.rocket, a);
	const size = 0.92 * (1 + 0.26 * p[2] / orbits.rocket.radius);
	const px = canvas.width / 360;
	ctx.setTransform(px, 0, 0, px, canvas.width / 2, canvas.height / 2);
	ctx.clearRect(-180, -180, 360, 360);
	ctx.translate(-22 * size * heading[0], -22 * size * heading[1]); // 機体の真ん中を軌道の線に合わせる
	drawRocket(ctx, heading, clock * 0.55, size, 1 + 0.07 * Math.sin(clock * 23) + 0.05 * Math.sin(clock * 37));
	moveTo(canvas, a, p);
}

function onFrame(time: number): void {
	// 間が空いたとき（タブの切り替えなど）に飛ばないようにする
	if (lastFrame != null) clock += Math.min(0.1, (time - lastFrame) / 1000);
	lastFrame = time;
	try {
		draw();
	} catch (err) {
		// Vue の外で呼ばれるので、親の onErrorCaptured には届かない
		stopFrames();
		console.error(err);
		emit('fail');
		return;
	}
	raf = window.requestAnimationFrame(onFrame);
}

function stopFrames(): void {
	if (raf != null) window.cancelAnimationFrame(raf);
	raf = null;
	lastFrame = null;
}

onMounted(() => {
	draw();
	watch(active, (v) => {
		stopFrames();
		if (v) raf = window.requestAnimationFrame(onFrame);
	}, { immediate: true });
	// canvas の大きさが変わると中身が消えるので、描き直す
	watch(narrow, draw, { flush: 'post' });
});

onUnmounted(stopFrames);
//#endregion

//#region 見えているか
// 狭い画面の帯は、スクロールで画面の外に出たときと、狭くて出せないときに止める
let observer: IntersectionObserver | null = null;

onMounted(() => {
	if (typeof IntersectionObserver !== 'undefined' && sceneEl.value != null) {
		observer = new IntersectionObserver((entries) => {
			inView.value = entries[entries.length - 1].isIntersecting;
		});
		observer.observe(sceneEl.value);
	}
	window.document.addEventListener('visibilitychange', onVisibilityChange);
	narrowQuery.addEventListener('change', onNarrowChange);
	reduceQuery.addEventListener('change', onReduceChange);
});
//#endregion

onActivated(() => { activated.value = true; });
onDeactivated(() => { activated.value = false; });

onUnmounted(() => {
	if (timer != null) window.clearInterval(timer);
	timer = null;
	observer?.disconnect();
	observer = null;
	window.document.removeEventListener('visibilitychange', onVisibilityChange);
	narrowQuery.removeEventListener('change', onNarrowChange);
	reduceQuery.removeEventListener('change', onReduceChange);
});
</script>

<style lang="scss" module>
@keyframes spin {
	from { transform: rotate(0deg); }
	to { transform: rotate(360deg); }
}

@keyframes appear {
	from { opacity: 0; }
}

.sky {
	position: fixed;
	z-index: -1; // DOM ではカードの後にあるので、うしろへ回す
	inset: 0;
	overflow: clip;
	pointer-events: none; // 装飾レイヤ。ホイール操作を透過させる (issue #17680)
}

.stars {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
}

.sun {
	position: absolute;
	width: 72px;
	height: 72px;
	margin: -36px 0 0 -36px;
	border-radius: 50%;
	background: var(--sun);
	box-shadow: 0 0 40px 12px color(from var(--sun) srgb r g b / 0.55), 0 0 120px 40px color(from var(--sun) srgb r g b / 0.25);
}

.stage {
	z-index: -1;
	pointer-events: none;
	container-type: size;
}

.wide {
	position: fixed;
	inset: 0 0 0 558px; // 左は登録のカードの右の端
	overflow: clip;
}

.strip {
	// ページと一緒にスクロールする。左上のロゴと右上の GitHub の角を避ける
	position: absolute;
	top: 0;
	left: 140px;
	right: 82px;
	height: 85px;
}

.scene {
	--u: calc(min(56cqw, 54cqh) / 487); // 真ん中の歯車の直径が 487
	position: absolute;
	inset: 0;
	isolation: isolate;

	.strip > & {
		--u: calc(min(72cqh, 44cqw) / 487);

		@container (max-width: 130px) {
			display: none;
		}
	}
}

.gear,
.lines,
.star,
.rocket {
	position: absolute;
	translate: 50cqw 52cqh; // 場面の原点（真ん中の歯車の軸）

	.strip & {
		translate: 50cqw 50cqh;
	}
}

.gear {
	.appear > .stage > .scene > & {
		animation: appear 0.8s ease 0.2s backwards;
	}
}

.spin {
	width: 100%;
	height: 100%;
	background: center / contain no-repeat;
	animation: spin 70s linear infinite;

	.paused & {
		animation-play-state: paused;
	}
}

.lines {
	left: calc(var(--u) * -500);
	top: calc(var(--u) * -500);
	width: calc(var(--u) * 1000);
	height: calc(var(--u) * 1000);
	background: center / contain no-repeat;
}

.star,
.rocket {
	--k: 1;
	width: calc(var(--u) * var(--w));
	height: calc(var(--u) * var(--w));
	left: calc(var(--u) * var(--w) / -2);
	top: calc(var(--u) * var(--w) / -2);

	.strip & {
		--k: 1.25; // 帯では小さくなりすぎるので、少し大きめにする
	}

	.moving & {
		will-change: transform;
	}
}

.star {
	--w: calc(30 * var(--k));
	border-radius: 50%;
	background: radial-gradient(circle at 34% 28%, #fff, #f0a55c 55%, color-mix(in srgb, #f0a55c, #5a7fa8 45%));
}

.rocket {
	--w: calc(360 * var(--k));
}

.button {
	position: fixed;
	right: max(16px, env(safe-area-inset-right, 0px));
	bottom: max(16px, env(safe-area-inset-bottom, 0px));
	z-index: 2; // カードの中身（1）とサーバーの一覧より手前
	width: 36px;
	height: 36px;
	border-radius: 100%;
	color: var(--MI_THEME-fg);
	background: color(from var(--MI_THEME-panel) srgb r g b / 0.85);
	-webkit-backdrop-filter: var(--MI-blur, blur(15px));
	backdrop-filter: var(--MI-blur, blur(15px));

	&:hover {
		background: var(--MI_THEME-panel);
	}

	&:focus-visible {
		// 外側は時刻で色が変わる空なので、ボタンの内側に描く
		outline: solid 2px var(--MI_THEME-fg);
		outline-offset: -4px;
	}
}
</style>
