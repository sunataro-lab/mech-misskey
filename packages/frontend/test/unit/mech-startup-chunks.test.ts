/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 起動のときに読むモジュールを、場面ごとのチャンクに分ける決まり

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { GROUPS, assignStartupChunks } from '../../lib/startup-chunks.js';

describe('assignStartupChunks', () => {
	const graph: Record<string, string[]> = {
		'/r/boot.ts': ['/r/os.ts', '/r/a.ts'],
		'/r/os.ts': ['/r/a.ts'],
		'/r/a.ts': ['/r/os.ts'], // 循環していても止まる
		'/r/notes.vue': ['/r/note.vue', '/r/small.ts'],
		'/r/note.vue': ['/r/os.ts'],
		'/r/timeline.vue': ['/r/notes.vue', '/r/form.vue', '/r/small.ts'],
	};
	const ctx = { getModuleInfo: (id: string) => id in graph ? { importedIds: graph[id] } : null };
	const run = (groups: Parameters<typeof assignStartupChunks>[0]) => Object.fromEntries(assignStartupChunks(groups, ctx, '/r'));

	test('前のグループが先に取り、入口そのものはどこにも入らない', () => {
		expect(run([
			{ name: 'startup', entries: ['boot.ts'], modules: [] },
			{ name: 'shared', entries: [], modules: ['small.ts'] },
			{ name: 'notes', entries: [], modules: ['notes.vue'] },
			{ name: 'signedIn', entries: ['timeline.vue'], modules: [] },
		])).toEqual({
			'/r/os.ts': 'startup', '/r/a.ts': 'startup',
			'/r/small.ts': 'shared',
			'/r/notes.vue': 'notes', '/r/note.vue': 'notes',
			'/r/form.vue': 'signedIn',
		});
	});

	test('名前を挙げたファイルが、全部ある', () => {
		const root = resolve(import.meta.dirname, '../..');
		const files = GROUPS.flatMap(x => [...x.entries, ...x.modules]);
		expect(files.length).toBeGreaterThan(10);
		expect(files.filter(x => !existsSync(resolve(root, x)))).toEqual([]);
	});
});
