/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// アップロードの圧縮の、このフォークでの決まり

export type CompressionLevel = 0 | 1 | 2 | 3;

/** 「圧縮しない」を選べるようにするか。true に戻すと、前に選んでいた人の設定もそのまま効く */
export const UNCOMPRESSED_UPLOAD_ENABLED: boolean = false;

/** 動画の長いほうの辺の上限（px） */
export const VIDEO_MAX_SIDE = 1920;

/** 保存してある設定は書き換えず、使うときだけ「圧縮しない」を「中」に読み替える */
export function effectiveCompressionLevel(level: CompressionLevel, uncompressedEnabled = UNCOMPRESSED_UPLOAD_ENABLED): CompressionLevel {
	return level === 0 && !uncompressedEnabled ? 2 : level;
}

/** 画面に出る向きでの幅と高さから、縮める辺だけを返す。もう一方の辺は変換の側が縦横比から決める */
export function videoResizeOption(displayWidth: number, displayHeight: number): { width?: number; height?: number } {
	if (!(Math.max(displayWidth, displayHeight) > VIDEO_MAX_SIDE)) return {};
	return displayWidth >= displayHeight ? { width: VIDEO_MAX_SIDE } : { height: VIDEO_MAX_SIDE };
}

/**
 * 縮めない大きさで、変換しても小さくならない MP4 は、元のファイルのまま上げる。
 * MOV・MKV と HEVC の動画は、大きくなっても、再生できる環境の広い H.264 の MP4 にする
 */
export function keepsOriginalVideo(type: string, codec: string | null, resized: boolean, originalSize: number, convertedSize: number): boolean {
	return type === 'video/mp4' && codec !== 'hevc' && !resized && convertedSize >= originalSize;
}

/** 動画のもとのタグに、撮影場所が入っているか（©xyz・loci・com.apple.quicktime.location.* など） */
export function hasLocationTag(raw: Record<string, unknown> | undefined): boolean {
	return Object.keys(raw ?? {}).some(key => /xyz|loci|location|gps/i.test(key));
}

/** 圧縮を途中で止めてあり、アップロードするときに圧縮し直すものか */
export function compressesOnUpload(item: { compressionAborted?: boolean; preprocessing: boolean; uploading: boolean; uploaded: unknown }, uncompressedEnabled = UNCOMPRESSED_UPLOAD_ENABLED): boolean {
	return !uncompressedEnabled && item.compressionAborted === true && !item.preprocessing && !item.uploading && item.uploaded == null;
}

export function hasTransparentPixel(rgba: ArrayLike<number>): boolean {
	for (let i = 3; i < rgba.length; i += 4) {
		if (rgba[i] < 255) return true;
	}
	return false;
}

/** WebP を書き出せないブラウザで JPEG にすると透過が黒くなるので、透過のある画像は PNG のまま縮める */
export function fallbackImageMimeType(type: string, bitmap: ImageBitmap): 'image/png' | 'image/jpeg' {
	if (type !== 'image/png' && type !== 'image/webp') return 'image/jpeg';
	const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
	const canvas = window.document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(bitmap.width * scale));
	canvas.height = Math.max(1, Math.round(bitmap.height * scale));
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	if (ctx == null) return 'image/png';
	ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	return hasTransparentPixel(ctx.getImageData(0, 0, canvas.width, canvas.height).data) ? 'image/png' : 'image/jpeg';
}
