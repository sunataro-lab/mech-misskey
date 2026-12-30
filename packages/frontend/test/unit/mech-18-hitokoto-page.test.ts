/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 24 時間のひとことの画面: 書く画面、吹き出しの文の出し方、アイコンの印、一覧、案内のフォロー

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import locales from 'i18n';
import type { ILocale } from 'i18n';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import MkAvatar from '@/components/global/MkAvatar.vue';
import XHitokoto from '@/components/MkMechHitokoto.vue';
import XDialog from '@/components/MkMechHitokotoDialog.vue';
import XList from '@/components/MkMechHitokotoList.vue';
import XProfile from '@/components/MkMechHitokotoProfile.vue';
import XSetupUser from '@/components/MkUserSetupDialog.User.vue';
import { customEmojisMap } from '@/custom-emojis.js';
import { updateI18n } from '@/i18n.js';
import { instance } from '@/instance.js';
import { deleteHitokoto, writeHitokoto } from '@/utility/mech-hitokoto.js';
import 'intersection-observer';

const { api, toast, marks, discard, me } = vi.hoisted(() => ({
	// 設定などの読み込みでも呼ばれる
	api: vi.fn(async (): Promise<unknown> => []), toast: vi.fn(), marks: new Set<string>(), discard: vi.fn(),
	me: { id: 'me', username: 'me', host: null as null, movedTo: null as string | null, policies: { canPublicNote: true } },
}));
vi.mock('@/i.js', () => ({ $i: me, ensureSignin: () => me, iAmModerator: false, iAmAdmin: false }));
vi.mock('@/utility/misskey-api.js', async importOriginal => ({ ...await importOriginal<object>(), misskeyApi: api }));
vi.mock('@/os.js', async importOriginal => ({ ...await importOriginal<object>(), toast }));
vi.mock('@/utility/mech-hitokoto.js', async importOriginal => ({ ...await importOriginal<object>(), hasHitokotoMark: (id: string) => marks.has(id), discardHitokoto: discard }));

const T0 = Date.UTC(2026, 11, 30, 3, 0, 0);
const DAY = 24 * 60 * 60 * 1000;
const iso = (t: number) => new Date(t).toISOString();
const user = (id: string) => ({ id, username: id, host: null, name: id, avatarUrl: '/a.png', avatarBlurhash: null, avatarDecorations: [], emojis: {}, onlineStatus: 'online', isCat: false, isBot: false }) as never;
const hitokoto = (text: string, visibility: 'followers' | 'everyone' = 'everyone') => ({ text, visibility, writtenAt: iso(T0), expiresAt: T0 + DAY });

// 画面の部品のうち、試験で見ない外枠
const stubs = {
	MkModalWindow: { template: '<div><slot name="header"/><slot/><slot name="footer"/></div>', methods: { close(this: { $emit: (name: string) => void }) { this.$emit('closed'); } } },
};
const mount = (component: object, props: Record<string, unknown>) => render(component as never, { props, global: { directives, components, stubs } } as never);

const text = {
	title: 'Status', text: 'Text', write: 'Write', submit: 'Submit', placeholder: 'Now', expiresIn24Hours: '24 hours', remaining: 'left {n}',
	visibilityFollowers: 'To followers', visibilityEveryone: 'To everyone', visibilityCaption: 'Caption', cannotPublic: 'Cannot public',
	written: 'Written', writtenForFollowers: 'Written for followers', deleted: 'Deleted', prohibited: 'Prohibited', full: 'Full', disabled: 'Disabled', moved: 'Moved', failed: 'Failed',
	followersOnly: 'Followers only', none: 'None',
};

beforeEach(() => {
	const base = locales['en-US'] as unknown as Record<string, ILocale>;
	updateI18n({ ...base, _mech: { ...base._mech, _hitokoto: { ...(base._mech as Record<string, ILocale>)._hitokoto, ...text } } } as never);
	vi.useFakeTimers({ toFake: ['Date'], now: T0 });
	me.policies.canPublicNote = true;
	me.movedTo = null;
	Object.assign(instance, { mechHitokotoAvailable: true });
	api.mockImplementation((async (endpoint: string, params: any) => endpoint === 'mech/hitokoto/update'
		? { serverTime: iso(T0), text: params.text, visibility: params.visibility, writtenAt: iso(T0), expiresAt: iso(T0 + DAY) }
		: []) as never);
});

afterEach(() => {
	cleanup();
	marks.clear();
	customEmojisMap.clear();
	vi.useRealTimers();
	vi.clearAllMocks();
	updateI18n(locales['en-US']);
});

describe('書く画面', () => {
	const setup = (current: object | null = null) => {
		const view = mount(XDialog, { current });
		const input = view.container.querySelector<HTMLInputElement>('input:not([type="radio"])')!;
		const button = (label: string) => [...view.container.querySelectorAll('button')].find(x => x.textContent?.includes(label));
		const type = async (value: string) => {
			await fireEvent.update(input, value);
			await nextTick();
		};
		return { ...view, input, button, type };
	};

	test('はじめはフォロワーだけで、空では書けない。残りの字数が出る', async () => {
		const { container, button, type } = setup();
		expect(container.textContent).toContain('24 hours');
		expect(container.textContent).toContain('left 60');
		expect(container.querySelector('[role="status"]')!.textContent).toBe('');
		expect(button('Submit')!.disabled).toBe(true);
		await type('\u200b ');
		expect(button('Submit')!.disabled).toBe(true);
		await type('実験中');
		expect(container.textContent).toContain('left 57');
		await fireEvent.click(button('Submit')!);
		await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('Written'));
		expect(api).toHaveBeenCalledWith('mech/hitokoto/update', { text: '実験中', visibility: 'followers' });
	});

	test('60 字は書け、61 字は書けない', async () => {
		const { button, type } = setup();
		await type('a'.repeat(60));
		expect(button('Submit')!.disabled).toBe(false);
		await type('a'.repeat(61));
		expect(button('Submit')!.disabled).toBe(true);
	});

	test('残りの字数の読み上げは、残り 10 字以下になったときと、超えたときだけ変わる', async () => {
		const { container, type } = setup();
		const said: string[] = [];
		const status = container.querySelector('[role="status"]')!;
		for (const length of [0, 1, 30, 49, 50, 51, 59, 60, 61, 62, 70]) {
			await type('a'.repeat(length));
			if (said.at(-1) !== status.textContent) said.push(status.textContent!);
			// 見える字数は、いつも変わる
			expect(container.textContent).toContain(`left ${60 - length}`);
		}
		expect(said).toEqual(['', 'left 10', 'left -1']);
		await type('a'.repeat(20));
		expect(status.textContent).toBe('');
	});

	test('範囲を全員に変えられる。サーバーが狭めたら、そう伝える', async () => {
		const { container, button, type } = setup();
		await type('a');
		await fireEvent.click([...container.querySelectorAll('[role="checkbox"]')].find(x => x.textContent?.includes('To everyone'))!);
		api.mockResolvedValueOnce({ serverTime: iso(T0), text: 'a', visibility: 'followers', writtenAt: iso(T0), expiresAt: iso(T0 + DAY) });
		await fireEvent.click(button('Submit')!);
		await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('Written for followers'));
		expect(api).toHaveBeenCalledWith('mech/hitokoto/update', { text: 'a', visibility: 'everyone' });
	});

	test('公開の投稿ができない人は、全員を選べない', async () => {
		me.policies.canPublicNote = false;
		const { container } = setup(hitokoto('a', 'everyone'));
		expect(container.textContent).toContain('Cannot public');
		const options = [...container.querySelectorAll('[role="checkbox"]')];
		expect(options.map(x => [x.getAttribute('aria-checked'), x.getAttribute('aria-disabled')])).toEqual([['true', 'false'], ['false', 'true']]);
	});

	test('書けなかったら、わけを出して、文を残す', async () => {
		const { container, input, button, type, emitted } = setup();
		await type('だめな文');
		api.mockRejectedValueOnce({ code: 'CONTAINS_PROHIBITED_WORDS' });
		await fireEvent.click(button('Submit')!);
		await vi.waitFor(() => expect(container.querySelector('[role="alert"]')!.textContent).toContain('Prohibited'));
		expect(input.value).toBe('だめな文');
		expect(emitted().closed).toBeUndefined();
	});

	test('書いてあれば、前の文と範囲が入り、消せる', async () => {
		const { input, button, emitted } = setup(hitokoto('前の文', 'everyone'));
		expect(input.value).toBe('前の文');
		await fireEvent.click(button('Delete')!);
		await vi.waitFor(() => expect(emitted().closed).toHaveLength(1));
		expect(api).toHaveBeenCalledWith('mech/hitokoto/delete', {});
	});
});

describe('吹き出し', () => {
	test('装飾・リンク・メンション・画像は、書いたままの文字で出す', () => {
		const source = '**太字** $[spin 回る] https://example.com @bob #tag ![a](https://example.com/a.png)';
		const { container } = mount(XHitokoto, { user: user('bob'), hitokoto: hitokoto(source) });
		expect(container.textContent).toContain(source);
		expect(container.querySelector('a, b, img')).toBeNull();
	});

	test('カスタム絵文字は絵文字として出す', () => {
		customEmojisMap.set('gear', { name: 'gear', url: 'https://example.com/gear.webp', aliases: [], category: null } as never);
		const { container } = mount(XHitokoto, { user: user('bob'), hitokoto: hitokoto('稼働中 :gear: :nai:') });
		expect([...container.querySelectorAll('img')].map(x => x.alt)).toEqual([':gear:']);
		expect(container.textContent).toContain(':nai:');
	});

	test('自分の分にだけ、編集が付く', () => {
		const labels = (id: string) => [...mount(XHitokoto, { user: user(id), hitokoto: hitokoto('a') }).container.querySelectorAll('button')].map(x => x.textContent);
		expect(labels('me')).toEqual(['Edit']);
		cleanup();
		expect(labels('bob')).not.toContain('Edit');
	});
});

describe('アイコンの印', () => {
	const mark = (props: Record<string, unknown>) => mount(MkAvatar, props).container.querySelector('span[aria-hidden="true"]');

	test('ひとことがある人にだけ付き、問い合わせない', () => {
		marks.add('bob');
		expect(mark({ user: user('bob') })).not.toBeNull();
		cleanup();
		expect(mark({ user: user('carol') })).toBeNull();
		cleanup();
		expect(mark({ user: user('bob'), noHitokoto: true })).toBeNull();
		expect(api).not.toHaveBeenCalled();
	});

	test('印が付いても、リンクの名前は人の名前のまま', () => {
		marks.add('bob');
		const { container, getByRole } = mount(MkAvatar, { user: user('bob'), link: true });
		expect(container.querySelector('span[aria-hidden="true"]')).not.toBeNull();
		expect(getByRole('link', { name: 'bob' }).getAttribute('href')).toBe('/@bob');
	});
});

describe('一覧', () => {
	afterEach(async () => {
		await deleteHitokoto();
	});

	test('並べるものが無ければ、枠ごと出さない', async () => {
		me.movedTo = 'https://example.com/users/new';
		const { container } = mount(XList, {});
		await nextTick();
		expect(container.querySelector('section')).toBeNull();
		// 移行の前に書いた分があれば出す
		await writeHitokoto('前の分', 'everyone');
		await vi.waitFor(() => expect(container.querySelectorAll('section li')).toHaveLength(1));
	});

	test('自分のボタンの読み上げは、書いてあれば文と編集、無ければ書く', async () => {
		const { container } = mount(XList, {});
		const name = () => container.querySelector('section button')?.textContent?.trim();
		await vi.waitFor(() => expect(name()).toBe('Write'));
		await writeHitokoto('実験中', 'everyone');
		await vi.waitFor(() => expect(name()).toMatch(/^実験中\s*Edit$/));
	});

	test('ホイールで横に動き、端まで来たらページのほうを動かす', async () => {
		const { container } = mount(XList, {});
		const list = await vi.waitFor(() => {
			const el = container.querySelector('ul');
			expect(el).not.toBeNull();
			return el!;
		});
		let left = 0;
		Object.defineProperty(list, 'scrollLeft', { get: () => left });
		list.scrollBy = ((options: ScrollToOptions) => { left = Math.max(0, Math.min(100, left + options.left!)); }) as never;
		const wheel = (init: WheelEventInit) => {
			const ev = new WheelEvent('wheel', { ...init, bubbles: true, cancelable: true });
			list.dispatchEvent(ev);
			return [left, ev.defaultPrevented];
		};
		expect(wheel({ deltaY: 80 })).toEqual([80, true]);
		expect(wheel({ deltaY: 80 })).toEqual([100, true]);
		expect(wheel({ deltaY: 80 })).toEqual([100, false]);
		// 横に動かす操作は、ブラウザに任せる
		expect(wheel({ deltaX: -50, deltaY: 1 })).toEqual([100, false]);
		expect(wheel({ deltaY: -300 })).toEqual([0, true]);
		expect(wheel({ deltaY: -300 })).toEqual([0, false]);
	});
});

describe('プロフィール', () => {
	test.each([[true, 1], [false, 0]])('使えるサーバーでだけ、読んで、書く入口を出す: %s', async (mechHitokotoAvailable, count) => {
		Object.assign(instance, { mechHitokotoAvailable });
		const { container } = mount(XProfile, { user: user('me') });
		await vi.advanceTimersByTimeAsync(0);
		await nextTick();
		expect(container.querySelectorAll('button')).toHaveLength(count);
		expect(api.mock.calls.filter((x: unknown[]) => x[0] === 'mech/hitokoto/show')).toHaveLength(count);
	});
});

describe('新規ユーザーの案内', () => {
	const setup = async () => {
		const { container } = mount(XSetupUser, { user: user('bob') });
		await fireEvent.click([...container.querySelectorAll('button')].find(x => x.textContent?.includes('Follow'))!);
	};

	test('フォローし終えたら、使い回しを捨てる', async () => {
		let resolve = (_: unknown) => {};
		api.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
		await setup();
		expect(api).toHaveBeenCalledWith('following/create', { userId: 'bob' });
		expect(discard).not.toHaveBeenCalled();
		resolve({});
		await vi.waitFor(() => expect(discard).toHaveBeenCalledExactlyOnceWith('bob'));
	});
});
