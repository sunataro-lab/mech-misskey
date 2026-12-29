/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { unref } from 'vue';
import { compressesOnUpload, effectiveCompressionLevel, hasLocationTag, hasTransparentPixel, keepsOriginalVideo, videoResizeOption } from '@/utility/mech-upload-limits.js';

const saved = vi.hoisted(() => ({ defaultImageCompressionLevel: 0, defaultVideoCompressionLevel: 0, keepOriginalFilename: true, watermarkPresets: [], imageFramePresets: [], defaultWatermarkPresetId: null, uploadFolder: null }));
vi.mock('@/preferences.js', () => ({ prefer: { s: saved } }));
vi.mock('@/i.js', () => ({ ensureSignin: () => ({ alwaysMarkNsfw: false, policies: { alwaysMarkNsfw: false, watermarkAvailable: false } }) }));
vi.mock('@/os.js', () => ({}));
vi.mock('is-file-animated', () => ({ default: async () => false }));

const uploadFile = vi.hoisted(() => vi.fn());
vi.mock('@/utility/drive.js', () => ({ uploadFile, UploadAbortedError: class extends Error {} }));

// WebP を書き出せるブラウザか、縮めた画像の大きさ、画像に透過があるか
const image = vi.hoisted(() => ({ webp: true, resultSize: 10, alpha: 255, configs: [] as Record<string, unknown>[] }));
vi.mock('@/utility/isWebpSupported.js', () => ({ isWebpSupported: () => image.webp }));
vi.mock('@misskey-dev/browser-image-resizer', () => ({
	readAndCompressImage: async (_file: Blob, config: { mimeType: string }) => {
		image.configs.push(config);
		return new Blob([new Uint8Array(image.resultSize)], { type: config.mimeType });
	},
}));

// 変換の部品は、渡した設定と、映像と音声を読めるかどうかだけを見る作り物にする
const video = vi.hoisted(() => ({ width: 3840, height: 2160, codec: 'avc', resultSize: 10, discarded: [] as ('video' | 'audio' | 'audio2')[], audio: true, hang: false, fail: 0, options: [] as (Record<string, unknown> | undefined)[], raw: {} as Record<string, unknown>, tags: null as Record<string, unknown> | null }));
vi.mock('mediabunny', () => {
	const tracks = {
		video: { id: 1, type: 'video', getDisplayWidth: async () => video.width, getDisplayHeight: async () => video.height, getCodec: async () => video.codec },
		audio: { id: 2, type: 'audio' },
		audio2: { id: 3, type: 'audio' },
	};
	return {
		BlobSource: class {}, BufferTarget: class {}, Mp4OutputFormat: class { mimeType = 'video/mp4'; }, ALL_FORMATS: [],
		QUALITY_VERY_HIGH: 'vh', QUALITY_MEDIUM: 'm', QUALITY_VERY_LOW: 'vl',
		Input: class { getPrimaryVideoTrack = async () => tracks.video; getPrimaryAudioTrack = async () => video.audio ? tracks.audio : null; },
		Output: class {
			target = { buffer: new ArrayBuffer(video.resultSize) };
			format: unknown;
			constructor(o: { format: unknown }) { this.format = o.format; }
		},
		Conversion: {
			init: async (o: { video?: Record<string, unknown>; tags: (t: Record<string, unknown>) => Record<string, unknown> }) => {
				video.options.push(o.video);
				video.tags = o.tags({ title: '題', raw: video.raw });
				let stop: (e: Error) => void = () => {};
				return {
					discardedTracks: video.discarded.map(x => ({ track: tracks[x], reason: 'undecodable_source_codec' })),
					execute: () => video.fail-- > 0 ? Promise.reject(new Error('encoder')) : video.hang ? new Promise<void>((_, reject) => { stop = reject; }) : Promise.resolve(),
					cancel: async () => { stop(new Error('canceled')); },
				};
			},
		},
	};
});

const { useUploader } = await import('@/composables/use-uploader.js');

const movie = (name = 'a.mp4', type = 'video/mp4') => new File([new Uint8Array(100)], name, { type });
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

	test('元の動画を使うのは、縮めない MP4 が小さくならなかったときだけ', () => {
		expect(keepsOriginalVideo('video/mp4', 'avc', false, 58_620, 240_593)).toBe(true);
		expect(keepsOriginalVideo('video/mp4', 'avc', false, 100, 100)).toBe(true);
		expect(keepsOriginalVideo('video/mp4', 'avc', false, 100, 99)).toBe(false);
		expect(keepsOriginalVideo('video/mp4', 'avc', true, 100, 200)).toBe(false);
		expect(keepsOriginalVideo('video/mp4', 'hevc', false, 100, 200)).toBe(false);
		expect(keepsOriginalVideo('video/quicktime', 'avc', false, 100, 200)).toBe(false);
		expect(keepsOriginalVideo('video/x-matroska', 'avc', false, 100, 200)).toBe(false);
	});

	test('撮影場所のタグを見分ける', () => {
		for (const key of ['©xyz', 'loci', 'com.apple.quicktime.location.ISO6709']) expect(hasLocationTag({ [key]: 'x' })).toBe(true);
		expect(hasLocationTag({ '©nam': '題', 'com.apple.quicktime.make': 'x' })).toBe(false);
		expect(hasLocationTag(undefined)).toBe(false);
	});

	test('止めたと出すのは、上げるときに圧縮し直すものだけ', () => {
		const item = { compressionAborted: true, preprocessing: false, uploading: false, uploaded: null };
		expect(compressesOnUpload(item)).toBe(true);
		expect(compressesOnUpload(item, true)).toBe(false);
		for (const other of [{ compressionAborted: false }, { compressionAborted: undefined }, { preprocessing: true }, { uploading: true }, { uploaded: {} }]) expect(compressesOnUpload({ ...item, ...other })).toBe(false);
	});

	test('透過の有無', () => {
		expect(hasTransparentPixel([0, 0, 0, 255, 9, 9, 9, 255])).toBe(false);
		expect(hasTransparentPixel([0, 0, 0, 255, 9, 9, 9, 254])).toBe(true);
	});
});

describe('アップローダー', () => {
	beforeEach(() => {
		Object.assign(video, { width: 3840, height: 2160, codec: 'avc', resultSize: 10, discarded: [], audio: true, hang: false, fail: 0, options: [], raw: {}, tags: null });
		Object.assign(image, { webp: true, resultSize: 10, alpha: 255, configs: [] });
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
		video.discarded = ['video'];
		const u = useUploader();
		const file = movie();
		u.addFiles([file]);
		await settle();
		await u.upload();
		expect(uploadFile.mock.calls[0][0].size).toBe(file.size);
		expect(u.items.value[0].uploaded).not.toBeNull();
	});

	/** 1 つ足して圧縮が終わるのを待ち、上げるものを返す */
	async function prepared(file: File) {
		const u = useUploader();
		u.addFiles([file]);
		await settle();
		const item = u.items.value[0];
		await u.upload();
		const [sent, options] = uploadFile.mock.lastCall!;
		return { sent, name: options.name, item };
	}

	test('音声だけ読めないときも、音の無い動画にせず元のファイルを上げる', async () => {
		video.discarded = ['audio'];
		const { sent, name } = await prepared(movie('a.mov', 'video/quicktime'));
		expect([sent.size, sent.type, name]).toEqual([100, 'video/quicktime', 'a.mov']);
	});

	test('音声の無い動画と、副の音声だけが読めない動画は、変換する', async () => {
		video.audio = false;
		expect((await prepared(movie())).sent.size).toBe(10);
		video.audio = true;
		video.discarded = ['audio2'];
		expect((await prepared(movie())).sent.size).toBe(10);
	});

	test('縮めない MP4 は、変換後が元以上なら元のファイルを上げ、小さくなれば変換後を上げる', async () => {
		Object.assign(video, { width: 1920, height: 1080, resultSize: 100 });
		const kept = await prepared(movie());
		expect([kept.sent.size, kept.name, kept.item.compressedSize]).toEqual([100, 'a.mp4', null]);
		expect(kept.sent).toBeInstanceOf(File);
		video.resultSize = 99;
		const made = await prepared(movie());
		expect([made.sent.size, made.item.compressedSize]).toEqual([99, 99]);
	});

	test('撮影場所の入った MP4 は、大きくなっても変換後を上げ、もとのタグは写さない', async () => {
		Object.assign(video, { width: 1920, height: 1080, resultSize: 400, raw: { '©xyz': 'x' } });
		expect((await prepared(movie())).sent.size).toBe(400);
		expect(video.tags).toEqual({ title: '題' });
	});

	test('変換の途中で失敗しても、撮影場所があれば、映像を変えずに写し直す。無ければ元のファイルを上げる', async () => {
		Object.assign(video, { fail: 1, resultSize: 90, raw: { '©xyz': 'x' } });
		const copied = await prepared(movie('a.mov', 'video/quicktime'));
		expect([copied.sent.size, copied.sent.type, copied.name]).toEqual([90, 'video/mp4', 'a.mov.mp4']);
		expect(video.options).toEqual([{ width: 1920, bitrate: 'm' }, undefined]);
		Object.assign(video, { fail: 1, raw: {} });
		expect((await prepared(movie())).sent.size).toBe(100);
	});

	test('写し直しも止められる。止めたら、上げるときに圧縮し直す', async () => {
		Object.assign(video, { fail: 1, hang: true, raw: { '©xyz': 'x' } });
		const u = useUploader();
		u.addFiles([movie()]);
		await settle();
		expect(video.options).toHaveLength(2);
		u.items.value[0].abortPreprocess!();
		await settle();
		expect(u.items.value[0].compressionAborted).toBe(true);
		video.hang = false;
		await u.upload();
		expect(video.options).toHaveLength(3);
		expect(uploadFile.mock.calls[0][0].size).toBe(10);
	});

	test('縦横の長いほうが 1,920 px を超える動画と、MOV・MKV は、大きくなっても変換後を上げる', async () => {
		video.resultSize = 400;
		expect((await prepared(movie())).sent.size).toBe(400);
		Object.assign(video, { width: 1080, height: 1920 });
		const mov = await prepared(movie('a.mov', 'video/quicktime'));
		expect([mov.sent.size, mov.sent.type, mov.name]).toEqual([400, 'video/mp4', 'a.mov.mp4']);
		expect((await prepared(movie('a.mkv', 'video/x-matroska'))).sent.type).toBe('video/mp4');
	});

	test('WebM は変換せずに上げる', async () => {
		const { sent } = await prepared(movie('a.webm', 'video/webm'));
		expect([sent.size, sent.type]).toEqual([100, 'video/webm']);
		expect(video.options).toEqual([]);
	});

	describe('WebP の画像', () => {
		const picture = () => new File([new Uint8Array(100)], 'a.webp', { type: 'image/webp' });

		beforeEach(() => {
			vi.stubGlobal('createImageBitmap', async () => ({ width: 100, height: 50, close: () => {} }));
			vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
				drawImage: () => {},
				getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(image.alpha) }),
			})) as never);
		});
		afterEach(() => { vi.unstubAllGlobals(); });

		test('WebP を書き出せないブラウザでは、透過のある画像を大きな PNG に差し替えない', async () => {
			Object.assign(image, { webp: false, alpha: 0, resultSize: 2600 });
			const kept = await prepared(picture());
			expect(image.configs.map(c => c.mimeType)).toEqual(['image/png']);
			expect([kept.sent.size, kept.sent.type, kept.name]).toEqual([100, 'image/webp', 'a.webp']);
			image.resultSize = 60;
			const made = await prepared(picture());
			expect([made.sent.size, made.sent.type, made.name]).toEqual([60, 'image/png', 'a.webp.png']);
		});

		test('透過が無ければ JPEG、書き出せるブラウザでは WebP のまま縮める', async () => {
			Object.assign(image, { webp: false, resultSize: 120 });
			expect((await prepared(picture())).sent.type).toBe('image/jpeg');
			image.webp = true;
			expect((await prepared(picture())).sent.type).toBe('image/webp');
			expect(image.configs.map(c => c.mimeType)).toEqual(['image/jpeg', 'image/webp']);
		});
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

	test('圧縮し直しの準備のあいだに中止しても、上げずに失敗にする', async () => {
		video.hang = true;
		const u = useUploader();
		u.addFiles([movie()]);
		await settle();
		u.items.value[0].abortPreprocess!();
		await settle();
		video.hang = false;
		const done = u.upload();
		expect(u.items.value[0].abortPreprocess ?? null).toBeNull();
		u.abortAll();
		await done;
		expect(uploadFile).not.toHaveBeenCalled();
		expect(u.items.value[0].uploadFailed).toBe(true);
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
