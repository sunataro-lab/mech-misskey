/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 起動のときにそろって読まれるモジュールを、場面ごとに 1 つのチャンクにまとめる（Mech-Misskey で追加）。
// まかせると、ほかのどのページと共有しているかで 1 KB 前後の JS と CSS に細かく分かれ、本数が増えて圧縮も効きにくくなる

import path from 'node:path';
import { normalizePath } from 'vite';

// モジュールの ID は、Windows でも / で区切られている
const root = normalizePath(path.resolve(import.meta.dirname, '..'));

type Group = {
	name: string;
	/** ここから静的な import でたどれるものを入れる。これ自身は別のチャンクに残し、manifest.json から引けるようにする */
	entries: string[];
	/** これ自身も入れるもの。多くのページが使う小さなものを、下の大きなグループに取られて一緒に読まれないようにする */
	modules: string[];
};

/** 前にあるものが先に取る。このファイルを変えたら、起動とトップの量を数え直す */
export const GROUPS: Group[] = [{
	name: 'startup',
	entries: ['src/_boot_.ts'],
	modules: ['src/components/MkInfo.vue', 'src/filters/number.ts'], // 入口でも使う
}, {
	name: 'shared',
	entries: [],
	modules: [
		'src/components/MkSwitch.vue', 'src/components/MkKeyValue.vue', 'src/components/MkPullToRefresh.vue', 'src/filters/bytes.ts',
		'src/utility/array.ts', 'src/utility/format-time-string.ts', 'src/utility/haptic.ts', 'src/utility/paginator.ts', '../frontend-shared/js/is-link.ts',
	],
}, {
	// ログインしていない人も、入口のタイムラインやノートのページで読む
	name: 'notes',
	entries: [],
	modules: ['src/components/MkStreamingNotesTimeline.vue'],
}, {
	name: 'signedIn',
	entries: ['src/pages/timeline.vue', 'src/ui/universal.vue', 'src/components/MkPostFormDialog.vue', 'src/components/MkEmojiPickerDialog.vue'],
	modules: [],
}];

type Context = { getModuleInfo(id: string): { importedIds: readonly string[] } | null };

export function assignStartupChunks(groups: Group[], ctx: Context, base = root): Map<string, string> {
	const assigned = new Map<string, string>();
	for (const { name, entries, modules } of groups) {
		const entryIds = new Set(entries.map(x => path.posix.join(base, x)));
		const seen = new Set([...entryIds, ...modules.map(x => path.posix.join(base, x))]);
		// Set は、回しているあいだに足したものも順に出てくる
		for (const id of seen) {
			for (const imported of ctx.getModuleInfo(id)?.importedIds ?? []) seen.add(imported);
		}
		for (const id of seen) {
			if (!assigned.has(id) && !entryIds.has(id)) assigned.set(id, name);
		}
	}
	return assigned;
}

const cache = new WeakMap<Context, Map<string, string>>();

// 1 つのグループで名前だけを変えると、先に作られたチャンクがほかの分まで抱えるので、グループを分ける
export const startupChunkGroups = GROUPS.map(({ name }) => ({
	name(id: string, ctx: Context): string | null {
		let assigned = cache.get(ctx);
		if (assigned == null) cache.set(ctx, assigned = assignStartupChunks(GROUPS, ctx));
		return assigned.get(id) === name ? name : null;
	},
}));
