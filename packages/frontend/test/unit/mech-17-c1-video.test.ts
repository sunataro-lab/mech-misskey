/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 変換できない動画から、撮影場所だけを除いて上げる試験（Mech-Misskey で追加）。
// 変換の部品は本物を使う。試験の環境には WebCodecs が無いので、どの映像も変換できない

import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import type { ConversionOptions } from 'mediabunny';
import { i18n } from '@/i18n.js';

vi.mock('@/preferences.js', () => ({ prefer: { s: { defaultImageCompressionLevel: 2, get defaultVideoCompressionLevel() { return state.level; }, keepOriginalFilename: true, watermarkPresets: [], imageFramePresets: [], defaultWatermarkPresetId: null, uploadFolder: null } } }));
vi.mock('@/i.js', () => ({ ensureSignin: () => ({ alwaysMarkNsfw: false, policies: { alwaysMarkNsfw: false, watermarkAvailable: false } }) }));
const alert = vi.hoisted(() => vi.fn());
vi.mock('@/os.js', () => ({ alert }));
const uploadFile = vi.hoisted(() => vi.fn());
vi.mock('@/utility/drive.js', () => ({ uploadFile, UploadAbortedError: class extends Error {} }));

/** 「圧縮しない」を選べる設定にするか。変換を始めたまま、止めるまで終わらせないか */
const state = vi.hoisted(() => ({ uncompressed: false, hang: false, level: 2 }));
vi.mock('@/utility/mech-upload-limits.js', async (importOriginal) => {
	const original = await importOriginal<typeof import('@/utility/mech-upload-limits.js')>();
	return {
		...original,
		get UNCOMPRESSED_UPLOAD_ENABLED() { return state.uncompressed; },
		effectiveCompressionLevel: (level: 0 | 1 | 2 | 3) => original.effectiveCompressionLevel(level, state.uncompressed),
	};
});
vi.mock('mediabunny', async (importOriginal) => {
	const original = await importOriginal<typeof import('mediabunny')>();
	return {
		...original,
		Conversion: {
			init: async (o: ConversionOptions) => {
				const conversion = await original.Conversion.init(o);
				if (!state.hang) return conversion;
				let stop: (e: Error) => void = () => {};
				return { discardedTracks: [], execute: () => new Promise<void>((_, reject) => { stop = reject; }), cancel: async () => { stop(new Error('canceled')); } };
			},
		},
	};
});

const { useUploader } = await import('@/composables/use-uploader.js');

// ffmpeg で作った 32×32 の赤い動画。撮影場所のタグが付いている
/** H.264 と AAC の MOV。場所は ©xyz に入っている */
const H264_MOV = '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';
/** H.264 と AAC の MP4。場所は loci に入っている */
const H264 = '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';
/** MPEG-4 Part 2。MP4 には写せない */
const MPEG4 = 'AAAAHGZ0eXBpc29tAAACAGlzb21pc28ybXA0MQAAAAhmcmVlAAAALG1kYXQAAAGzABAHAAABthGBRhQbYLIHhG237wAAwkYUG2CyB4Rtt+8AAANkbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAAMgAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAmt0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAAMgAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAACAAAAAgAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAADIAAAAAAABAAAAAAHjbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAoAAAACABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABjm1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAU5zdGJsAAAA6nN0c2QAAAAAAAAAAQAAANptcDR2AAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAACAAIABIAAAASAAAAAAAAAABE0xhdmM2MC4zMS4xMDIgbXBlZzQAAAAAAAAAAAAAAAAAGP//AAAAYGVzZHMAAAAAA4CAgE8AAQAEgICAQSARAAAAAAMNQAAABaAFgICALwAAAbABAAABtYkTAAABAAAAASAAxI2IAC0BBAQUQwAAAbJMYXZjNjAuMzEuMTAyBoCAgAECAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAADDUAAAAWgAAAAGHN0dHMAAAAAAAAAAQAAAAEAAAgAAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAABAAAAAQAAABRzdHN6AAAAAAAAACQAAAABAAAAFHN0Y28AAAAAAAAAAQAAACwAAACFdWR0YQAAAFptZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAC1pbHN0AAAAJal0b28AAAAdZGF0YQAAAAEAAAAATGF2ZjYwLjE2LjEwMQAAACNsb2NpAAAAAAAAAAAAiwAAACMAAAAAAABlYXJ0aAAA';

const bytesOf = (base64: string) => Uint8Array.from(window.atob(base64), c => c.charCodeAt(0));
const hasPlace = async (file: Blob) => /loci|xyz|35\.0000/.test(new TextDecoder('latin1').decode(await file.arrayBuffer()));

/** 1 つ足して準備が終わるのを待ち、上げるものを返す */
async function prepared(base64: string, name: string, type: string) {
	const file = new File([bytesOf(base64)], name, { type });
	const u = useUploader();
	u.addFiles([file]);
	await vi.waitFor(() => expect(u.readyForUpload.value).toBe(true));
	await u.upload();
	const [sent, options] = uploadFile.mock.lastCall!;
	return { file, sent: sent as Blob, name: options.name, item: u.items.value[0] };
}

beforeEach(() => {
	Object.assign(state, { uncompressed: false, hang: false, level: 2 });
	alert.mockReset();
	uploadFile.mockReset().mockImplementation(() => ({ filePromise: Promise.resolve({ id: 'f' }), abort: () => {} }));
	vi.spyOn(console, 'error').mockImplementation(() => {});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('変換できない動画の撮影場所', () => {
	test.each([
		['a.mp4', 'video/mp4', H264, 'a.mp4'],
		['a.mov', 'video/quicktime', H264_MOV, 'a.mov.mp4'],
	])('映像と音声をそのまま写し、撮影場所だけを除く（%s）', async (from, type, data, to) => {
		const { file, sent, name, item } = await prepared(data, from, type);
		expect(await hasPlace(file)).toBe(true);
		expect(await hasPlace(sent)).toBe(false);
		expect([sent.type, name, item.compressedSize]).toEqual(['video/mp4', to, null]);
		expect(alert).not.toHaveBeenCalled();

		const read = async (blob: Blob) => {
			const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
			const [video, audio] = [await input.getPrimaryVideoTrack(), await input.getPrimaryAudioTrack()];
			const stats = [await video!.computePacketStats(), await audio!.computePacketStats()];
			return {
				codecs: [await video!.getCodec(), await audio!.getCodec()],
				size: [await video!.getDisplayWidth(), await video!.getDisplayHeight()],
				packets: stats.map(s => s.packetCount), bitrates: stats.map(s => Math.round(s.averageBitrate)),
				title: (await input.getMetadataTags()).title,
			};
		};
		const made = await read(sent);
		expect(made).toEqual(await read(file));
		expect(made).toMatchObject({ codecs: ['avc', 'aac'], size: [32, 32], title: 't' });
		expect(made.packets[0]).toBe(2);
	});

	test('写せないときは、元のファイルを上げて、残ることを知らせる', async () => {
		const { file, sent, name } = await prepared(MPEG4, 'b.mp4', 'video/mp4');
		expect(sent).toBe(file);
		expect(name).toBe('b.mp4');
		expect(alert).toHaveBeenCalledTimes(1);
		expect(alert.mock.calls[0][0]).toEqual({ type: 'warning', title: 'b.mp4', text: i18n.ts._mech._upload.locationKept });
	});
});

describe('元のファイルのまま上げる動画の撮影場所', () => {
	const kept = (name: string) => [[{ type: 'warning', title: name, text: i18n.ts._mech._upload.locationKept }]];
	const add = async (base64: string, name = 'c.mp4') => {
		const u = useUploader();
		const file = new File([bytesOf(base64)], name, { type: 'video/mp4' });
		u.addFiles([file]);
		await vi.waitFor(() => expect(u.items.value[0].preprocessing && u.items.value[0].abortPreprocess == null).toBe(false));
		return { u, file, item: () => u.items.value[0] };
	};
	/** メニューから圧縮の強さを選ぶ。0 は「なし」 */
	const choose = async ({ u, item }: Awaited<ReturnType<typeof add>>, level: 0 | 1 | 2 | 3) => {
		const menu = u.getMenu(item()) as unknown as { type?: string; children: { type?: string; action: () => void }[] }[];
		menu.find(m => m.type === 'parent')!.children.filter(m => m.type === 'radioOption')[level].action();
		await vi.waitFor(() => expect(item().preprocessing).toBe(false));
	};

	test('圧縮なしでは、場所が残る動画だけ、1 回だけ知らせる', async () => {
		Object.assign(state, { uncompressed: true, level: 0 });
		const added = await add(MPEG4);
		expect(alert.mock.calls).toEqual(kept('c.mp4'));
		await choose(added, 0);
		await choose(added, 2);
		expect(alert).toHaveBeenCalledTimes(1);
		await choose(added, 0);
		await added.u.upload();
		expect([uploadFile.mock.lastCall![0], alert.mock.calls.length]).toEqual([added.file, 1]);
	});

	test('圧縮なしでも、場所の無い動画と、タグを読めない動画は、知らせずに上げる', async () => {
		Object.assign(state, { uncompressed: true, level: 0 });
		const plain = window.btoa(window.atob(MPEG4).replace('loci', 'free'));
		for (const data of [plain, window.btoa('broken')]) {
			const { file, item } = await add(data);
			expect(item().preprocessedFile).toBe(file);
		}
		expect(alert).not.toHaveBeenCalled();
	});

	test('圧縮を止めて元のファイルを上げるときも知らせる。上げるときに圧縮し直すなら知らせない', async () => {
		state.hang = true;
		for (const uncompressed of [true, false]) {
			alert.mockReset();
			state.uncompressed = uncompressed;
			const { u, item } = await add(H264);
			item().abortPreprocess!();
			await new Promise(resolve => window.setTimeout(resolve, 20));
			expect(item().compressionAborted).toBe(true);
			expect(alert.mock.calls).toEqual(uncompressed ? kept('c.mp4') : []);
			u.dispose();
		}
	});

	test('圧縮の途中で画面を閉じたときは、知らせない', async () => {
		Object.assign(state, { uncompressed: true, hang: true });
		const { u } = await add(H264);
		u.dispose();
		await new Promise(resolve => window.setTimeout(resolve, 20));
		expect(alert).not.toHaveBeenCalled();
	});
});
