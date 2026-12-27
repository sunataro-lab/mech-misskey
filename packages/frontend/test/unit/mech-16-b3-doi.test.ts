/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as mfm from 'mfm-js';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanTextCases, crossref, csl } from './lib/mech-16-b3-doi.js';
import { DOI_MAX_BYTES, DOI_SOURCES, DOI_TIMEOUT, EMPTY_REFERENCE, cleanText, doiUrl, formatReference, hasDoiConsent, lookupDoi, parseDoi, plainSafe, readReference, referenceMfm, saveDoiConsent } from '@/utility/doi.js';

const OLD_DOI = '10.1002/(SICI)1097-4636(199823)43:4<338::AID-JBM16>3.0.CO;2-B';

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('DOI の読み取り', () => {
	test('3 通りの書き方から同じ DOI を取り出す', () => {
		for (const s of ['10.1000/xyz123', ' 10.1000/xyz123 ', 'doi:10.1000/xyz123', 'DOI: 10.1000/xyz123', 'https://doi.org/10.1000/xyz123', 'http://dx.doi.org/10.1000/xyz123', 'doi.org/10.1000/xyz123', 'https://doi.org/10.1000%2Fxyz123?utm_source=a#b', '10.1000/xyz123.']) {
			expect(parseDoi(s), s).toBe('10.1000/xyz123');
		}
		expect(parseDoi(`https://doi.org/${encodeURIComponent(OLD_DOI)}`)).toBe(OLD_DOI);
	});

	test('DOI でないものと、目に見えない文字の入ったものは断る', () => {
		for (const s of ['', '10.1000', '10.1/abc', '11.1000/abc', 'https://example.com/10.1000/xyz123', 'https://doi.org.example.com/10.1000/a', '10.1000/a b', '10.1000/a\u202Eb', '10.1000/a\u200Bb', 'https://doi.org/10.1000/%E0%A4%A', `10.1000/${'a'.repeat(300)}`]) {
			expect(parseDoi(s), s).toBeNull();
		}
	});

	test('記号の長い並びを貼っても、すぐ断る', () => {
		const t0 = performance.now();
		for (const s of [`1${'.'.repeat(100000)}x`, `10.1000/a${'。'.repeat(100000)}b`, `https://doi.org/${','.repeat(100000)}x`]) expect(parseDoi(s)).toBeNull();
		expect(performance.now() - t0).toBeLessThan(500);
		// 長さの上限（256 字）は、終わりの句読点を除いて数える
		expect(parseDoi(`10.1000/${'a'.repeat(248)}。`)).toHaveLength(256);
	});

	test('リンクは MFM の URL として最後まで読まれ、開くと元の DOI になる', () => {
		for (const doi of ['10.1000/xyz123', OLD_DOI, '10.1016/0022-5096(63)90036-X', '10.1000/a_b*c~d!e\'f', '10.1000/a#b?c%d', '10.1000/(((', '10.1000/日本']) {
			const url = doiUrl(doi);
			const nodes = mfm.parse(`doi: ${url} つづき`);
			expect(nodes.map(n => n.type), doi).toEqual(['text', 'url', 'text']);
			expect((nodes[1] as mfm.MfmUrl).props.url).toBe(url);
			expect(decodeURIComponent(new URL(url).pathname.slice(1))).toBe(doi);
		}
	});
});

describe('返事の読み取り', () => {
	test('タグ・MathML・文字参照・改行を外す', () => {
		for (const [raw, clean] of cleanTextCases) expect(cleanText(raw)).toBe(clean);
	});

	test('文字の向きを変える制御文字を、文字参照で書かれていても外す', () => {
		expect(cleanText('ab\u202Ecd\u202C \u2066ef\u2069\u200F\u200E\u061C')).toBe('abcd ef');
		expect(cleanText('ab&#x202E;cd &#8238;ef')).toBe('abcd ef');
		expect(readReference({ title: '\u202E', author: [{ family: 'Sm\u202Eith' }] }, 'ほか')).toMatchObject({ title: '', authors: 'Smith' });
		// 絵文字やインドの文字のつなぎは、向きを変えないので残す
		expect(cleanText('क्\u200Dष')).toBe('क्\u200Dष');
	});

	test('長い文字と壊れたタグの並びでも、すぐに返る', () => {
		const start = performance.now();
		cleanText('<a '.repeat(100_000));
		cleanText('<annotation>'.repeat(50_000));
		cleanText('&#x'.repeat(100_000));
		expect(performance.now() - start).toBeLessThan(500);
	});

	test('Crossref の形', () => {
		expect(readReference(crossref.message, 'ほか')).toEqual({ authors: 'J. A. Smith, J.-P. Dupont', title: 'Stress in H2O plates', journal: 'Journal of Tests', volume: '12', issue: '3', pages: '45-67', year: '2019' });
	});

	test('CSL-JSON の形。漢字の名前は姓名の順のまま', () => {
		expect(readReference(csl, 'ほか')).toEqual({ authors: '山田 太郎, 日本試験学会', title: '繊維の配向', journal: '試験論文集', volume: '5', issue: '', pages: '19-00012', year: '2020' });
	});

	test('著者なし・年なし。7 人からは 3 人とほか', () => {
		expect(readReference({ title: ['A'], issued: { 'date-parts': [[null]] } }, 'ほか')).toEqual({ ...EMPTY_REFERENCE, title: 'A' });
		const people = (n: number) => ({ title: 'T', author: Array.from({ length: n }, (_, i) => ({ family: `F${i + 1}`, given: 'A' })) });
		expect(readReference(people(6), 'ほか')?.authors).toBe('A. F1, A. F2, A. F3, A. F4, A. F5, A. F6');
		expect(readReference(people(7), 'ほか')?.authors).toBe('A. F1, A. F2, A. F3 ほか');
	});

	test('書誌でない返事は null', () => {
		for (const v of [null, undefined, 'x', 1, [], {}, { title: {} }, { author: 'x' }, { title: [null], author: [null, 3, {}] }]) expect(readReference(v, 'ほか')).toBeNull();
	});
});

describe('本文に入れる形', () => {
	const reference = { authors: 'J. Smith', title: 'Title', journal: 'J. Test', volume: '12', issue: '3', pages: '45-67', year: '2019' };

	test('著者, "題名," 誌名, 巻(号), ページ, 年, doi:リンク', () => {
		expect(referenceMfm(reference, '10.1000/a')).toBe('<plain>J. Smith, "Title," J. Test, 12(3), 45-67, 2019,</plain> doi: https://doi.org/10.1000/a');
		expect(referenceMfm(reference, null)).toBe('<plain>J. Smith, "Title," J. Test, 12(3), 45-67, 2019</plain>');
	});

	test('無い欄は詰める。DOI だけならリンクだけ', () => {
		expect(formatReference({ ...EMPTY_REFERENCE, title: 'Why?', year: '2019' })).toBe('"Why?" 2019,');
		expect(referenceMfm({ ...EMPTY_REFERENCE, title: 'A.' }, null)).toBe('<plain>"A"</plain>');
		expect(referenceMfm(EMPTY_REFERENCE, '10.1000/a')).toBe('doi: https://doi.org/10.1000/a');
		expect(referenceMfm(EMPTY_REFERENCE, null)).toBe('');
	});

	test('書誌の中の MFM の記号と閉じのタグは効かない', () => {
		const title = '$[x4 a] **b** #c @d :e: </plain>$[x2 f]</pl</plain>ain>\n`g` https://example.com $h$';
		const nodes = mfm.parse(referenceMfm({ ...reference, title }, '10.1000/a'));
		expect(nodes.map(n => n.type)).toEqual(['plain', 'text', 'url']);
		expect(plainSafe('</pl</plain>ain>a')).toBe('a');
	});
});

describe('問い合わせ', () => {
	let clock = Date.now();

	/** 前の試験の問い合わせから 1 秒以上あけて始める */
	function setup(answer: (url: string, init: RequestInit) => Response | Promise<Response>) {
		vi.useFakeTimers({ now: clock += 60_000 });
		const fetch = vi.fn((url: string, init: RequestInit) => Promise.resolve(answer(url, init)));
		vi.stubGlobal('fetch', fetch);
		return fetch;
	}

	const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
	const run = async (doi = '10.1000/a') => {
		const work = lookupDoi(doi, { others: 'ほか' });
		await vi.runAllTimersAsync();
		return await work;
	};
	/** 中止されるまで返事をしない */
	const hang = (init: RequestInit) => new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));

	test('Crossref で見つかれば、ほかには聞かない。Cookie・リファラー・足したヘッダーは無い', async () => {
		const fetch = setup(() => json(crossref));
		expect(await run(OLD_DOI)).toMatchObject({ reference: { year: '2019' } });
		expect(fetch).toHaveBeenCalledTimes(1);
		const [url, init] = fetch.mock.calls[0];
		expect(url).toBe(`https://api.crossref.org/works/${encodeURIComponent(OLD_DOI)}`);
		expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
		expect(init.headers).toBeUndefined();
		expect(init.method).toBeUndefined();
	});

	test('404 のときだけ、1 秒あけて citation.doi.org に聞く', async () => {
		const times: number[] = [];
		const fetch = setup((url) => {
			times.push(Date.now());
			return url.startsWith('https://api.crossref.org/') ? json({}, 404) : json(csl);
		});
		expect(await run()).toMatchObject({ reference: { title: '繊維の配向' } });
		expect(fetch.mock.calls.map(c => new URL(c[0]).host)).toEqual(['api.crossref.org', 'citation.doi.org']);
		expect(times[1] - times[0]).toBeGreaterThanOrEqual(1000);
	});

	test('どちらにも無ければ notFound', async () => {
		setup(() => json({}, 404));
		expect(await run()).toEqual({ error: 'notFound' });
	});

	test.each([[429, 'wait'], [503, 'wait'], [500, 'unreachable'], [403, 'unreachable']])('%i は %s で、やり直さない', async (status, error) => {
		const fetch = setup(() => json({}, status));
		expect(await run()).toEqual({ error });
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	test('ブラウザから呼べない・JSON でない・書誌でない', async () => {
		setup(() => Promise.reject(new TypeError('Failed to fetch')));
		expect(await run()).toEqual({ error: 'unreachable' });
		setup(() => new Response('<html>'));
		expect(await run()).toEqual({ error: 'unreadable' });
		setup(() => json({ message: {} }));
		expect(await run()).toEqual({ error: 'unreadable' });
	});

	test('10 秒で打ち切る', async () => {
		setup((_, init) => hang(init));
		const start = Date.now();
		expect(await run()).toEqual({ error: 'timeout' });
		expect(Date.now() - start).toBe(DOI_TIMEOUT);
	});

	test('512 KB を超えたら読むのをやめる。申告があれば読む前に、無ければ途中で', async () => {
		let pulled = 0;
		const endless = () => new ReadableStream<Uint8Array>({
			pull(c) {
				pulled++;
				c.enqueue(new Uint8Array(64 * 1024).fill(32));
			},
		});
		setup(() => new Response(endless(), { headers: { 'content-length': String(DOI_MAX_BYTES + 1) } }));
		expect(await run()).toEqual({ error: 'tooLarge' });
		expect(pulled).toBeLessThanOrEqual(1);
		pulled = 0;
		setup(() => new Response(endless()));
		expect(await run()).toEqual({ error: 'tooLarge' });
		expect(pulled).toBeLessThanOrEqual(11);
	});

	test('同時には 1 件だけ。中止すると、次をまた聞ける', async () => {
		setup((_, init) => hang(init));
		const controller = new AbortController();
		const work = lookupDoi('10.1000/a', { others: 'ほか', signal: controller.signal });
		expect(await lookupDoi('10.1000/b', { others: 'ほか' })).toEqual({ error: 'busy' });
		controller.abort();
		expect(await work).toEqual({ error: 'aborted' });
		setup(() => json(crossref));
		expect(await run()).toHaveProperty('reference');
	});

	test('外へ送ることの確認は、端末に残る', () => {
		expect(DOI_SOURCES.map(s => s.host)).toEqual(['api.crossref.org', 'citation.doi.org']);
		expect(hasDoiConsent()).toBe(false);
		saveDoiConsent();
		expect(hasDoiConsent()).toBe(true);
		// 送り先が変わったら、もう一度聞く
		window.localStorage.setItem('miux:mechDoiConsent', 'api.crossref.org');
		expect(hasDoiConsent()).toBe(false);
		window.localStorage.removeItem('miux:mechDoiConsent');
	});
});
