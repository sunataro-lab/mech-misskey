/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { unref } from 'vue';
import { effectiveCompressionLevel, hasTransparentPixel, videoResizeOption } from '@/utility/mech-upload-limits.js';

const saved = vi.hoisted(() => ({ defaultImageCompressionLevel: 0, defaultVideoCompressionLevel: 0, keepOriginalFilename: true, watermarkPresets: [], imageFramePresets: [], defaultWatermarkPresetId: null, uploadFolder: null }));
vi.mock('@/preferences.js', () => ({ prefer: { s: saved } }));
vi.mock('@/i.js', () => ({ ensureSignin: () => ({ alwaysMarkNsfw: false, policies: { alwaysMarkNsfw: false, watermarkAvailable: false } }) }));
vi.mock('@/os.js', () => ({}));
vi.mock('is-file-animated', () => ({ default: async () => false }));

const uploadFile = vi.hoisted(() => vi.fn());
vi.mock('@/utility/drive.js', () => ({ uploadFile, UploadAbortedError: class extends Error {} }));

// 変換の部品は、渡した設定と、映像を読めるかどうかだけを見る作り物にする
const video = vi.hoisted(() => ({ width: 3840, height: 2160, discarded: false, hang: false, options: [] as Record<string, unknown>[] }));
vi.mock('mediabunny', () => {
	const track = { id: 1, type: 'video', getDisplayWidth: async () => video.width, getDisplayHeight: async () => video.height };
	return {
		BlobSource: class {}, BufferTarget: class {}, Mp4OutputFormat: class { mimeType = 'video/mp4'; }, ALL_FORMATS: [],
		QUALITY_VERY_HIGH: 'vh', QUALITY_MEDIUM: 'm', QUALITY_VERY_LOW: 'vl',
		Input: class { getPrimaryVideoTrack = async () => track; },
		Output: class {
			target = { buffer: new ArrayBuffer(10) };
			format: unknown;
			constructor(o: { format: unknown }) { this.format = o.format; }
		},
		Conversion: {
			init: async (o: { video: Record<string, unknown> }) => {
				video.options.push(o.video);
				let stop: (e: Error) => void = () => {};
				return {
					discardedTracks: video.discarded ? [{ track, reason: 'undecodable_source_codec' }] : [],
					execute: () => video.hang ? new Promise<void>((_, reject) => { stop = reject; }) : Promise.resolve(),
					cancel: async () => { stop(new Error('canceled')); },
				};
			},
		},
	};
});

const { useUploader } = await import('@/composables/use-uploader.js');

const movie = () => new File([new Uint8Array(100)], 'a.mp4', { type: 'video/mp4' });
const settle = () => new Promise(resolve => window.setTimeout(resolve, 20));

describe('圧縮の決まり', () => {
	test('「圧縮しない」は「中」に読み替え、戻したときは元の選択に戻る', () => {
		expect(([0, 1, 2, 3] as const).map(x => effectiveCompressionLevel(x))).toEqual([2, 1, 2, 3]);
		expect(effectiveCompressionLevel(0, true)).toBe(0);
	});

	test('動画は長いほうの辺だけを 1,920 px に縮め、小さい動画は広げない', () => {
		expect(videoResizeOption(3840, 2160)).toEqual({ width: 1920 });
		expect(videoResizeOption(2160, 3840)).toEqual({ height: 1920 });
		expect(videoResizeOption(2000, 2000)).toEqual({ width: 1920 });
		expect(videoResizeOption(1921, 1081)).toEqual({ width: 1920 });
		expect(videoResizeOption(1920, 1080)).toEqual({});
		expect(videoResizeOption(1080, 1920)).toEqual({});
		expect(videoResizeOption(640, 360)).toEqual({});
		expect(videoResizeOption(NaN, NaN)).toEqual({});
	});

	test('透過の有無', () => {
		expect(hasTransparentPixel([0, 0, 0, 255, 9, 9, 9, 255])).toBe(false);
		expect(hasTransparentPixel([0, 0, 0, 255, 9, 9, 9, 254])).toBe(true);
	});
});

describe('アップローダー', () => {
	beforeEach(() => {
		Object.assign(video, { width: 3840, height: 2160, discarded: false, hang: false, options: [] });
		uploadFile.mockReset().mockImplementation(() => ({ filePromise: Promise.resolve({ id: 'f' }), abort: () => {} }));
		vi.spyOn(console, 'error').mockImplementation(() => {});
	});
	afterEach(() => { vi.restoreAllMocks(); });

	test('前に「圧縮しない」を選んだ人も「中」で圧縮し、保存してある値は変えない', async () => {
		const u = useUploader();
		u.addFiles([movie(), new File(['x'], 'a.gif', { type: 'image/gif' })]);
		await settle();
		expect(u.items.value.map(x => x.compressionLevel)).toEqual([2, 0]);
		expect(video.options).toEqual([{ width: 1920, bitrate: 'm' }]);
		expect(saved.defaultVideoCompressionLevel).toBe(0);
	});

	test('メニューに「圧縮しない」が無い', async () => {
		const u = useUploader();
		u.addFiles([movie()]);
		await settle();
		const menu = u.getMenu(u.items.value[0]) as unknown as { type?: string; children?: { type?: string; active?: unknown }[] }[];
		const parent = menu.find(x => x.type === 'parent')!;
		const items = parent.children!.filter(x => x.type === 'radioOption');
		expect(items).toHaveLength(3);
		expect(items.filter(x => unref(x.active))).toHaveLength(1);
	});

	test('このブラウザで読めない映像は、音だけにせず元のファイルを上げる', async () => {
		video.discarded = true;
		const u = useUploader();
		const file = movie();
		u.addFiles([file]);
		await settle();
		await u.upload();
		expect(uploadFile.mock.calls[0][0].size).toBe(file.size);
		expect(u.items.value[0].uploaded).not.toBeNull();
	});

	test('圧縮を止めてから上げると、もう一度圧縮する', async () => {
		video.hang = true;
		const u = useUploader();
		u.addFiles([movie()]);
		await settle();
		u.items.value[0].abortPreprocess!();
		await settle();
		video.hang = false;
		await u.upload();
		expect(video.options).toHaveLength(2);
		expect(uploadFile.mock.calls[0][0].size).toBe(10);
	});

	test('もう一度止めたら、上げずに失敗にする', async () => {
		video.hang = true;
		const u = useUploader();
		u.addFiles([movie()]);
		await settle();
		u.items.value[0].abortPreprocess!();
		await settle();
		const uploading = u.upload();
		await settle();
		u.items.value[0].abortPreprocess!();
		await uploading;
		expect(uploadFile).not.toHaveBeenCalled();
		expect(u.items.value[0].uploadFailed).toBe(true);
	});
});
