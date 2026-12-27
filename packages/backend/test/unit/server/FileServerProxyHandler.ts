/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import type { Sharp } from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FileServerProxyHandler } from '@/server/file/FileServerProxyHandler.js';
import { ImageProcessingService } from '@/core/ImageProcessingService.js';
import type { Config } from '@/config.js';
import type { FileServerFileResolver } from '@/server/file/FileServerFileResolver.js';
import type { FastifyReply, FastifyRequest } from 'fastify';

// アバターの大きさの選び方だけを見る。DB を使わない
describe('FileServerProxyHandler avatar sizes', () => {
	const dir = fs.mkdtempSync(join(os.tmpdir(), 'proxy-'));
	const still = join(dir, 'still.png');
	const animated = join(dir, 'animated.gif');

	beforeAll(async () => {
		const frame = (r: number) => sharp({ create: { width: 640, height: 640, channels: 3, background: { r, g: 90, b: 160 } } }).png().toBuffer();
		await sharp(await frame(10)).toFile(still);
		await sharp([await frame(10), await frame(200)], { join: { animated: true } }).gif({ delay: [100, 100] }).toFile(animated);
	});

	afterAll(() => {
		fs.rmSync(dir, { recursive: true, force: true });
	});

	async function get(query: Record<string, string>, path = still, mime = 'image/png') {
		const resolver = { downloadAndDetectTypeFromUrl: async () => ({ kind: 'downloaded', path, mime, ext: 'png', filename: 'a.png', cleanup: () => { /* 消さない */ } }) } as unknown as FileServerFileResolver;
		const handler = new FileServerProxyHandler({ url: 'https://example.test', mediaProxy: 'https://example.test/proxy' } as Config, resolver, '', new ImageProcessingService());
		const reply = { code: () => reply, header: () => reply } as unknown as FastifyReply;
		const data = await handler.handle({ params: { url: 'x' }, query: { url: 'https://remote.test/a.png', ...query }, headers: { 'user-agent': 'Mozilla/5.0' } } as unknown as FastifyRequest<{ Params: { url: string }; Querystring: { url: string } }>, reply);
		const { height, pageHeight, pages } = await sharp(await (data as Sharp).toBuffer(), { animated: true }).metadata();
		return { height: pageHeight ?? height, pages: pages ?? 1 };
	}

	it.each([
		[{ avatar: '1' }, 320],
		[{ avatar: '1', small: '1' }, 192],
		[{ avatar: '1', small: '1', static: '1' }, 192],
		[{ emoji: '1' }, 128],
		[{ emoji: '1', small: '1' }, 128],
		// 値は見ない。外から好きな大きさは作れない
		[{ avatar: '1', small: '5000' }, 192],
	])('%o -> %d px', async (query, height) => {
		expect(await get(query as Record<string, string>)).toEqual({ height, pages: 1 });
	});

	it('keeps the animation unless static is requested', async () => {
		expect(await get({ avatar: '1', small: '1' }, animated, 'image/gif')).toEqual({ height: 192, pages: 2 });
		expect(await get({ avatar: '1', small: '1', static: '1' }, animated, 'image/gif')).toEqual({ height: 192, pages: 1 });
	});
});
