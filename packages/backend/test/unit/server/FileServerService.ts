/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { describe, expect, test, beforeAll, afterAll, afterEach, vi } from 'vitest';
import got, { TimeoutError } from 'got';
import sharp from 'sharp';
import { DataSource, type Repository } from 'typeorm';
import { initTestDb, randomString } from '../../utils.js';
import type { SensitiveMediaDetectionService } from '@/core/SensitiveMediaDetectionService.js';
import { DownloadService } from '@/core/DownloadService.js';
import { FileInfoService } from '@/core/FileInfoService.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { ImageProcessingService } from '@/core/ImageProcessingService.js';
import { InternalStorageService } from '@/core/InternalStorageService.js';
import { IdService } from '@/core/IdService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { VideoProcessingService } from '@/core/VideoProcessingService.js';
import { loadConfig, type Config } from '@/config.js';
import { StatusError } from '@/misc/status-error.js';
import { MiDriveFile } from '@/models/DriveFile.js';
import { FileServerService } from '@/server/FileServerService.js';
import { FileServerFileResolver } from '@/server/file/FileServerFileResolver.js';
import { HostDownloadLimiter } from '@/server/file/HostDownloadLimiter.js';

const dummyPath = path.resolve('test/resources/dummy-for-file-server-service.png');
const dummySize = fs.statSync(dummyPath).size;
const dummyBuffer = fs.readFileSync(dummyPath);
const svgBuffer = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"></svg>', 'utf8');
const textBuffer = Buffer.from('dummy text', 'utf8');

async function createRemoteFileServer() {
	const flatPngBuffer = await sharp({
		create: { width: 8, height: 8, channels: 3, background: { r: 0, g: 0, b: 0 } },
	}).png().toBuffer();
	const server = Fastify();

	server.get('/dummy.png', async (_request, reply) => {
		reply.header('Content-Type', 'image/png');
		reply.header('Content-Length', String(dummyBuffer.length));
		return reply.send(dummyBuffer);
	});

	server.get('/dummy.svg', async (_request, reply) => {
		reply.header('Content-Type', 'image/svg+xml');
		reply.header('Content-Length', String(svgBuffer.length));
		return reply.send(svgBuffer);
	});

	server.get('/dummy.txt', async (_request, reply) => {
		reply.header('Content-Type', 'text/plain');
		reply.header('Content-Length', String(textBuffer.length));
		return reply.send(textBuffer);
	});

	server.get('/flat.png', async (_request, reply) => {
		reply.header('Content-Type', 'image/png');
		reply.header('Content-Length', String(flatPngBuffer.length));
		return reply.send(flatPngBuffer);
	});

	server.get<{ Params: { code: string } }>('/status/:code', async (request, reply) => {
		return reply.code(Number(request.params.code)).send('error');
	});

	server.get('/hang', () => new Promise(() => {}));

	const baseUrl = await server.listen({ port: 0, host: '127.0.0.1' });

	return {
		server,
		baseUrl,
		pngUrl: `${baseUrl}/dummy.png`,
		svgUrl: `${baseUrl}/dummy.svg`,
		textUrl: `${baseUrl}/dummy.txt`,
		flatPngUrl: `${baseUrl}/flat.png`,
	};
}

/** 名前解決の結果を差し替えたエージェント。アドレスが複数だと、実物と同じく順に接続を試す */
function createAgentWithAddresses(...addresses: string[]) {
	return new http.Agent({
		lookup: (_hostname, options, callback) => {
			if (options.all) {
				callback(null, addresses.map(address => ({ address, family: 4 })));
			} else {
				callback(null, addresses[0], 4);
			}
		},
	});
}

describe('FileServerService', () => {
	let db: DataSource;
	let fastify: FastifyInstance;
	let externalFastify: FastifyInstance;
	let driveFilesRepository: Repository<MiDriveFile>;
	let internalStorageService: InternalStorageService;
	let idService: IdService;
	let config: Config;
	let fileServerService: FileServerService;
	let fileResolver: FileServerFileResolver;
	let externalFileServerService: FileServerService;
	let fileInfoService: FileInfoService;
	let httpRequestService: HttpRequestService;
	let downloadService: DownloadService;
	let remoteServer: FastifyInstance;
	let remoteBaseUrl: string;
	let remotePngUrl: string;
	let remoteSvgUrl: string;
	let remoteTextUrl: string;
	let remoteFlatPngUrl: string;
	const storedPaths: string[] = [];
	let createdFallbackAssets = false;
	let fallbackAssetsDir = '';

	function writeInternalFile(key: string, data: Buffer = dummyBuffer) {
		const dest = internalStorageService.resolvePath(key);
		fs.mkdirSync(path.dirname(dest), { recursive: true });
		fs.writeFileSync(dest, data);
		storedPaths.push(dest);
	}

	async function insertDriveFile(params: {
		accessKey: string;
		thumbnailAccessKey?: string | null;
		webpublicAccessKey?: string | null;
		storedInternal: boolean;
		isLink: boolean;
		uri?: string | null;
		name?: string;
		type?: string;
		size?: number;
	}) {
		const accessKey = params.accessKey;
		const url = params.uri ?? `${config.url}/files/${accessKey}`;
		await driveFilesRepository.insert({
			id: idService.gen(),
			userId: null,
			userHost: null,
			md5: '00000000000000000000000000000000',
			name: params.name ?? 'dummy.png',
			type: params.type ?? 'image/png',
			size: params.size ?? dummySize,
			comment: null,
			blurhash: null,
			properties: {},
			storedInternal: params.storedInternal,
			url,
			thumbnailUrl: null,
			webpublicUrl: null,
			webpublicType: null,
			accessKey,
			thumbnailAccessKey: params.thumbnailAccessKey ?? null,
			webpublicAccessKey: params.webpublicAccessKey ?? null,
			uri: params.uri ?? null,
			src: null,
			folderId: null,
			isSensitive: false,
			maybeSensitive: false,
			maybePorn: false,
			isLink: params.isLink,
			requestHeaders: {},
			requestIp: null,
		});
	}

	beforeAll(async () => {
		config = loadConfig();
		db = await initTestDb(false);
		driveFilesRepository = db.getRepository(MiDriveFile);

		const loggerService = new LoggerService();
		const sensitiveMediaDetectionService = {
			detectSensitive: async () => null,
			detectSensitiveMany: async (sources: Buffer[]) => sources.map(() => null),
		} as unknown as SensitiveMediaDetectionService;
		fileInfoService = new FileInfoService(sensitiveMediaDetectionService, loggerService);
		httpRequestService = new HttpRequestService(config);
		downloadService = new DownloadService(config, httpRequestService, loggerService);
		const imageProcessingService = new ImageProcessingService();
		const videoProcessingService = new VideoProcessingService(config, imageProcessingService);
		internalStorageService = new InternalStorageService(config);
		fileResolver = new FileServerFileResolver(driveFilesRepository as any, fileInfoService, downloadService, internalStorageService);
		idService = new IdService(config);
		fileServerService = new FileServerService(
			config,
			driveFilesRepository as any,
			fileInfoService,
			downloadService,
			imageProcessingService,
			videoProcessingService,
			internalStorageService,
			loggerService,
		);

		fastify = Fastify();
		await fastify.register(fastifyStatic, {
			root: path.resolve('src/server/assets'),
			serve: false,
		});
		fileServerService.createServer(fastify, {}, () => {});
		await fastify.ready();

		const externalConfig = {
			...config,
			mediaProxy: 'https://media-proxy.test',
			externalMediaProxyEnabled: true,
		} as Config;
		externalFileServerService = new FileServerService(
			externalConfig,
			driveFilesRepository as any,
			fileInfoService,
			downloadService,
			imageProcessingService,
			videoProcessingService,
			internalStorageService,
			loggerService,
		);
		externalFastify = Fastify();
		await externalFastify.register(fastifyStatic, {
			root: path.resolve('src/server/assets'),
			serve: false,
		});
		externalFileServerService.createServer(externalFastify, {}, () => {});
		await externalFastify.ready();

		const remoteServerInfo = await createRemoteFileServer();
		remoteServer = remoteServerInfo.server;
		remoteBaseUrl = remoteServerInfo.baseUrl;
		remotePngUrl = remoteServerInfo.pngUrl;
		remoteSvgUrl = remoteServerInfo.svgUrl;
		remoteTextUrl = remoteServerInfo.textUrl;
		remoteFlatPngUrl = remoteServerInfo.flatPngUrl;

		fallbackAssetsDir = path.resolve('src/server/file/assets');
		if (!fs.existsSync(fallbackAssetsDir)) {
			fs.mkdirSync(fallbackAssetsDir, { recursive: true });
			fs.copyFileSync(dummyPath, path.join(fallbackAssetsDir, 'dummy.png'));
			createdFallbackAssets = true;
		}
	});

	afterEach(async () => {
		await driveFilesRepository.createQueryBuilder().delete().execute();
		for (const filePath of storedPaths) {
			try {
				fs.unlinkSync(filePath);
			} catch {
				// NOP
			}
		}
		storedPaths.length = 0;
	});

	afterAll(async () => {
		await fastify.close();
		await externalFastify.close();
		await remoteServer.close();
		await db.destroy();
		if (createdFallbackAssets) {
			fs.rmSync(fallbackAssetsDir, { recursive: true, force: true });
		}
	});

	describe('GET /files/app-default.jpg', () => {
		afterEach(() => {
			vi.unstubAllEnvs();
		});

		test('GET /files/app-default.jpg ヘッダを検証する', async () => {
			vi.stubEnv('NODE_ENV', 'test');

			const res = await fastify.inject({
				method: 'GET',
				url: '/files/app-default.jpg',
			});

			expect(res.statusCode).toBe(200);
			expect(res.headers['content-security-policy']).toBe('default-src \'none\'; img-src \'self\'; media-src \'self\'; style-src \'unsafe-inline\'');
			expect(res.headers['cache-control']).toBe('max-age=31536000, immutable');
			expect(res.headers['content-type']).toBe('image/jpeg');
			expect(res.headers['access-control-allow-origin']).toBeUndefined();
		});

		test('GET /files/app-default.jpg development で CORS を許可する', async () => {
			vi.stubEnv('NODE_ENV', 'development');

			const res = await fastify.inject({
				method: 'GET',
				url: '/files/app-default.jpg',
			});

			expect(res.statusCode).toBe(200);
			expect(res.headers['access-control-allow-origin']).toBe('*');
		});

		test('GET /files/app-default.jpg?x=1 クエリを除去してリダイレクトする', async () => {
			const res = await fastify.inject({
				method: 'GET',
				url: '/files/app-default.jpg?x=1',
			});

			expect(res.statusCode).toBe(301);
			expect(res.headers.location).toBe('/files/app-default.jpg');
			expect(res.headers['content-security-policy']).toBe('default-src \'none\'; img-src \'self\'; media-src \'self\'; style-src \'unsafe-inline\'');
		});
	});

	describe('GET /files/:key', () => {
		test.each(['../../sentinel.txt', 'nested/file.png', '..\\file.png', '..'])('resolver は DB 一致済みでも内蔵ストレージの %s をパス解決せず拒否する', async (accessKey) => {
			await insertDriveFile({ accessKey, storedInternal: true, isLink: false });
			const resolvePath = vi.spyOn(internalStorageService, 'resolvePath');

			const result = await fileResolver.resolveFileByAccessKey(accessKey);

			expect(result).toEqual({ kind: 'not-found' });
			expect(resolvePath).not.toHaveBeenCalled();
		});

		test('GET /files/:key 404 のときダミー画像を返す', async () => {
			const accessKey = randomString();

			const res = await fastify.inject({
				method: 'GET',
				url: `/files/${accessKey}`,
			});

			expect(res.statusCode).toBe(404);
			expect(res.headers['cache-control']).toBe('public, max-age=0');
		});

		test('GET /files/:key 画像配信ヘッダを検証する', async () => {
			const accessKey = randomString();
			writeInternalFile(accessKey);
			await insertDriveFile({
				accessKey,
				storedInternal: true,
				isLink: false,
			});

			const res = await fastify.inject({
				method: 'GET',
				url: `/files/${accessKey}`,
			});

			expect(res.statusCode).toBe(200);
			expect(res.headers['content-security-policy']).toBe('default-src \'none\'; img-src \'self\'; media-src \'self\'; style-src \'unsafe-inline\'');
			expect(res.headers['cache-control']).toBe('max-age=31536000, immutable');
			expect(res.headers['content-type']).toBe('image/png');
			expect(res.headers['content-length']).toBe(String(dummySize));
			expect(res.headers['accept-ranges']).toBe('bytes');
			expect(res.headers['content-disposition'] ?? '').toMatch(/^inline;/);
		});

		test('GET /files/:key Range で部分配信する', async () => {
			const accessKey = randomString();
			writeInternalFile(accessKey);
			await insertDriveFile({
				accessKey,
				storedInternal: true,
				isLink: false,
			});

			const res = await fastify.inject({
				method: 'GET',
				url: `/files/${accessKey}`,
				headers: {
					range: 'bytes=0-3',
				},
			});

			expect(res.statusCode).toBe(206);
			expect(res.headers['content-range']).toBe(`bytes 0-3/${dummySize}`);
			expect(res.headers['accept-ranges']).toBe('bytes');
			expect(res.headers['content-length']).toBe('4');
			expect(res.headers['content-type']).toBe('image/png');
			expect(res.headers['cache-control']).toBe('max-age=31536000, immutable');
		});

		test('GET /files/:key Range の終端を補正する', async () => {
			const accessKey = randomString();
			writeInternalFile(accessKey);
			await insertDriveFile({
				accessKey,
				storedInternal: true,
				isLink: false,
			});

			const res = await fastify.inject({
				method: 'GET',
				url: `/files/${accessKey}`,
				headers: {
					range: 'bytes=0-999999',
				},
			});

			expect(res.statusCode).toBe(206);
			expect(res.headers['content-range']).toBe(`bytes 0-${dummySize - 1}/${dummySize}`);
			expect(res.headers['accept-ranges']).toBe('bytes');
			expect(res.headers['content-length']).toBe(String(dummySize));
		});

		/** Content-Range の総量と範囲は、応答対象のサムネイルのバイト列に基づく。 */
		test('GET /files/:key thumbnail の Range で部分配信する', async () => {
			const accessKey = randomString();
			const thumbnailKey = randomString();
			const thumbnailBuffer = await sharp(dummyBuffer).resize(1, 1).png().toBuffer();
			expect(thumbnailBuffer.length).not.toBe(dummySize);
			writeInternalFile(accessKey);
			writeInternalFile(thumbnailKey, thumbnailBuffer);
			await insertDriveFile({
				accessKey,
				thumbnailAccessKey: thumbnailKey,
				storedInternal: true,
				isLink: false,
				name: 'sample.png',
			});

			const res = await fastify.inject({
				method: 'GET',
				url: `/files/${thumbnailKey}`,
				headers: {
					range: 'bytes=0-3',
				},
			});

			expect(res.statusCode).toBe(206);
			expect(res.headers['content-range']).toBe(`bytes 0-3/${thumbnailBuffer.length}`);
			expect(res.headers['accept-ranges']).toBe('bytes');
			expect(res.headers['content-length']).toBe('4');
			expect(res.headers['content-type']).toBe('image/png');
			expect(res.headers['cache-control']).toBe('max-age=31536000, immutable');
			expect(res.rawPayload).toEqual(thumbnailBuffer.subarray(0, 4));
		});

		/** Content-Length は、内蔵ストレージに保存したサムネイルのバイト数と一致する。 */
		test('GET /files/:key thumbnail のファイル名と配信サイズを検証する', async () => {
			const accessKey = randomString();
			const thumbnailKey = randomString();
			const thumbnailBuffer = await sharp(dummyBuffer).resize(1, 1).png().toBuffer();
			expect(thumbnailBuffer.length).not.toBe(dummySize);
			writeInternalFile(accessKey);
			writeInternalFile(thumbnailKey, thumbnailBuffer);
			await insertDriveFile({
				accessKey,
				thumbnailAccessKey: thumbnailKey,
				storedInternal: true,
				isLink: false,
				name: 'sample.png',
			});

			const res = await fastify.inject({
				method: 'GET',
				url: `/files/${thumbnailKey}`,
			});

			expect(res.statusCode).toBe(200);
			expect(res.headers['content-type']).toBe('image/png');
			expect(res.headers['cache-control']).toBe('max-age=31536000, immutable');
			expect(res.headers['content-disposition'] ?? '').toContain('sample-thumb.png');
			expect(res.rawPayload).toEqual(thumbnailBuffer);
			expect(res.headers['content-length']).toBe(String(thumbnailBuffer.length));
		});

		/** Content-Length は、Web公開用に変換して内蔵ストレージに保存した画像のバイト数と一致する。 */
		test('GET /files/:key webpublic のファイル名と配信サイズを検証する', async () => {
			const accessKey = randomString();
			const webpublicKey = randomString();
			const webpublicBuffer = await sharp(dummyBuffer).resize(1, 1).png().toBuffer();
			expect(webpublicBuffer.length).not.toBe(dummySize);
			writeInternalFile(accessKey);
			writeInternalFile(webpublicKey, webpublicBuffer);
			await insertDriveFile({
				accessKey,
				webpublicAccessKey: webpublicKey,
				storedInternal: true,
				isLink: false,
				name: 'sample.png',
			});

			const res = await fastify.inject({
				method: 'GET',
				url: `/files/${webpublicKey}`,
			});

			expect(res.statusCode).toBe(200);
			expect(res.headers['content-type']).toBe('image/png');
			expect(res.headers['cache-control']).toBe('max-age=31536000, immutable');
			expect(res.headers['content-disposition'] ?? '').toContain('sample-web.png');
			expect(res.rawPayload).toEqual(webpublicBuffer);
			expect(res.headers['content-length']).toBe(String(webpublicBuffer.length));
		});

		test('GET /files/:key browsersafe でない MIME は octet-stream になる', async () => {
			const accessKey = randomString();
			writeInternalFile(accessKey);
			await insertDriveFile({
				accessKey,
				storedInternal: true,
				isLink: false,
				type: 'application/x-msdownload',
			});

			const res = await fastify.inject({
				method: 'GET',
				url: `/files/${accessKey}`,
			});

			expect(res.statusCode).toBe(200);
			expect(res.headers['content-type']).toBe('application/octet-stream');
		});

		test('GET /files/:key 204 のときキャッシュ制御を返す', async () => {
			const accessKey = randomString();
			await insertDriveFile({
				accessKey,
				storedInternal: false,
				isLink: false,
			});

			const res = await fastify.inject({
				method: 'GET',
				url: `/files/${accessKey}`,
			});

			expect(res.statusCode).toBe(204);
			expect(res.headers['cache-control']).toBe('max-age=86400');
		});

		test('GET /files/:key 外部リンクを取得して配信する', async () => {
			const accessKey = randomString();
			await insertDriveFile({
				accessKey,
				storedInternal: false,
				isLink: true,
				uri: remotePngUrl,
				name: 'remote.png',
			});

			const res = await fastify.inject({
				method: 'GET',
				url: `/files/${accessKey}`,
			});

			expect(res.statusCode).toBe(200);
			expect(res.headers['content-type']).toBe('image/png');
			expect(res.headers['cache-control']).toBe('max-age=31536000, immutable');
			expect(res.headers['content-length']).toBe(String(dummyBuffer.length));
			expect(res.headers['content-disposition'] ?? '').toContain('remote.png');
		});

		test('GET /files/:key 外部リンクを Range で部分配信する', async () => {
			const accessKey = randomString();
			await insertDriveFile({
				accessKey,
				storedInternal: false,
				isLink: true,
				uri: remotePngUrl,
				name: 'remote.png',
			});

			const res = await fastify.inject({
				method: 'GET',
				url: `/files/${accessKey}`,
				headers: {
					range: 'bytes=0-3',
				},
			});

			expect(res.statusCode).toBe(206);
			expect(res.headers['content-range']).toBe(`bytes 0-3/${dummyBuffer.length}`);
			expect(res.headers['accept-ranges']).toBe('bytes');
			expect(res.headers['content-length']).toBe('4');
			expect(res.headers['content-type']).toBe('image/png');
			expect(res.headers['cache-control']).toBe('max-age=31536000, immutable');
		});

		test('GET /files/:key thumbnail は mediaProxy/static.webp にリダイレクトする', async () => {
			const accessKey = randomString();
			const thumbnailKey = randomString();
			await insertDriveFile({
				accessKey,
				thumbnailAccessKey: thumbnailKey,
				storedInternal: false,
				isLink: true,
				uri: remotePngUrl,
				name: 'remote.png',
			});

			const res = await fastify.inject({
				method: 'GET',
				url: `/files/${thumbnailKey}`,
			});

			expect(res.statusCode).toBe(301);
			expect(res.headers['cache-control']).toBe('max-age=31536000, immutable');
			expect(res.headers.location).toContain(`${config.mediaProxy}/static.webp`);
			expect(res.headers.location).toContain('static=1');
		});

		test('GET /files/:key webpublic svg は mediaProxy/svg.webp にリダイレクトする', async () => {
			const accessKey = randomString();
			const webpublicKey = randomString();
			await insertDriveFile({
				accessKey,
				webpublicAccessKey: webpublicKey,
				storedInternal: false,
				isLink: true,
				uri: remoteSvgUrl,
				name: 'vector.svg',
				type: 'image/svg+xml',
			});

			const res = await fastify.inject({
				method: 'GET',
				url: `/files/${webpublicKey}`,
			});

			expect(res.statusCode).toBe(301);
			expect(res.headers['cache-control']).toBe('max-age=31536000, immutable');
			expect(res.headers.location).toContain(`${config.mediaProxy}/svg.webp`);
		});
	});

	describe('GET /files/:key/*', () => {
		test('GET /files/:key/* 正規の /files/:key にリダイレクトする', async () => {
			const res = await fastify.inject({
				method: 'GET',
				url: '/files/testkey/extra/path',
			});

			expect(res.statusCode).toBe(301);
			expect(res.headers.location).toBe(`${config.url}/files/testkey`);
			expect(res.headers['content-security-policy']).toBe('default-src \'none\'; img-src \'self\'; media-src \'self\'; style-src \'unsafe-inline\'');
		});
	});

	describe('GET /proxy/:url*', () => {
		test('GET /proxy/:url* 外部メディアプロキシへリダイレクトする', async () => {
			const res = await externalFastify.inject({
				method: 'GET',
				url: '/proxy/path-part?url=https%3A%2F%2Fexample.com%2Fimg.png&static=1',
			});

			expect(res.statusCode).toBe(301);
			expect(res.headers['cache-control']).toBe('public, max-age=259200');
			expect(res.headers.location).toContain('https://media-proxy.test/');
			expect(res.headers.location).toContain('url=https%3A%2F%2Fexample.com%2Fimg.png');
			expect(res.headers.location).toContain('static=1');
			expect(res.headers['content-security-policy']).toBe('default-src \'none\'; img-src \'self\'; media-src \'self\'; style-src \'unsafe-inline\'');
		});

		test('GET /proxy/:url* misskey User-Agent を拒否する', async () => {
			const res = await fastify.inject({
				method: 'GET',
				url: '/proxy/any?url=https%3A%2F%2Fexample.com%2Fimg.png',
				headers: {
					'user-agent': 'misskey/1.0',
				},
			});

			expect(res.statusCode).toBe(403);
			expect(res.headers['cache-control']).toBe('max-age=300');
		});

		test('GET /proxy/:url* origin 指定時は User-Agent 必須を検証する', async () => {
			const res = await fastify.inject({
				method: 'GET',
				url: '/proxy/any?url=https%3A%2F%2Fexample.com%2Fimg.png&origin=1',
				headers: {
					'user-agent': '',
				},
			});

			expect(res.statusCode).toBe(400);
			expect(res.headers['cache-control']).toBe('max-age=300');
			expect(res.headers.location).toBeUndefined();
			expect(res.headers['content-security-policy']).toBe('default-src \'none\'; img-src \'self\'; media-src \'self\'; style-src \'unsafe-inline\'');
		});

		test('GET /proxy/:url* emoji 指定で非画像は 404 を返す', async () => {
			const res = await fastify.inject({
				method: 'GET',
				url: `/proxy/any?url=${encodeURIComponent(remoteTextUrl)}&emoji=1`,
				headers: {
					'user-agent': 'Mozilla/5.0',
				},
			});

			expect(res.statusCode).toBe(404);
			expect(res.headers['cache-control']).toBe('max-age=300');
		});

		test('GET /proxy/:url* 非画像は 403 を返す', async () => {
			const res = await fastify.inject({
				method: 'GET',
				url: `/proxy/any?url=${encodeURIComponent(remoteTextUrl)}`,
				headers: {
					'user-agent': 'Mozilla/5.0',
				},
			});

			expect(res.statusCode).toBe(403);
			expect(res.headers['cache-control']).toBe('max-age=300');
		});

		test('GET /proxy/:url* emoji static で webp を返す', async () => {
			const res = await fastify.inject({
				method: 'GET',
				url: `/proxy/any?url=${encodeURIComponent(remotePngUrl)}&emoji=1&static=1`,
				headers: {
					'user-agent': 'Mozilla/5.0',
				},
			});

			expect(res.statusCode).toBe(200);
			expect(res.headers['content-type']).toBe('image/webp');
			expect(res.headers['cache-control']).toBe('max-age=31536000, immutable');
			expect(res.headers['content-disposition'] ?? '').toContain('dummy.png.webp');
		});

		test('GET /proxy/:url* avatar static で webp を返す', async () => {
			const res = await fastify.inject({
				method: 'GET',
				url: `/proxy/any?url=${encodeURIComponent(remotePngUrl)}&avatar=1&static=1`,
				headers: {
					'user-agent': 'Mozilla/5.0',
				},
			});

			expect(res.statusCode).toBe(200);
			expect(res.headers['content-type']).toBe('image/webp');
			expect(res.headers['cache-control']).toBe('max-age=31536000, immutable');
			expect(res.headers['content-disposition'] ?? '').toContain('dummy.png.webp');
		});

		test('GET /proxy/:url* static で webp を返す', async () => {
			const res = await fastify.inject({
				method: 'GET',
				url: `/proxy/any?url=${encodeURIComponent(remotePngUrl)}&static=1`,
				headers: {
					'user-agent': 'Mozilla/5.0',
				},
			});

			expect(res.statusCode).toBe(200);
			expect(res.headers['content-type']).toBe('image/webp');
			expect(res.headers['cache-control']).toBe('max-age=31536000, immutable');
			expect(res.headers['content-disposition'] ?? '').toContain('dummy.png.webp');
		});

		test('GET /proxy/:url* preview で webp を返す', async () => {
			const res = await fastify.inject({
				method: 'GET',
				url: `/proxy/any?url=${encodeURIComponent(remotePngUrl)}&preview=1`,
				headers: {
					'user-agent': 'Mozilla/5.0',
				},
			});

			expect(res.statusCode).toBe(200);
			expect(res.headers['content-type']).toBe('image/webp');
			expect(res.headers['cache-control']).toBe('max-age=31536000, immutable');
			expect(res.headers['content-disposition'] ?? '').toContain('dummy.png.webp');
		});

		test('GET /proxy/:url* svg を webp に変換する', async () => {
			const res = await fastify.inject({
				method: 'GET',
				url: `/proxy/any?url=${encodeURIComponent(remoteSvgUrl)}`,
				headers: {
					'user-agent': 'Mozilla/5.0',
				},
			});

			expect(res.statusCode).toBe(200);
			expect(res.headers['content-type']).toBe('image/webp');
			expect(res.headers['cache-control']).toBe('max-age=31536000, immutable');
			expect(res.headers['content-disposition'] ?? '').toContain('dummy.svg.webp');
		});

		test('GET /proxy/:url* badge で低エントロピー画像は 404 を返す', async () => {
			const res = await fastify.inject({
				method: 'GET',
				url: `/proxy/any?url=${encodeURIComponent(remoteFlatPngUrl)}&badge=1`,
				headers: {
					'user-agent': 'Mozilla/5.0',
				},
			});

			expect(res.statusCode).toBe(404);
			expect(res.headers['cache-control']).toBe('max-age=300');
		});

		test('GET /proxy/:url* 画像をそのまま返す', async () => {
			const accessKey = randomString();
			writeInternalFile(accessKey);
			await insertDriveFile({
				accessKey,
				storedInternal: true,
				isLink: false,
			});

			const res = await fastify.inject({
				method: 'GET',
				url: `/proxy/any?url=${encodeURIComponent(`${config.url}/files/${accessKey}`)}&origin=1`,
				headers: {
					'user-agent': 'Mozilla/5.0',
				},
			});

			expect(res.statusCode).toBe(200);
			expect(res.headers['content-type']).toBe('image/png');
			expect(res.headers['cache-control']).toBe('max-age=31536000, immutable');
			expect(res.headers['content-disposition'] ?? '').toContain('dummy.png');
		});
	});

	describe('画像の取り寄せ', () => {
		const MAX_CONCURRENT = 16;

		afterEach(() => {
			vi.unstubAllEnvs();
		});

		function getCountedHosts(): string[] {
			return [...fileResolver['downloadLimiter']['hosts'].keys()];
		}

		async function writeDummy(_url: string, dest: string) {
			await fs.promises.writeFile(dest, dummyBuffer);
			return { filename: 'dummy.png' };
		}

		/** 閉じたポートの 2 つのアドレスへの接続を試して、両方失敗する URL とエージェント */
		function createUnreachable() {
			const url = new URL('/dummy.png', remoteBaseUrl);
			url.hostname = 'emoji.test';
			return { url: url.href, agent: createAgentWithAddresses('127.0.0.2', '127.0.0.3') };
		}

		test('同じホストへの同時の数が上限を超えず、全部終わる', async () => {
			let running = 0;
			let maxRunning = 0;
			let open = () => {};
			const gate = new Promise<void>(resolve => { open = resolve; });
			const download = vi.spyOn(downloadService, 'downloadUrl').mockImplementation(async (url, dest) => {
				running++;
				maxRunning = Math.max(maxRunning, running);
				await gate;
				await writeDummy(url, dest);
				running--;
				return { filename: 'dummy.png' };
			});

			const results = Promise.all(Array.from({ length: 50 }, (_, i) =>
				fileResolver.downloadAndDetectTypeFromUrl(`https://emoji.test/${i}.png`)));
			try {
				await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(MAX_CONCURRENT));
			} finally {
				open();
			}

			expect((await results).map(x => x.mime)).toEqual(Array(50).fill('image/png'));
			expect(download).toHaveBeenCalledTimes(50);
			expect(maxRunning).toBe(MAX_CONCURRENT);
			expect(getCountedHosts()).toEqual([]);
		});

		test('応答しないホストで枠が埋まっていても、別のホストの画像は返る', async () => {
			let release = () => {};
			const stalled = new Promise<void>(resolve => { release = resolve; });
			const download = vi.spyOn(downloadService, 'downloadUrl').mockImplementation(async (url, dest) => {
				if (new URL(url).host === 'stalled.test') await stalled;
				return await writeDummy(url, dest);
			});

			const waiting = Array.from({ length: MAX_CONCURRENT + 4 }, (_, i) =>
				fileResolver.downloadAndDetectTypeFromUrl(`https://stalled.test/${i}.png`));
			try {
				await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(MAX_CONCURRENT));

				const other = fileResolver.downloadAndDetectTypeFromUrl('https://emoji.test/a.png');
				await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(MAX_CONCURRENT + 1));
				await expect(other).resolves.toMatchObject({ mime: 'image/png' });
				expect(getCountedHosts()).toEqual(['stalled.test']);
			} finally {
				release();
				await Promise.all(waiting);
			}
			expect(getCountedHosts()).toEqual([]);
		});

		test('接続の失敗が 1 回なら、やり直して成功する', async () => {
			const { url, agent } = createUnreachable();
			vi.spyOn(httpRequestService, 'getAgentForHttp')
				.mockReturnValueOnce(agent)
				.mockReturnValueOnce(createAgentWithAddresses('127.0.0.1'));
			const download = vi.spyOn(downloadService, 'downloadUrl');

			const result = await fileResolver.downloadAndDetectTypeFromUrl(url);

			expect(result.mime).toBe('image/png');
			expect(fs.readFileSync(result.path)).toEqual(dummyBuffer);
			expect(download).toHaveBeenCalledTimes(2);
		});

		test('接続の失敗が 2 回続けば失敗し、やり直しは 1 回だけ', async () => {
			const { url, agent } = createUnreachable();
			vi.spyOn(httpRequestService, 'getAgentForHttp').mockReturnValue(agent);
			const download = vi.spyOn(downloadService, 'downloadUrl');

			await expect(fileResolver.downloadAndDetectTypeFromUrl(url)).rejects.toMatchObject({ code: 'ECONNREFUSED', cause: expect.any(AggregateError) });

			expect(download).toHaveBeenCalledTimes(2);
			expect(getCountedHosts()).toEqual([]);
		});

		test('アドレスが 1 つのホストへの接続の失敗も、1 回だけやり直す', async () => {
			const url = new URL('/dummy.png', remoteBaseUrl);
			url.hostname = '127.0.0.2';
			const download = vi.spyOn(downloadService, 'downloadUrl');

			await expect(fileResolver.downloadAndDetectTypeFromUrl(url.href)).rejects.toMatchObject({ code: 'ECONNREFUSED' });

			expect(download).toHaveBeenCalledTimes(2);
		});

		test.each([404, 429])('%d の応答ではやり直さない', async (statusCode) => {
			const download = vi.spyOn(downloadService, 'downloadUrl');

			await expect(fileResolver.downloadAndDetectTypeFromUrl(`${remoteBaseUrl}/status/${statusCode}`)).rejects.toMatchObject({ statusCode });

			expect(download).toHaveBeenCalledTimes(1);
		});

		test('got の時間切れ（コードは接続の失敗と同じ ETIMEDOUT）ではやり直さない', async () => {
			const download = vi.spyOn(downloadService, 'downloadUrl').mockImplementation(async () => {
				await got(`${remoteBaseUrl}/hang`, { timeout: { response: 20 }, retry: { limit: 0 } });
				return { filename: '' };
			});

			const error = await fileResolver.downloadAndDetectTypeFromUrl(remotePngUrl).catch(e => e);

			expect(error).toBeInstanceOf(TimeoutError);
			expect(error.code).toBe('ETIMEDOUT');
			expect(download).toHaveBeenCalledTimes(1);
		});

		test('プライベートアドレスを止めたときはやり直さない', async () => {
			vi.stubEnv('NODE_ENV', 'production');
			// 前の試験でつないだままの接続を使い回すと、つなぐときの検査を通らないので、エージェントを新しくする
			vi.spyOn(httpRequestService, 'getAgentForHttp').mockReturnValue(new HttpRequestService(config).httpAgent);
			const download = vi.spyOn(downloadService, 'downloadUrl');

			await expect(fileResolver.downloadAndDetectTypeFromUrl(remotePngUrl)).rejects.toThrow(/Blocked address|Socket is closed/);

			expect(download).toHaveBeenCalledTimes(1);
		});

		test('失敗しても枠が戻り、ホストの記録と一時ファイルが残らない', async () => {
			vi.stubEnv('NODE_ENV', 'production');
			const paths: string[] = [];
			const download = vi.spyOn(downloadService, 'downloadUrl').mockImplementation(async (url, dest) => {
				paths.push(dest);
				await writeDummy(url, dest);
				throw new StatusError('404 Not Found', 404, 'Not Found');
			});

			const results = await Promise.allSettled(Array.from({ length: MAX_CONCURRENT * 2 + 1 }, (_, i) =>
				fileResolver.downloadAndDetectTypeFromUrl(`https://emoji.test/${i}.png`)));

			expect(results.every(x => x.status === 'rejected')).toBe(true);
			expect(download).toHaveBeenCalledTimes(MAX_CONCURRENT * 2 + 1);
			expect(getCountedHosts()).toEqual([]);
			await vi.waitFor(() => expect(paths.filter(x => fs.existsSync(x))).toEqual([]));
		});

		test('型の判定に失敗しても、一時ファイルが残らない', async () => {
			vi.stubEnv('NODE_ENV', 'production');
			let dest = '';
			vi.spyOn(downloadService, 'downloadUrl').mockImplementation(async (url, path) => {
				dest = path;
				return await writeDummy(url, path);
			});
			vi.spyOn(fileInfoService, 'detectType').mockRejectedValue(new Error('detectType'));

			await expect(fileResolver.downloadAndDetectTypeFromUrl('https://emoji.test/a.png')).rejects.toThrow('detectType');

			expect(dest).not.toBe('');
			expect(getCountedHosts()).toEqual([]);
			await vi.waitFor(() => expect(fs.existsSync(dest)).toBe(false));
		});

		test('順番を待つ時間の上限を過ぎたものは、始めずに失敗する', async () => {
			const limiter = new HostDownloadLimiter(1, 20);
			let finish = () => {};
			const first = limiter.run('emoji.test', () => new Promise<void>(resolve => { finish = resolve; }));
			const fn = vi.fn(async () => {});
			// 数が多くても、まとめて片付く
			const waiting = Promise.allSettled(Array.from({ length: 20000 }, () => limiter.run('emoji.test', fn)));
			await new Promise(resolve => setTimeout(resolve, 50));
			finish();
			await first;
			const rest = await waiting;

			expect(rest.every(x => x.status === 'rejected')).toBe(true);
			expect(fn).not.toHaveBeenCalled();
			expect(limiter['hosts'].size).toBe(0);
		});

		test('失敗の理由のエラーコードをログに出し、URL は出さない', async () => {
			const { url, agent } = createUnreachable();
			vi.spyOn(httpRequestService, 'getAgentForHttp').mockReturnValue(agent);
			const log = vi.spyOn(fileServerService['logger'], 'error').mockImplementation(() => {});

			const res = await fastify.inject({
				method: 'GET',
				url: `/proxy/any?url=${encodeURIComponent(url)}&emoji=1`,
				headers: { 'user-agent': 'Mozilla/5.0' },
			});

			expect(res.statusCode).toBe(500);
			expect(log.mock.calls).toEqual([['RequestError (connect ECONNREFUSED)']]);
		});
	});
});
