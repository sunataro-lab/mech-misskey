/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';
import { GlobalModule } from '@/GlobalModule.js';
import { FileInfo, FileInfoService } from '@/core/FileInfoService.js';
//import { DI } from '@/di-symbols.js';
import { SensitiveMediaDetectionService } from '@/core/SensitiveMediaDetectionService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { correctFilename } from '@/misc/correct-filename.js';
import type { TestingModule } from '@nestjs/testing';

const _filename = fileURLToPath(import.meta.url);
const _dirname = dirname(_filename);
const resources = `${_dirname}/../resources`;

describe('FileInfoService', () => {
	let app: TestingModule;
	let fileInfoService: FileInfoService;
	const strip = (fileInfo: FileInfo): Omit<Partial<FileInfo>, 'warnings' | 'blurhash' | 'sensitive' | 'porn'> => {
		const fi: Partial<FileInfo> = fileInfo;
		delete fi.warnings;
		delete fi.sensitive;
		delete fi.blurhash;
		delete fi.porn;

		return fi;
	}

	beforeAll(async () => {
		app = await Test.createTestingModule({
			imports: [
				GlobalModule,
			],
			providers: [
				SensitiveMediaDetectionService,
				LoggerService,
				FileInfoService,
			],
		})
			.useMocker((token) => {
				//if (token === SensitiveMediaDetectionService) {
				//	return {  };
				//}
				if (typeof token === 'function') {
					return mockDeep<typeof token>();
				}
			})
			.compile();

		app.enableShutdownHooks();

		fileInfoService = app.get<FileInfoService>(FileInfoService);
	});

	afterAll(async () => {
		await app.close();
	});

	test('Empty file', async () => {
		const path = `${resources}/emptyfile`;
		const info = strip(await fileInfoService.getFileInfo(path, { skipSensitiveDetection: true }));
		assert.deepStrictEqual(info, {
			size: 0,
			md5: 'd41d8cd98f00b204e9800998ecf8427e',
			type: {
				mime: 'application/octet-stream',
				ext: null,
			},
			width: undefined,
			height: undefined,
			orientation: undefined,
		});
	});

	describe('IMAGE', () => {
		test('Generic JPEG', async () => {
			const path = `${resources}/192.jpg`;
			const info = strip(await fileInfoService.getFileInfo(path, { skipSensitiveDetection: true }));
			assert.deepStrictEqual(info, {
				size: 5131,
				md5: '8c9ed0677dd2b8f9f7472c3af247e5e3',
				type: {
					mime: 'image/jpeg',
					ext: 'jpg',
				},
				width: 192,
				height: 192,
				orientation: undefined,
			});
		});

		test('Generic APNG', async () => {
			const path = `${resources}/anime.png`;
			const info = strip(await fileInfoService.getFileInfo(path, { skipSensitiveDetection: true }));
			assert.deepStrictEqual(info, {
				size: 1868,
				md5: '08189c607bea3b952704676bb3c979e0',
				type: {
					mime: 'image/apng',
					ext: 'apng',
				},
				width: 256,
				height: 256,
				orientation: undefined,
			});
		});

		test('Generic AGIF', async () => {
			const path = `${resources}/anime.gif`;
			const info = strip(await fileInfoService.getFileInfo(path, { skipSensitiveDetection: true }));
			assert.deepStrictEqual(info, {
				size: 2248,
				md5: '32c47a11555675d9267aee1a86571e7e',
				type: {
					mime: 'image/gif',
					ext: 'gif',
				},
				width: 256,
				height: 256,
				orientation: undefined,
			});
		});

		test('PNG with alpha', async () => {
			const path = `${resources}/with-alpha.png`;
			const info = strip(await fileInfoService.getFileInfo(path, { skipSensitiveDetection: true }));
			assert.deepStrictEqual(info, {
				size: 3772,
				md5: 'f73535c3e1e27508885b69b10cf6e991',
				type: {
					mime: 'image/png',
					ext: 'png',
				},
				width: 256,
				height: 256,
				orientation: undefined,
			});
		});

		test('Generic SVG', async () => {
			const path = `${resources}/image.svg`;
			const info = strip(await fileInfoService.getFileInfo(path, { skipSensitiveDetection: true }));
			assert.deepStrictEqual(info, {
				size: 505,
				md5: 'b6f52b4b021e7b92cdd04509c7267965',
				type: {
					mime: 'image/svg+xml',
					ext: 'svg',
				},
				width: 256,
				height: 256,
				orientation: undefined,
			});
		});

		test('SVG with XML definition', async () => {
			// https://github.com/misskey-dev/misskey/issues/4413
			const path = `${resources}/with-xml-def.svg`;
			const info = strip(await fileInfoService.getFileInfo(path, { skipSensitiveDetection: true }));
			assert.deepStrictEqual(info, {
				size: 544,
				md5: '4b7a346cde9ccbeb267e812567e33397',
				type: {
					mime: 'image/svg+xml',
					ext: 'svg',
				},
				width: 256,
				height: 256,
				orientation: undefined,
			});
		});

		test('Dimension limit', async () => {
			const path = `${resources}/25000x25000.png`;
			const info = strip(await fileInfoService.getFileInfo(path, { skipSensitiveDetection: true }));
			assert.deepStrictEqual(info, {
				size: 75933,
				md5: '268c5dde99e17cf8fe09f1ab3f97df56',
				type: {
					mime: 'application/octet-stream',	// do not treat as image
					ext: null,
				},
				width: 25000,
				height: 25000,
				orientation: undefined,
			});
		});

		test('Rotate JPEG', async () => {
			const path = `${resources}/rotate.jpg`;
			const info = strip(await fileInfoService.getFileInfo(path, { skipSensitiveDetection: true }));
			assert.deepStrictEqual(info, {
				size: 12624,
				md5: '68d5b2d8d1d1acbbce99203e3ec3857e',
				type: {
					mime: 'image/jpeg',
					ext: 'jpg',
				},
				width: 512,
				height: 256,
				orientation: 8,
			});
		});
	});

	describe('AUDIO', () => {
		test('MP3', async () => {
			const path = `${resources}/kick_gaba7.mp3`;
			const info = strip(await fileInfoService.getFileInfo(path, { skipSensitiveDetection: true }));
			delete info.width;
			delete info.height;
			delete info.orientation;
			assert.deepStrictEqual(info, {
				size: 19853,
				md5: '4f557df8548bc3cecc794c652f690446',
				type: {
					mime: 'audio/mpeg',
					ext: 'mp3',
				},
			});
		});

		test('WAV', async () => {
			const path = `${resources}/kick_gaba7.wav`;
			const info = strip(await fileInfoService.getFileInfo(path, { skipSensitiveDetection: true }));
			delete info.width;
			delete info.height;
			delete info.orientation;
			assert.deepStrictEqual(info, {
				size: 87630,
				md5: '8bc9bb4fe5e77bb1871448209be635c1',
				type: {
					mime: 'audio/wav',
					ext: 'wav',
				},
			});
		});

		test('AAC', async () => {
			const path = `${resources}/kick_gaba7.aac`;
			const info = strip(await fileInfoService.getFileInfo(path, { skipSensitiveDetection: true }));
			delete info.width;
			delete info.height;
			delete info.orientation;
			assert.deepStrictEqual(info, {
				size: 7291,
				md5: '2789323f05e3392b648066f50be6a2a6',
				type: {
					mime: 'audio/aac',
					ext: 'aac',
				},
			});
		});

		test('FLAC', async () => {
			const path = `${resources}/kick_gaba7.flac`;
			const info = strip(await fileInfoService.getFileInfo(path, { skipSensitiveDetection: true }));
			delete info.width;
			delete info.height;
			delete info.orientation;
			assert.deepStrictEqual(info, {
				size: 108793,
				md5: 'bc0f3adfe0e1ca99ae6c7528c46b3173',
				type: {
					mime: 'audio/flac',
					ext: 'flac',
				},
			});
		});

		test('MPEG-4 AUDIO (M4A)', async () => {
			const path = `${resources}/kick_gaba7.m4a`;
			const info = strip(await fileInfoService.getFileInfo(path, { skipSensitiveDetection: true }));
			delete info.width;
			delete info.height;
			delete info.orientation;
			assert.deepStrictEqual(info, {
				size: 9817,
				md5: '74c9279a4abe98789565f1dc1a541a42',
				type: {
					mime: 'audio/mp4',
					ext: 'm4a',
				},
			});
		});

		test('WEBM AUDIO', async () => {
			const path = `${resources}/kick_gaba7.webm`;
			const info = strip(await fileInfoService.getFileInfo(path, { skipSensitiveDetection: true }));
			delete info.width;
			delete info.height;
			delete info.orientation;
			assert.deepStrictEqual(info, {
				size: 8879,
				md5: '53bc1adcb6acbbda67ff9bd484896438',
				type: {
					mime: 'audio/webm',
					ext: 'webm',
				},
			});
		});
	});

	// Mech-Misskey: STL は拡張子で model/stl にする
	describe('STL', () => {
		const stlInfo = async (file: string, fileName?: string) => {
			const info = strip(await fileInfoService.getFileInfo(`${resources}/${file}`, { fileName, skipSensitiveDetection: true }));
			delete info.width;
			delete info.height;
			delete info.orientation;
			return info;
		};

		test('ASCII STL', async () => {
			assert.deepStrictEqual(await stlInfo('tetra-ascii.stl', 'tetra-ascii.stl'), {
				size: 974,
				md5: '57b763a92eb0319381deb77e9a170b8e',
				type: {
					mime: 'model/stl',
					ext: 'stl',
				},
			});
		});

		test('バイナリの STL（拡張子が大文字）', async () => {
			assert.deepStrictEqual(await stlInfo('tetra-binary.stl', 'Part.STL'), {
				size: 284,
				md5: '6f77c4ff538fcc555cc5ac34ddbbe3a9',
				type: {
					mime: 'model/stl',
					ext: 'stl',
				},
			});
		});

		test('ファイル名が無ければ今までどおり octet-stream', async () => {
			const info = await stlInfo('tetra-binary.stl');
			assert.deepStrictEqual(info.type, {
				mime: 'application/octet-stream',
				ext: null,
			});
		});
	});

	// Mech-Misskey: 中身が文字の図面・加工・結晶構造のファイル
	describe('DXF・Gerber・G コード・CIF・CSV', () => {
		let dir: string;
		const typeOf = async (fileName: string, body: string | Buffer) => {
			const path = join(dir, 'file');
			await writeFile(path, body);
			return (await fileInfoService.getFileInfo(path, { fileName, skipSensitiveDetection: true })).type;
		};
		const DXF = '  0\nSECTION\n  2\nENTITIES\n  0\nENDSEC\n  0\nEOF\n';
		const CIF = 'data_nacl\n_cell_length_a 5.6402(3)\nloop_\n_atom_site_label\n_atom_site_fract_x\nNa1 0\nCl1 0.5\n';

		beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), 'mech-file-')); });
		afterAll(async () => { await rm(dir, { recursive: true }); });

		test.each([
			['part.dxf', DXF],
			['PART.DXF', DXF],
			['top.gtl', '%FSLAX46Y46*%\n%MOMM*%\nM02*\n'],
			['board.GBR', '%FSLAX46Y46*%\nM02*\n'],
			['o1000.nc', '%\nG21 G90\nG0 X0 Y0\nM30\n%\n'],
			['print.gcode', 'G28\nG1 X10 F1200\n'],
			['nacl.cif', CIF],
			['NACL.CIF', CIF],
			['comment.cif', `#\\#CIF_1.1\n${CIF}`],
			['sjis.dxf', Buffer.concat([Buffer.from(DXF), Buffer.from([0x90, 0x7d, 0x96, 0xca])])],
		])('%s は text/plain で、名前は変わらない', async (name, body) => {
			const type = await typeOf(name, body);
			assert.deepStrictEqual(type, { mime: 'text/plain', ext: null });
			assert.strictEqual(correctFilename(name, type.ext), name);
		});

		test('拡張子が大文字の CSV', async () => {
			const type = await typeOf('DATA.CSV', 'a,b\n1,2\n');
			assert.deepStrictEqual(type, { mime: 'text/csv', ext: 'csv' });
			assert.strictEqual(correctFilename('DATA.CSV', type.ext), 'DATA.CSV');
		});

		test.each([
			['binary.nc', Buffer.from([0x47, 0x00, 0x01, 0x02])],
			['binary.dxf', Buffer.from('AutoCAD Binary DXF\r\n\x1a\0', 'latin1')],
			['binary.cif', Buffer.concat([Buffer.from(CIF), Buffer.from([0x00])])],
			['memo.xyz', 'text'],
		])('%s は今までどおり octet-stream', async (name, body) => {
			assert.deepStrictEqual(await typeOf(name, body), { mime: 'application/octet-stream', ext: null });
		});
	});
});
