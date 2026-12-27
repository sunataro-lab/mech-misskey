/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const alert = vi.hoisted(() => vi.fn());
vi.mock('@/os.js', () => ({ alert }));
vi.mock('@/i.js', () => ({ $i: { token: 't', policies: { maxFileSizeMb: 100 } } }));
vi.mock('@/instance.js', () => ({ instance: { maxFileSize: 1e9 } }));
vi.mock('@/stream.js', () => ({ useStream: () => null }));

const { uploadFile, UploadAbortedError } = await import('@/utility/drive.js');

/** 送るだけで何も返さない XMLHttpRequest。返事は試験の側から起こす */
class FakeXhr {
	static last: FakeXhr;
	status = 0;
	response = '';
	upload = {};
	aborted = false;
	onload: ((ev: unknown) => void) | null = null;
	onerror: (() => void) | null = null;
	ontimeout: (() => void) | null = null;
	constructor() { FakeXhr.last = this; }
	open() {}
	send() {}
	abort() { this.aborted = true; }
	reply(status: number, response: string) {
		this.status = status;
		this.response = response;
		this.onload!({ target: this });
	}
}

/** 終わり方。終わっていなければ pending */
async function outcome(promise: Promise<unknown>): Promise<unknown> {
	return await Promise.race([promise.then(value => ({ ok: value }), error => ({ error })), new Promise(resolve => window.setTimeout(() => resolve('pending'), 10))]);
}

describe('ドライブへのアップロードの終わり方', () => {
	beforeEach(() => {
		alert.mockReset();
		vi.stubGlobal('XMLHttpRequest', FakeXhr);
	});
	afterEach(() => { vi.unstubAllGlobals(); });

	const start = () => uploadFile(new Blob(['x'])).filePromise;

	test('回線切れと時間切れは、1 回だけ知らせて失敗にする', async () => {
		for (const event of ['onerror', 'ontimeout'] as const) {
			alert.mockReset();
			const promise = start();
			expect(await outcome(promise)).toBe('pending');
			FakeXhr.last[event]!();
			expect(await outcome(promise)).toEqual({ error: undefined });
			expect(alert).toHaveBeenCalledTimes(1);
		}
	});

	test('JSON でない返事は、エラーの返事でも成功の返事でも、番号を知らせて失敗にする', async () => {
		for (const [status, body] of [[502, '<html>Bad Gateway</html>'], [500, 'null'], [500, ''], [200, '<html></html>'], [200, '']] as const) {
			alert.mockReset();
			const promise = start();
			FakeXhr.last.reply(status, body);
			expect(await outcome(promise), `${status} ${body}`).toEqual({ error: undefined });
			expect(alert).toHaveBeenCalledTimes(1);
			if (body !== '' || status === 200) expect(alert.mock.lastCall![0].text).toContain(`HTTP ${status}`);
		}
	});

	test('読める返事は今までどおり', async () => {
		const failed = start();
		FakeXhr.last.reply(400, JSON.stringify({ error: { id: 'x', code: 'CODE', message: 'message' } }));
		expect(await outcome(failed)).toEqual({ error: undefined });
		expect(alert.mock.lastCall![0].text).toBe('message\nCODE\nx');
		alert.mockReset();
		const done = start();
		FakeXhr.last.reply(200, JSON.stringify({ id: 'f' }));
		expect(await outcome(done)).toEqual({ ok: { id: 'f' } });
		expect(alert).not.toHaveBeenCalled();
	});

	test('中止は、知らせずに UploadAbortedError', async () => {
		const { filePromise, abort } = uploadFile(new Blob(['x']));
		abort();
		expect(FakeXhr.last.aborted).toBe(true);
		expect(((await outcome(filePromise)) as { error: unknown }).error).toBeInstanceOf(UploadAbortedError);
		expect(alert).not.toHaveBeenCalled();
	});
});
