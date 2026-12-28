/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { describe, beforeAll, beforeEach, test } from 'vitest';
import { api, createAppToken, failedApiCall, signup } from '../utils.js';
import type * as misskey from 'misskey-js';

// secure なエンドポイントは、ログインの有無より先に断る
const accessDenied = {
	status: 400,
	code: 'ACCESS_DENIED',
	id: '56f35758-7dd5-468b-8439-5d6fb8ec9b8e',
};

describe('Mokumoku room', () => {
	let alice: misskey.entities.SignupResponse;
	let bob: misskey.entities.SignupResponse;

	beforeAll(async () => {
		alice = await signup({ username: 'alice' });
		bob = await signup({ username: 'bob' });
	}, 1000 * 60 * 2);

	beforeEach(async () => {
		await api('mech/mokumoku/leave', {}, alice);
		await api('mech/mokumoku/leave', {}, bob);
	});

	test('入って、いまいる人を見て、出る', async () => {
		const entered = await api('mech/mokumoku/ping', { tag: 'paper', timer: '25-5' }, alice);
		assert.strictEqual(entered.status, 200);
		assert.strictEqual(entered.body.joined, true);
		assert.deepStrictEqual(entered.body.members.map(m => m.user.id), [alice.id]);

		const both = await api('mech/mokumoku/ping', { tag: 'study', timer: 'none' }, bob);
		assert.deepStrictEqual(both.body.members.map(m => [m.user.id, m.tag, m.timer, m.phase]), [
			[bob.id, 'study', 'none', null],
			[alice.id, 'paper', '25-5', 'work'],
		]);

		const summary = await api('mech/mokumoku/show', {}, bob);
		assert.strictEqual(summary.body.usersCount, 2);
		assert.strictEqual(summary.body.tags.paper, 1);
		assert.strictEqual(JSON.stringify(summary.body).includes('alice'), false);

		assert.strictEqual((await api('mech/mokumoku/leave', {}, alice)).status, 204);
		assert.strictEqual((await api('mech/mokumoku/leave', {}, alice)).status, 204);
		const kept = await api('mech/mokumoku/ping', { tag: 'paper', timer: 'none', keep: true }, alice);
		assert.deepStrictEqual([kept.body.joined, kept.body.members], [false, []]);
		assert.strictEqual((await api('mech/mokumoku/show', {}, bob)).body.usersCount, 1);
	});

	test('ブロックすると、互いに見えず、人数にも入らない', async () => {
		await api('blocking/create', { userId: bob.id }, alice);
		await api('mech/mokumoku/ping', { tag: 'paper', timer: 'none' }, alice);
		const bobs = await api('mech/mokumoku/ping', { tag: 'paper', timer: 'none' }, bob);
		const alices = await api('mech/mokumoku/ping', { tag: 'paper', timer: 'none', keep: true }, alice);
		assert.deepStrictEqual(bobs.body.members.map(m => m.user.id), [bob.id]);
		assert.deepStrictEqual(alices.body.members.map(m => m.user.id), [alice.id]);
		for (const user of [alice, bob]) {
			const summary = await api('mech/mokumoku/show', {}, user);
			assert.strictEqual(summary.body.usersCount, 1);
			assert.strictEqual(summary.body.tags.paper, 1);
		}
		await api('blocking/delete', { userId: bob.id }, alice);
	});

	test('ログインしていなければ断る', async () => {
		for (const [endpoint, parameters] of [
			['mech/mokumoku/show', {}],
			['mech/mokumoku/ping', { tag: 'paper', timer: 'none' }],
			['mech/mokumoku/leave', {}],
		] as const) {
			await failedApiCall({ endpoint, parameters, user: undefined }, accessDenied);
		}
	});

	test('外部アプリのトークンからは、どの権限を持っていても呼べない', async () => {
		const token = await createAppToken(alice, ['read:account', 'write:account', 'read:chat', 'write:chat']);
		for (const bearer of [false, true]) {
			for (const [endpoint, parameters] of [
				['mech/mokumoku/show', {}],
				['mech/mokumoku/ping', { tag: 'paper', timer: 'none' }],
				['mech/mokumoku/leave', {}],
			] as const) {
				await failedApiCall({ endpoint, parameters, user: { token, bearer } }, accessDenied);
			}
		}
		assert.strictEqual((await api('mech/mokumoku/show', {}, bob)).body.usersCount, 0);
	});

	test('決まったカテゴリとタイマーのほかは断る', async () => {
		for (const parameters of [
			{ tag: 'game', timer: 'none' },
			{ tag: 'paper', timer: '10-1' },
			{ tag: 'paper', timer: '25-5', remaining: 3601 },
		]) {
			const res = await api('mech/mokumoku/ping', parameters as never, alice);
			assert.strictEqual(res.status, 400);
		}
	});
});
