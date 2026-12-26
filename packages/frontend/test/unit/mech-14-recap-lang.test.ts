/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 年末のふりかえり（/mech-recap）。Intl が受け付けない表示言語（kab-KAB）でも、集計が最後まで進むこと

import { expect, test, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { i18n } from '@/i18n.js';

const { account } = vi.hoisted(() => ({ account: { id: 'me', username: 'me', token: 't', policies: {} } }));
vi.mock('@@/js/config.js', async importOriginal => ({ ...await importOriginal<object>(), lang: 'kab-KAB' }));
vi.mock('@/i.js', async importOriginal => ({ ...await importOriginal<object>(), $i: account, ensureSignin: () => account }));
vi.mock('@/utility/misskey-api.js', async importOriginal => ({ ...await importOriginal<object>(), misskeyApi: async (endpoint: string, params: { untilId?: string }) => {
	if (endpoint !== 'users/notes' || params.untilId != null) return [];
	return [{
		id: 'n1', createdAt: new Date(2026, 5, 1).toISOString(), text: 'note', cw: null, userId: 'me', user: account,
		visibility: 'public', localOnly: false, reactionCount: 0, renoteCount: 0, repliesCount: 0, fileIds: [], files: [],
	}];
} }));

test('kab-KAB では、日付を en-US で出す', async () => {
	expect(() => new Date().toLocaleDateString('kab-KAB')).toThrow(RangeError);
	vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 30, 12) });
	vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
	vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
	const { default: XRecap } = await import('@/pages/mech-recap.vue');
	const r = render(XRecap, { global: { directives, components } });
	const start = [...r.container.querySelectorAll('button')].find(b => b.textContent?.includes(i18n.ts._mech._recap.start));
	await fireEvent.click(start!);
	await vi.waitFor(() => expect(r.container.textContent).toContain('December 30'));
	expect(r.container.querySelector('[role="alert"]')).toBeNull();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});
