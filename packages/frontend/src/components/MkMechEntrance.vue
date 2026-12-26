<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 入口の画面の場面（Mech-Misskey で追加）。時刻で変わる空の前で、歯車が回り、ロケットが右上へ飛び立つ -->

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
			<div v-for="gear in gears" :key="gear.z" :class="$style.gear" :style="gear.place">
				<div :class="[$style.spin, $style.body]" :style="gear.body">
					<!-- 上が青、下が黒の明るさは、歯車が回っても動かさない -->
					<div :class="[$style.spin, $style.shade]" :style="gear.shade"></div>
				</div>
				<svg :class="$style.spin" :style="gear.spin" :viewBox="gear.viewBox">
					<defs>
						<!-- 2 × 2 の綾織り。4 本で 1 組、1 段ごとに 1 本ずれる -->
						<pattern :id="`${id}-twill-${gear.z}`" width="2" height="2" patternUnits="userSpaceOnUse">
							<path d="M0 0h1v.5H0zM.5 .5h1v.5h-1zM1 1h1v.5H1zM1.5 1.5H2V2h-.5zM0 1.5h.5V2H0z" fill="#fff" opacity=".15"/>
							<path d="M0 .47h1M.5 .97h1M1 1.47h1M1.5 1.97H2M0 1.97h.5M1.03 0v.5M1.53 .5v.5M.03 1v.5M.53 1.5v.5" stroke="#000" stroke-width=".06" opacity=".3"/>
						</pattern>
					</defs>
					<path :d="gear.path" fill-rule="evenodd" :fill="`url(#${id}-twill-${gear.z})`" stroke="#9fd0f7" stroke-opacity=".8" stroke-width=".22" stroke-linejoin="round"/>
					<circle :r="gear.z / 2 - 2.2" fill="none" stroke="#9fd0f7" stroke-opacity=".35" stroke-width=".18"/>
				</svg>
			</div>
			<div :class="$style.heading">
				<div :class="[$style.rocket, { [$style.takeoff]: fromRest }]">
					<!-- 炎は別の svg にする（svg の中の要素を動かすと、毎コマ描き直しになる） -->
					<svg :class="$style.flame" :viewBox="ROCKET_VIEW.join(' ')"><path d="M-66-9C-88-13-106-6-124 0C-106 6-88 13-66 9Z" fill="#fff2b8"/></svg>
					<svg :viewBox="ROCKET_VIEW.join(' ')">
						<path v-for="(s, i) in ROCKET_SHAPES" :key="i" :d="s.d" :fill="s.fill"/>
					</svg>
				</div>
			</div>
		</div>
	</div>

	<!-- 帯が画面の外にある間は、止めるものが無く、カードにかぶるだけなので消す -->
	<button v-if="inView" v-tooltip="label" class="_button" :class="$style.button" type="button" :aria-label="label" @click="toggle" @keydown.enter.stop>
		<i :class="moving ? 'ti ti-player-pause' : 'ti ti-player-play'"></i>
	</button>
</div>
</template>

<script lang="ts" setup>
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, useId, useTemplateRef, watch } from 'vue';
import type { CSSProperties } from 'vue';
import { i18n } from '@/i18n.js';
import { miLocalStorage } from '@/local-storage.js';
import { prefer } from '@/preferences.js';
import { cssRgb, localSun, skyColors, skyGradient, stars, sunPlace } from '@/utility/mech-sky.js';
import { ROCKET_BODY, ROCKET_TAIL, ROCKET_VIEW, cssDataUri, entranceGearHoles, entranceGearOutline, entranceGears, gearHalfSize } from '@/utility/mech-entrance-art.js';

/** 停止・再生のボタンで選んだほう。'on' か 'off'。押していなければ無い */
const CHOICE_KEY = 'miux:mechEntranceMotion';
const STARS = stars(80);
const ROCKET_SHAPES = [...ROCKET_TAIL, ...ROCKET_BODY];

const id = useId();
const sceneEl = useTemplateRef('sceneEl');

//#region 動かすか
const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const reduce = ref(reduceQuery.matches);
const saved = miLocalStorage.getItem(CHOICE_KEY);
const choice = ref<boolean | null>(saved === 'on' ? true : saved === 'off' ? false : null);
/** 動かす設定になっているか。押して選んだほうを、設定より優先する */
const moving = computed(() => choice.value ?? (prefer.r.animation.value && !reduce.value));

const pageVisible = ref(window.document.visibilityState !== 'hidden');
const activated = ref(true);
const inView = ref(true);
/** いま実際に動いているか。見えていない間は止める */
const active = computed(() => moving.value && pageVisible.value && activated.value && inView.value);

/** はじめから動くときだけ、歯車をゆっくり現す */
const appear = moving.value;
/** 1 枚の絵から動かしたときは、ロケットをその場から飛ばす */
const fromRest = ref(false);

const label = computed(() => moving.value ? i18n.ts._mech._entrance.pause : i18n.ts._mech._entrance.play);

function toggle(): void {
	const next = !moving.value;
	choice.value = next;
	miLocalStorage.setItem(CHOICE_KEY, next ? 'on' : 'off');
}

watch(moving, (v) => { fromRest.value = v; });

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

const gears = computed(() => entranceGears(narrow.value
	? [{ z: 14, direction: -12 }, { z: 18, direction: 170 }]
	: [{ z: 14, direction: -40 }, { z: 18, direction: 50 }],
).map((g) => {
	const half = gearHalfSize(g.z);
	const path = entranceGearOutline(g.z, g.rotation) + entranceGearHoles(g.z, g.rotation);
	const viewBox = `${-half} ${-half} ${2 * half} ${2 * half}`;
	const mask = `url("${cssDataUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"><path fill-rule="evenodd" d="${path}"/></svg>`)}")`;
	const spin = (reverse: boolean): CSSProperties => ({
		animationDuration: `${Math.abs(g.period)}s`,
		animationDirection: (g.period < 0) === reverse ? 'normal' : 'reverse',
	});
	return {
		z: g.z,
		path,
		viewBox,
		// --m はモジュール 1 の長さ
		place: {
			left: `calc(50% + var(--m) * ${g.x - half})`,
			top: `calc(50% + var(--m) * ${g.y - half})`,
			width: `calc(var(--m) * ${2 * half})`,
			height: `calc(var(--m) * ${2 * half})`,
		} satisfies CSSProperties,
		body: { ...spin(false), maskImage: mask, WebkitMaskImage: mask } satisfies CSSProperties,
		shade: spin(true),
		spin: spin(false),
	};
}));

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

// 飛ぶのは初めの 3.4 秒。残りは画面の外で待つ
@keyframes fly {
	0% { transform: translateX(var(--from)); animation-timing-function: cubic-bezier(0.35, 0.2, 0.75, 0.65); }
	22% { transform: translateX(var(--to)); }
	100% { transform: translateX(var(--to)); }
}

@keyframes takeoff {
	from { transform: translateX(0); }
	to { transform: translateX(var(--to)); }
}

@keyframes flame {
	from { transform: scaleX(0.8); }
	to { transform: scaleX(1.25); }
}

.sky {
	position: fixed;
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
	--d: min(56cqw, 52cqh); // 大きい歯車の直径
	--m: calc(var(--d) / 30);
	--from: calc(-64cqh - var(--d) * 0.35);
	--to: calc(64cqh + var(--d));
	position: absolute;
	inset: 0;

	.strip > & {
		--d: min(82cqh, 44cqw);
		--from: calc(var(--d) * -2);
		--to: calc(var(--d) * 2.6);

		@container (max-width: 130px) {
			display: none;
		}
	}
}

.gear {
	position: absolute;

	.appear > .stage > .scene > & {
		animation: appear 0.8s ease 0.2s backwards;
	}

	> svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		overflow: visible;
	}
}

.spin {
	animation: spin 70s linear infinite;

	.paused & {
		animation-play-state: paused;
	}
}

.body {
	position: absolute;
	inset: 0;
	mask-size: 100% 100%;
}

.shade {
	position: absolute;
	inset: 0;
	border-radius: 50%;
	background: linear-gradient(180deg, #49a8f0 4%, #2468b8 34%, #17325e 62%, #0c111b 92%);
}

.heading {
	position: absolute;
	left: 50%;
	top: 50%;
	width: 0;
	height: 0;
	transform: rotate(-54deg);
}

.rocket {
	--w: calc(var(--d) * 1.15);
	position: absolute;
	width: var(--w);
	height: calc(var(--w) * 132 / 424);
	// 本体の真ん中を原点に合わせる（絵の範囲は ROCKET_VIEW）
	left: calc(var(--w) * -322 / 424);
	top: calc(var(--w) * -66 / 424);

	> svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}

	.moving & {
		animation: fly 15.5s linear 0.9s infinite backwards;

		&.takeoff {
			animation: takeoff 1.8s cubic-bezier(0.5, 0, 0.85, 0.6) forwards, fly 15.5s linear 13s infinite;
		}
	}

	.moving.paused & {
		animation-play-state: paused;
	}
}

.flame {
	transform-origin: calc((322 - 66) / 424 * 100%) 50%; // 噴き出し口
	visibility: hidden;

	.moving & {
		visibility: visible;
		animation: flame 0.14s ease-in-out infinite alternate;
	}

	.moving.paused & {
		animation-play-state: paused;
	}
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
