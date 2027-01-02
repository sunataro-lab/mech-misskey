<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- フォローの整理（Mech-Misskey で追加）。読むのは押してから。一覧はこのページの中だけに持つ -->
<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 700px;">
		<div class="_gaps">
			<div :class="$style.description">{{ i18n.ts._mech._following.description }}</div>

			<div ref="panel" class="_panel" :class="$style.panel">
				<MkLoading v-if="running" mini/>
				<div v-if="failed != null" role="alert" :class="$style.failed">{{ failed === 'partial' ? i18n.ts._mech._following.failed : i18n.ts._mech._following.failedFirst }}</div>
				<div v-if="running">{{ progressText(progress) }}</div>
				<!-- 読んでいる途中は、見える人数とは別に、ときどきだけ読み上げる -->
				<div role="status" :class="{ [$style.live]: running }">{{ statusText }}</div>
				<!-- 押し続けて始めるボタンと止めるボタンが入れ替わらないよう、キーの繰り返しは受けない -->
				<MkButton v-if="running" rounded @keydown.enter="ignoreRepeat" @click="stop">{{ i18n.ts._mech._following.stopHere }}</MkButton>
				<div v-else :class="$style.buttons">
					<MkButton v-if="!read.ended && !read.capped" primary rounded @keydown.enter="ignoreRepeat" @click="load(read)">{{ read.rows.length === 0 ? i18n.ts._mech._following.start : i18n.ts._mech._following.resume }}</MkButton>
					<MkButton v-if="read.rows.length > 0 || read.ended" rounded @keydown.enter="ignoreRepeat" @click="load(EMPTY_FOLLOWING)"><i class="ti ti-refresh"></i> {{ i18n.ts._mech._following.restart }}</MkButton>
				</div>
			</div>

			<template v-if="read.rows.length > 0">
				<div class="_panel" :class="$style.filters">
					<MkSelect v-model="sort" :items="sortItems">
						<template #label>{{ i18n.ts.sort }}</template>
					</MkSelect>
					<MkSelect v-model="days" :items="daysItems">
						<template #label>{{ i18n.ts._mech._following.lastNote }}</template>
					</MkSelect>
					<MkSelect v-model="host" :items="hostItems">
						<template #label>{{ i18n.ts.instances }}</template>
					</MkSelect>
					<MkSwitch v-model="notFollowedOnly" :class="$style.switch">{{ i18n.ts._mech._following.notFollowedOnly }}</MkSwitch>
				</div>

				<div :class="$style.note">{{ i18n.ts._mech._following.scope }}</div>

				<MkTab v-model="tab" :class="$style.tab" :tabs="tabs"/>

				<MkResult v-if="list.length === 0" type="empty" :text="i18n.ts.noUsers"/>
				<ul v-else class="_panel" :class="$style.list">
					<li v-for="row in list.slice(0, shown)" :key="row.id" :class="[$style.row, { [$style.unfollowed]: unfollowed.has(row.user.id) }]" :data-user-id="row.user.id">
						<MkA :to="userPage(row.user)" :class="$style.user">
							<MkAvatar :class="$style.avatar" :user="row.user"/>
							<span :class="$style.main">
								<span :class="$style.nameLine">
									<MkUserName :class="$style.name" :user="row.user" :nowrap="true"/>
									<i v-if="row.isLocked" v-tooltip="i18n.ts._mech._following.locked" class="ti ti-lock" role="img" :aria-label="i18n.ts._mech._following.locked"></i>
								</span>
								<span :class="$style.acct"><MkAcct :user="row.user"/></span>
								<span v-if="row.lastNoteAt != null" :class="$style.meta">{{ i18n.ts._mech._following.lastNote }} <MkTime :time="row.lastNoteAt"/></span>
								<span v-if="row.lastNoteAt == null || sort === 'followed'" :class="$style.meta">{{ i18n.ts._mech._following.followedAt }} <MkTime :time="row.followedAt"/></span>
								<span v-if="row.isFollowed" :class="$style.badge">{{ i18n.ts.followsYou }}</span>
							</span>
						</MkA>
						<span v-if="unfollowed.has(row.user.id)" :class="$style.done" tabindex="-1" data-done><i class="ti ti-check"></i> {{ i18n.ts._mech._following.unfollowed }}</span>
						<MkButton v-else danger rounded :class="$style.button" :wait="busy === row.user.id" :disabled="busy != null" :aria-label="i18n.tsx._mech._following.unfollowUser({ name: nameOf(row) })" @click="unfollow(row)">{{ i18n.ts.unfollow }}</MkButton>
					</li>
				</ul>
				<MkButton v-if="list.length > shown" rounded :class="$style.more" @click="shown += FOLLOWING_SHOW">{{ i18n.ts.loadMore }}</MkButton>
			</template>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, nextTick, onDeactivated, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import { userPage } from '@@/js/user.js';
import type { FollowingRead, FollowingRow, FollowingSort } from '@/utility/mech-following.js';
import { EMPTY_FOLLOWING, FOLLOWING_DAYS, FOLLOWING_SHOW, limitedUntil, minutesUntil, readFollowing, selectFollowing, unfollowFailure } from '@/utility/mech-following.js';
import MkButton from '@/components/MkButton.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import MkTab from '@/components/MkTab.vue';
import number from '@/filters/number.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { discardHitokoto } from '@/utility/mech-hitokoto.js';
import { definePage } from '@/page.js';
import { ensureSignin } from '@/i.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';

const $i = ensureSignin();

const read = shallowRef<FollowingRead>(EMPTY_FOLLOWING);
/** 一覧に出している分を読み終えた時刻。日数はここから数える */
const readAt = ref(0);
const running = ref(false);
/** 失敗したとき、途中まで読めたか、1 人も読めなかったか */
const failed = ref<'partial' | 'none' | null>(null);
/** 読んでいる途中の人数 */
const progress = ref(0);
const panel = useTemplateRef('panel');

const sort = ref<FollowingSort>('oldest');
const days = ref(0);
const host = ref<'all' | 'local' | 'remote'>('all');
const notFollowedOnly = ref(false);
const tab = ref<'dated' | 'undated'>('dated');
const shown = ref(FOLLOWING_SHOW);

const sortItems = [
	{ value: 'oldest' as const, label: i18n.ts._mech._following.sortOldest },
	{ value: 'newest' as const, label: i18n.ts._mech._following.sortNewest },
	{ value: 'followed' as const, label: i18n.ts._mech._following.sortFollowed },
];
const daysItems = [
	{ value: 0, label: i18n.ts.all },
	...FOLLOWING_DAYS.map(n => ({ value: n as number, label: i18n.tsx._mech._following.olderThan({ n: number(n) }) })),
];
const hostItems = [
	{ value: 'all' as const, label: i18n.ts.all },
	{ value: 'local' as const, label: i18n.ts.local },
	{ value: 'remote' as const, label: i18n.ts.remote },
];

const selected = computed(() => selectFollowing(read.value.rows, {
	sort: sort.value,
	days: days.value,
	host: host.value,
	notFollowedOnly: notFollowedOnly.value,
}, readAt.value));
const list = computed(() => selected.value[tab.value]);
const tabs = computed(() => [
	{ key: 'dated' as const, label: i18n.tsx._mech._following.dated({ n: number(selected.value.dated.length) }) },
	{ key: 'undated' as const, label: i18n.tsx._mech._following.undated({ n: number(selected.value.undated.length) }) },
]);

watch([sort, days, host, notFollowedOnly, tab], () => {
	shown.value = FOLLOWING_SHOW;
});

function progressText(n: number): string {
	return i18n.tsx._mech._following.progress({ n: number(n), total: number(Math.max($i.followingCount, n)) });
}

/** 読んでいる途中は、この人数ごとに読み上げる */
const ANNOUNCE_EVERY = 500;

const statusText = computed(() => {
	if (running.value) {
		const n = Math.floor(progress.value / ANNOUNCE_EVERY) * ANNOUNCE_EVERY;
		return n === 0 ? '' : progressText(n);
	}
	const { rows, ended, capped } = read.value;
	const n = number(rows.length);
	if (capped) return i18n.tsx._mech._following.capped({ n });
	if (ended) return i18n.tsx._mech._following.loaded({ n });
	return rows.length > 0 ? i18n.tsx._mech._following.partial({ n }) : '';
});

let abort: AbortController | null = null;

/** base の続きから読む。EMPTY_FOLLOWING を渡すと最初から読み直す */
async function load(base: FollowingRead): Promise<void> {
	if (running.value) return;
	const controller = new AbortController();
	abort = controller;
	running.value = true;
	failed.value = null;
	progress.value = base.rows.length;
	// 押したボタンが消えるので、フォーカスは代わりに出るボタンに移す
	moveFocus();
	const result = await readFollowing(base, {
		signal: controller.signal,
		fetchPage: params => misskeyApi('users/following', { userId: $i.id, ...params }, undefined, controller.signal),
		onProgress: count => progress.value = count,
		pause: () => new Promise(resolve => window.setTimeout(resolve, 50)),
	});
	failed.value = result.status !== 'failed' ? null : result.read.rows.length > 0 ? 'partial' : 'none';
	// 読み直しで 1 人も読めなかったら、前の一覧を残す
	if (result.status === 'done' || result.read.rows.length > 0) {
		if (base.rows.length === 0) {
			unfollowed.value = new Set();
			shown.value = FOLLOWING_SHOW;
		}
		read.value = result.read;
		readAt.value = Date.now();
	}
	moveFocus();
	running.value = false;
}

function moveFocus(): void {
	const active = window.document.activeElement;
	if (active == null || !panel.value?.contains(active)) return;
	nextTick(() => panel.value?.querySelector('button')?.focus());
}

/** 止める。読めた分は見られて、続きからも読める */
function stop(): void {
	abort?.abort();
}

function ignoreRepeat(ev: KeyboardEvent): void {
	if (ev.repeat) ev.preventDefault();
}

onDeactivated(stop);
onUnmounted(stop);

/** 解除した人。すぐには一覧から消さない */
const unfollowed = ref(new Set<string>());
/** 解除しているところの人 */
const busy = ref<string | null>(null);
/** 回数の上限に当たったとき、次に解除できる時刻。上限に当たった要求も回数に数えられるので、それまでは送らない */
let blockedUntil = 0;

function nameOf(row: FollowingRow): string {
	return row.user.name || row.user.username;
}

function alertLimited(): void {
	os.alert({
		type: 'warning',
		text: i18n.tsx._mech._following.limited({ n: number(minutesUntil(blockedUntil, Date.now())) }),
	});
}

async function unfollow(row: FollowingRow): Promise<void> {
	if (busy.value != null) return;
	if (Date.now() < blockedUntil) return alertLimited();
	const id = row.user.id;
	busy.value = id;
	try {
		const { canceled } = await os.confirm({
			type: 'warning',
			text: [
				i18n.tsx.unfollowConfirm({ name: nameOf(row) }),
				...(row.isLocked ? [i18n.ts._mech._following.lockedConfirm] : []),
			].join('\n'),
		});
		if (canceled) return;
		await misskeyApi('following/delete', { userId: id }).catch(err => {
			// ほかの画面で先に解除していた
			if (unfollowFailure(err) !== 'notFollowing') throw err;
		});
		discardHitokoto(id);
		unfollowed.value.add(id);
		// 押したボタンが消えるので、フォーカスはその場所に残す
		nextTick(() => {
			const active = window.document.activeElement;
			if (active != null && active !== window.document.body) return;
			window.document.querySelector<HTMLElement>(`[data-user-id="${CSS.escape(id)}"] [data-done]`)?.focus();
		});
	} catch (err) {
		if (unfollowFailure(err) === 'limited') {
			blockedUntil = limitedUntil(err, Date.now());
			alertLimited();
		} else {
			os.alert({ type: 'error', text: i18n.ts._mech._following.unfollowFailed });
		}
	} finally {
		busy.value = null;
	}
}

definePage(() => ({
	title: i18n.ts._mech._following.title,
	icon: 'ti ti-users-minus',
}));
</script>

<style module lang="scss">
.description {
	opacity: 0.85;
}

.panel {
	position: relative;
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 12px;
	padding: 16px;
	text-align: center;
}

.live {
	position: absolute;
	overflow: hidden;
	width: 1px;
	height: 1px;
	clip-path: inset(50%);
	white-space: nowrap;
}

.failed {
	color: var(--MI_THEME-error);
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	gap: 12px;
}

.filters {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr));
	gap: 12px;
	padding: 16px;
}

.switch {
	grid-column: 1 / -1;
}

.note {
	font-size: 0.9em;
	opacity: 0.8;
}

.tab {
	overflow-wrap: anywhere;
}

.list {
	margin: 0;
	padding: 0;
	list-style: none;
}

.row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: flex-end;
	gap: 8px 12px;
	padding: 12px 16px;
	content-visibility: auto;
	contain-intrinsic-size: auto 90px;

	&:not(:last-child) {
		border-bottom: solid 0.5px var(--MI_THEME-divider);
	}
}

.user {
	display: flex;
	flex: 1 1 180px;
	gap: 12px;
	min-width: 0;

	&:hover {
		text-decoration: none;
	}

	.unfollowed > & {
		opacity: 0.6;
	}
}

.avatar {
	flex-shrink: 0;
	width: 42px;
	height: 42px;
}

.main {
	display: flex;
	flex: 1;
	flex-direction: column;
	align-items: flex-start;
	min-width: 0;
}

.nameLine {
	display: flex;
	align-items: center;
	gap: 4px;
	max-width: 100%;
}

.name {
	overflow: hidden;
	min-width: 0;
	text-overflow: ellipsis;
	font-weight: bold;
}

.acct {
	overflow: hidden;
	max-width: 100%;
	text-overflow: ellipsis;
	white-space: nowrap;
	font-size: 0.85em;
	opacity: 0.7;
}

.meta {
	font-size: 0.85em;
	opacity: 0.85;
}

.badge {
	margin-top: 4px;
	padding: 2px 8px;
	border-radius: 999px;
	font-size: 0.8em;
	color: var(--MI_THEME-accent);
	background: var(--MI_THEME-accentedBg);
}

.button {
	flex-shrink: 0;
	min-height: 40px;
}

.done {
	flex-shrink: 0;
	padding: 8px 14px;
	border-radius: 999px;
	opacity: 0.8;
}

.more {
	margin: 0 auto;
}
</style>
