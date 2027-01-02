<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 実況モード（Mech-Misskey で追加）。タグの付いたノートを、字幕のように流す。判定と割り当ては utility/mech-live.ts -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 1200px;">
		<form v-if="tag === ''" class="_panel" :class="$style.form" @submit.prevent="openTag(tagInput)">
			<div :class="$style.description">{{ i18n.ts._mech._live.description }}</div>
			<MkInput v-model="tagInput" type="text" :placeholder="i18n.ts._mech._live.tagPlaceholder" :spellcheck="false" autocapitalize="off" @keydown.enter.stop>
				<template #label>{{ i18n.ts._mech._live.tag }}</template>
				<template #prefix><i class="ti ti-hash"></i></template>
			</MkInput>
			<MkButton type="submit" primary rounded :disabled="cleanTag(tagInput) === ''" @keydown.enter.stop><i class="ti ti-player-play"></i> {{ i18n.ts.start }}</MkButton>
			<div :class="$style.notes">
				<div>{{ i18n.ts._mech._live.onlyArrived }}</div>
				<div v-if="!store.s.realtimeMode">{{ i18n.ts._mech._live.connects }}</div>
			</div>
		</form>

		<div v-else class="_gaps_s">
			<!-- _pageContainer の中では position: fixed が画面いっぱいにならないので、広げたときだけ body に移す -->
			<Teleport to="body" :disabled="!filled">
				<div
					ref="viewEl"
					:class="[$style.view, { [$style.filled]: filled, [$style.black]: background === 'black', [$style.green]: background === 'green' }]"
					:style="filled ? { zIndex } : undefined"
					:role="filled ? 'dialog' : undefined"
					:aria-modal="filled ? 'true' : undefined"
					:aria-label="filled ? i18n.ts._mech._live.title : undefined"
				>
					<div v-if="loadFailed || disconnected" :class="$style.alerts">
						<MkInfo v-if="loadFailed" warn>
							{{ i18n.ts._mech._live.loadFailed }}
							<button class="_textButton" :class="$style.retry" type="button" @keydown.enter.stop @click="load">{{ i18n.ts.retry }}</button>
						</MkInfo>
						<MkInfo v-if="disconnected" warn>{{ i18n.ts._mech._live.disconnected }}</MkInfo>
					</div>

					<MkMechLiveStage
						v-if="moving"
						:class="$style.stage"
						:captions="flying"
						:layout="layout"
						:paused="paused || !live"
						:background="background"
						:message="stageMessage"
						@size="onSize"
						@measured="onMeasured"
						@grown="(id, width) => flow.grow(id, width)"
						@end="onEnd"
					/>

					<div :class="$style.controls" @keydown.enter.stop>
						<section v-if="others.length > 0" class="_panel" :class="$style.others" :aria-label="i18n.ts._mech._live.othersTitle">
							<div :class="$style.othersHeader">
								<div :class="$style.subtitle" role="heading" aria-level="2">{{ i18n.ts._mech._live.othersTitle }}</div>
								<button class="_button" :class="$style.close" type="button" :aria-label="i18n.ts.close" @click="others = []"><i class="ti ti-x"></i></button>
							</div>
							<div v-for="note in others.slice(0, othersShown)" :key="note.id" :class="$style.note"><MkNoteSimple :note="note"/></div>
							<MkButton v-if="others.length > othersShown" rounded :class="$style.more" @click="othersShown += OTHERS_PAGE">{{ i18n.ts.showMore }}</MkButton>
						</section>

						<div :class="$style.buttons">
							<MkButton rounded primary data-act="pause" @click="togglePause">
								<i :class="paused ? 'ti ti-player-play' : 'ti ti-player-pause'"></i> {{ paused ? i18n.ts._mech._live.resume : i18n.ts._mech._live.pause }}
							</MkButton>
							<MkButton rounded data-act="others" :disabled="overflowCount === 0" @click="openOthers">{{ i18n.tsx._mech._live.others({ n: overflowText }) }}</MkButton>
							<MkButton v-if="moving" ref="fillButton" rounded data-act="fill" @click="toggleFill">
								<i :class="filled ? 'ti ti-minimize' : 'ti ti-maximize'"></i> {{ filled ? i18n.ts._mech._live.exitFullscreen : i18n.ts._mech._live.fullscreen }}
							</MkButton>
							<div v-if="moving" :class="$style.backgrounds" role="group" :aria-label="i18n.ts.backgroundColor">
								<button
									v-for="b in BACKGROUNDS"
									:key="b"
									class="_button"
									type="button"
									:class="[$style.chip, { [$style.chipOn]: background === b }]"
									:aria-pressed="background === b"
									@click="background = b"
								>{{ backgroundName(b) }}</button>
							</div>
							<MkButton v-if="$i" rounded data-act="post" @click="post"><i class="ti ti-pencil"></i> {{ i18n.tsx._mech._live.post({ tag }) }}</MkButton>
						</div>
					</div>
				</div>
			</Teleport>

			<section v-if="!moving" :aria-label="i18n.ts._mech._live.stage">
				<div v-if="listed.length === 0" :class="$style.empty">{{ stageMessage }}</div>
				<div v-else class="_panel">
					<div v-for="note in listed" :key="note.id" :class="$style.note"><MkNoteSimple :note="note"/></div>
				</div>
			</section>

			<ul :class="$style.notes">
				<li>{{ i18n.ts._mech._live.onlyArrived }}</li>
				<li>{{ i18n.ts._mech._live.onlyPublic }}</li>
				<li>{{ i18n.ts._mech._live.restrictedPast }}</li>
				<li v-if="!store.s.realtimeMode">{{ i18n.ts._mech._live.connects }}</li>
				<li v-if="moving && $i">{{ i18n.ts._mech._live.notifications }}</li>
				<li v-if="!moving">{{ i18n.ts._mech._live.reduced }}</li>
			</ul>
			<div>
				<button class="_textButton" :class="$style.change" type="button" @keydown.enter.stop @click="changeTag"><i class="ti ti-hash"></i> {{ i18n.ts._mech._live.changeTag }}</button>
			</div>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import * as Misskey from 'misskey-js';
import { useDocumentVisibility } from '@@/js/use-document-visibility.js';
import type { Caption, LiveLayout } from '@/utility/mech-live.js';
import { LOAD_LIMIT, LiveFlow, MAX_OVERFLOW, TICK, cleanTag, isFlowable, layoutOf } from '@/utility/mech-live.js';
import { mutedWordsWithTimed } from '@/utility/mech-timed-mute.js';
import { checkNoteWordMute } from '@/utility/check-word-mute.js';
import { isFocusable } from '@/utility/focus.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { useGlobalEvent } from '@/events.js';
import { prefer } from '@/preferences.js';
import { useRouter } from '@/router.js';
import { useStream } from '@/stream.js';
import { definePage } from '@/page.js';
import { store } from '@/store.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import * as os from '@/os.js';
import MkMechLiveStage from '@/components/MkMechLiveStage.vue';
import MkNoteSimple from '@/components/MkNoteSimple.vue';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import MkInfo from '@/components/MkInfo.vue';

const BACKGROUNDS = ['theme', 'black', 'green'] as const;
/** 「ほか N 件」を開いたときに、1 度に並べる件数 */
const OTHERS_PAGE = 20;

const props = defineProps<{
	tag?: string;
}>();

const router = useRouter();
const tag = computed(() => cleanTag(props.tag));
const tagInput = ref('');

const moving = prefer.s.animation && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const flow = new LiveFlow(moving);

const flying = shallowRef<Caption[]>([]);
const listed = shallowRef<Misskey.entities.Note[]>([]);
const layout = shallowRef<LiveLayout | null>(null);
const overflowCount = ref(0);
const overflowDropped = ref(false);
/** 流れているものも、待っているものも無いか */
const idle = ref(true);
const flown = ref(false);
const others = shallowRef<Misskey.entities.Note[]>([]);
const othersShown = ref(OTHERS_PAGE);

const paused = ref(false);
const background = ref<typeof BACKGROUNDS[number]>('theme');
const loading = ref(false);
const loadFailed = ref(false);
const disconnected = ref(false);

const overflowText = computed(() => overflowDropped.value ? `${MAX_OVERFLOW}+` : overflowCount.value.toString());
/** 黒と緑は背景を抜くための色なので、1 件でも流したあとは何も出さない */
const stageMessage = computed(() => !idle.value || (flown.value && background.value !== 'theme') ? null : loading.value ? i18n.ts.loading : i18n.ts._mech._live.waiting);

/** 画面に映す。受け取るたびではなく、決まった間隔で呼ぶ。同じ値を入れても描き直さない */
function sync(): void {
	flying.value = flow.flying;
	listed.value = flow.listed;
	layout.value = flow.layout;
	overflowCount.value = flow.overflow.length;
	overflowDropped.value = flow.dropped;
	idle.value = flow.flying.length === 0 && flow.pendingCount === 0;
	if (flow.flying.length > 0) flown.value = true;
}

function backgroundName(b: typeof BACKGROUNDS[number]): string {
	switch (b) {
		case 'theme': return i18n.ts.theme;
		case 'black': return i18n.ts._mech._live.black;
		case 'green': return i18n.ts._mech._live.green;
	}
}

//#region 受け取る
const mutedWords = computed(() => $i == null ? [] : [...$i.mutedWords, ...$i.hardMutedWords]);

function isMuted(note: Misskey.entities.Note): boolean {
	return $i != null && checkNoteWordMute(note, $i, mutedWordsWithTimed(mutedWords.value, 'both')) !== false;
}

function canFlow(note: Misskey.entities.Note): boolean {
	return isFlowable(note, isMuted);
}

function receive(note: Misskey.entities.Note): void {
	if (canFlow(note)) flow.push(note);
}

/** 溜めている間に、隠す期限が来たものやミュートに当たるようになったものを除く */
function recheck(): void {
	recheckedAt = window.performance.now();
	flow.retain(canFlow);
	others.value = others.value.filter(canFlow);
}

let loadId = 0;

/** 直近のノートを読む。もう受け取ったものは flow が除く */
async function load(): Promise<void> {
	const id = ++loadId;
	loading.value = true;
	loadFailed.value = false;
	try {
		const notes = await misskeyApi('notes/search-by-tag', { tag: tag.value, limit: LOAD_LIMIT });
		if (id !== loadId) return;
		for (const note of notes.toReversed()) receive(note);
		tick();
	} catch {
		if (id === loadId) loadFailed.value = true;
	} finally {
		if (id === loadId) loading.value = false;
	}
}
//#endregion

//#region 画面に出ている間だけ、つないで動かす
const visibility = useDocumentVisibility();
const live = ref(false);
let active = false;
let connectedTag: string | null = null;
let connection: Misskey.IChannelConnection<Misskey.Channels['hashtag']> | null = null;
let stream: Misskey.IStream | null = null;
let timer: number | null = null;

/** 画面に残っているものを見直す間隔 */
const RECHECK = 60 * 1000;
let recheckedAt = 0;

function tick(): void {
	const now = window.performance.now();
	if (now - recheckedAt >= RECHECK) recheck();
	flow.tick(now);
	sync();
}

function onConnected(): void {
	// 切れていた間と、つながるまでの間の分を読む
	disconnected.value = false;
	load();
}

function onDisconnected(): void {
	disconnected.value = true;
}

function connect(): void {
	connectedTag = tag.value;
	live.value = true;
	recheck();
	flow.setFrozen(false, window.performance.now());
	// リアルタイムの更新を切っていても、このページではつなぐ
	stream = useStream();
	stream.on('_connected_', onConnected);
	stream.on('_disconnected_', onDisconnected);
	connection = stream.useChannel('hashtag', { q: [[tag.value]] });
	connection.on('note', receive);
	timer = window.setInterval(tick, TICK);
	load();
}

function disconnect(): void {
	connectedTag = null;
	live.value = false;
	disconnected.value = false;
	loadId++;
	loading.value = false;
	connection?.dispose();
	connection = null;
	stream?.off('_connected_', onConnected);
	stream?.off('_disconnected_', onDisconnected);
	stream = null;
	if (timer != null) window.clearInterval(timer);
	timer = null;
	flow.setFrozen(true, window.performance.now());
}

function update(): void {
	const wanted = active && visibility.value !== 'hidden' && tag.value !== '' ? tag.value : null;
	if (wanted === connectedTag) return;
	if (connectedTag != null) disconnect();
	if (wanted != null) connect();
}

watch(visibility, update, { flush: 'sync' });
watch(tag, () => {
	disconnect();
	flow.reset();
	flown.value = false;
	others.value = [];
	loadFailed.value = false;
	sync();
	update();
}, { flush: 'sync' });

function enter(): void {
	active = true;
	update();
}

function leave(): void {
	active = false;
	disconnect();
	// ページが外されると動きは初めからになるので、流れている途中のものは戻ってから流し直す
	flow.recall();
	sync();
	unfill();
}

onMounted(enter);
onActivated(enter);
onDeactivated(leave);
onUnmounted(leave);

useGlobalEvent('noteDeleted', id => {
	flow.remove(id);
	others.value = others.value.filter(n => n.id !== id);
	sync();
});
//#endregion

//#region 字幕を流す所から
function onSize(width: number, height: number): void {
	if (layout.value?.width === width && layout.value.height === height) return;
	flow.setLayout(layoutOf(width, height));
	sync();
}

function onMeasured(id: string, width: number): void {
	flow.settle(id, width);
	// 抜けるまでの時間を、描く前に直す
	sync();
}

function onEnd(id: string): void {
	flow.finish(id);
	sync();
}
//#endregion

//#region ボタン
function togglePause(): void {
	paused.value = !paused.value;
	flow.setPaused(paused.value, window.performance.now());
}

function openOthers(): void {
	recheck();
	others.value = [...flow.takeOverflow(), ...others.value].slice(0, MAX_OVERFLOW);
	othersShown.value = OTHERS_PAGE;
	sync();
}

function openTag(input: string): void {
	const next = cleanTag(input);
	if (next !== '') router.pushByPath(`/mech-live?tag=${encodeURIComponent(next)}`);
}

async function changeTag(): Promise<void> {
	const { canceled, result } = await os.inputText({ title: i18n.ts._mech._live.tag, default: tag.value });
	if (!canceled && result != null) openTag(result);
}

/** タグは本文に入れておく。カーソルは末尾に来るので、タグのあとに空白を置く */
function post(): void {
	os.post({ initialText: `#${tag.value} `, instant: true });
}
//#endregion

//#region 全画面。上に出るダイアログも見えるように、ページごと全画面にして、この部品を画面いっぱいに広げる
const viewEl = useTemplateRef('viewEl');
const fillButton = useTemplateRef('fillButton');
const filled = ref(false);
const zIndex = ref(0);
/** ブラウザの全画面にしたか。できない端末では、画面いっぱいに広げるだけ */
let fullscreen = false;

/** body に移すとフォーカスも動きも切れるので、どちらもやり直す */
async function afterMove(focus: boolean): Promise<void> {
	flow.recall();
	sync();
	await nextTick();
	if (focus) fillButton.value?.$el.focus();
}

function fill(): void {
	zIndex.value = os.claimZIndex('low');
	filled.value = true;
	window.addEventListener('keydown', onKeydown);
	window.document.addEventListener('fullscreenchange', onFullscreenChange);
	afterMove(true);
	// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
	window.document.documentElement.requestFullscreen?.().then(() => {
		if (filled.value) fullscreen = true;
		else window.document.exitFullscreen();
	}).catch(() => {});
}

function unfill(): void {
	if (!filled.value) return;
	// ダイアログは、開いたときに隣にあった要素の inert を、閉じるときに隣にある要素だけ外す。
	// 出たまま戻すと隣でなくなるので、ここで外す。戻した先は、ダイアログが周りごと inert にしている
	const covered = isCovered();
	if (viewEl.value != null) viewEl.value.inert = false;
	filled.value = false;
	window.removeEventListener('keydown', onKeydown);
	window.document.removeEventListener('fullscreenchange', onFullscreenChange);
	if (fullscreen && window.document.fullscreenElement != null) window.document.exitFullscreen().catch(() => {});
	fullscreen = false;
	afterMove(!covered);
}

function toggleFill(): void {
	if (filled.value) unfill();
	else fill();
}

function onFullscreenChange(): void {
	if (fullscreen && window.document.fullscreenElement == null) unfill();
}

/** 上にダイアログが出ているか。ダイアログは、自分の外をすべて inert にする */
function isCovered(): boolean {
	return viewEl.value?.inert === true;
}

/** 全画面より上に出ている、通知やウィンドウの中か */
function isAbove(el: Element): boolean {
	for (let e: Element | null = el; e != null; e = e.parentElement) {
		if (Number(window.getComputedStyle(e).zIndex) >= zIndex.value) return true;
	}
	return false;
}

/**
 * Esc で戻し、Tab は後ろに隠れたページへ出ないように、端で折り返す。
 * focusTrap は使わない。body に移した要素とページの中のダイアログの両方が使うと、閉じたあとに inert が残る
 */
function onKeydown(ev: KeyboardEvent): void {
	const view = viewEl.value;
	if (view == null || ev.isComposing || isCovered()) return;
	if (ev.key === 'Escape') {
		if (ev.target === window.document.body || (ev.target instanceof Node && view.contains(ev.target))) unfill();
	} else if (ev.key === 'Tab') {
		const active = window.document.activeElement;
		const inside = active != null && view.contains(active);
		if (!inside && active != null && isAbove(active)) return;
		const items = [...view.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, summary, [tabindex]')];
		const first = items.find(isFocusable);
		const last = items.findLast(isFocusable);
		if (inside && active !== (ev.shiftKey ? first : last)) return;
		ev.preventDefault();
		(ev.shiftKey ? last : first)?.focus();
	}
}
//#endregion

definePage(() => ({
	title: tag.value === '' ? i18n.ts._mech._live.title : `${i18n.ts._mech._live.title} #${tag.value}`,
	icon: 'ti ti-broadcast',
}));
</script>

<style lang="scss" module>
.form {
	display: flex;
	flex-direction: column;
	align-items: flex-start;
	gap: 16px;
	max-width: 600px;
	margin: 0 auto;
	padding: 20px;

	> * {
		max-width: 100%;
	}
}

.description {
	overflow-wrap: anywhere;
}

.retry {
	padding: 8px;
}

.view {
	display: flex;
	flex-direction: column;
}

.stage {
	height: clamp(260px, 60svh, 720px);
	border-radius: var(--MI-radius);
}

.alerts {
	display: flex;
	flex-direction: column;
	gap: 8px;
	margin-bottom: 10px;
}

.filled {
	position: fixed;
	inset: 0;
	background: var(--MI_THEME-bg);
	color: var(--MI_THEME-fg);

	// 切り欠きの分は字幕を流さずに、流す所と同じ色で塗る（色は MkMechLiveStage と同じ）
	&.black {
		background: #000;
	}

	&.green {
		background: #00ff00;
	}

	.stage {
		flex: 1 1 0;
		height: auto;
		min-height: 0;
		margin: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px) 0 env(safe-area-inset-left, 0px);
		border-radius: 0;
	}

	.controls {
		padding: 8px max(12px, env(safe-area-inset-right, 0px)) max(8px, env(safe-area-inset-bottom, 0px)) max(12px, env(safe-area-inset-left, 0px));
		background: var(--MI_THEME-bg);
	}

	// 出たり消えたりしても流す所の高さが変わらないように、上に重ねる
	.alerts {
		position: absolute;
		z-index: 1;
		top: calc(8px + env(safe-area-inset-top, 0px));
		right: max(12px, env(safe-area-inset-right, 0px));
		left: max(12px, env(safe-area-inset-left, 0px));
		margin: 0;
	}

	// 下の欄の高さが変わると流れているものが初めからになるので、上に重ねる
	.others {
		position: absolute;
		z-index: 2;
		right: max(12px, env(safe-area-inset-right, 0px));
		bottom: 100%;
		left: max(12px, env(safe-area-inset-left, 0px));
		max-height: 60svh;
		margin: 0 0 8px;
		overflow: auto;
		overscroll-behavior: contain;
	}
}

.controls {
	position: relative;
	display: flex;
	flex-direction: column-reverse;
	padding: 10px 0 0;
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
}

.backgrounds {
	display: flex;
	gap: 4px;
}

.chip {
	min-height: 40px;
	padding: 0 14px;
	border-radius: 999px;
	background: var(--MI_THEME-buttonBg);

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:focus-visible {
		outline: solid 2px var(--MI_THEME-focus);
		outline-offset: 2px;
	}
}

.chipOn,
.chipOn:hover {
	background: var(--MI_THEME-accent);
	color: var(--MI_THEME-fgOnAccent);
}

.others {
	margin-top: 10px;
}

.othersHeader {
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding: 4px 4px 4px 16px;
}

.subtitle {
	font-weight: bold;
}

.close {
	width: 40px;
	height: 40px;

	&:focus-visible {
		outline: solid 2px var(--MI_THEME-focus);
		outline-offset: -2px;
	}
}

.note {
	container-type: inline-size;
	padding: 14px 16px;
	border-top: solid 0.5px var(--MI_THEME-divider);

	&:first-child {
		border-top: none;
	}
}

.more {
	margin: 12px auto;
}

.empty {
	padding: 32px 16px;
	text-align: center;
	opacity: 0.8;
}

.notes {
	margin: 0;
	padding-left: 1.4em;
	font-size: 0.9em;
	opacity: 0.8;
}

.form .notes {
	padding: 0;
}

.change {
	padding: 10px 0;
}
</style>
