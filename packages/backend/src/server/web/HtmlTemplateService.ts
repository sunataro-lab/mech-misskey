/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { resolve } from 'node:path';
import { promises as fsp } from 'node:fs';
import { languages } from 'i18n/const';
import { Injectable, Inject } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { htmlSafeJsonStringify } from '@/misc/json-stringify-html-safe.js';
import { query } from '@/misc/prelude/url.js';
import { MetaEntityService } from '@/core/entities/MetaEntityService.js';
import type { FastifyReply } from 'fastify';
import type { Manifest } from 'vite';
import type { Config } from '@/config.js';
import type { MiMeta } from '@/models/Meta.js';
import type { CommonData, FrontendPreloads, ViteFiles } from './views/_.js';

/** 起動の JS が動的に読むが、どの画面でも最初に要るもの */
const STARTUP_DYNAMIC_IMPORTS = ['../icons-subsetter/built/tabler-icons-frontend.css'];
/** ログインしていない人がトップを開いたときに要るもの。一覧に無い名前は無視する（MkMechEntrance は入口の場面で、外すときはここからも消す） */
const ENTRANCE_DYNAMIC_IMPORTS = ['src/ui/visitor.vue', 'src/pages/welcome.vue', 'src/components/MkMechEntrance.vue'];
/** ログインしている人に要るもの。ホームのタイムラインと、main-boot.ts がマウントの前に読む部品 */
const SIGNED_IN_DYNAMIC_IMPORTS = ['src/ui/universal.vue', 'src/pages/timeline.vue', 'src/components/MkPostFormDialog.vue', 'src/components/MkEmojiPickerDialog.vue'];
/** アイコンのフォント。アイコンの CSS が届くまで見つからないので、先に読ませる */
const STARTUP_FONTS = ['../icons-subsetter/built/tabler-icons-frontend.woff2'];

/** 先に読むファイル（JS・CSS）を、静的な import をたどって集める。entryIds のチャンク自身も含む */
export function collectPreloads(manifest: Manifest, entryIds: string[], exclude: ReadonlySet<string> = new Set()): string[] {
	const seen = new Set<string>();
	const files = new Set<string>();

	function visit(id: string) {
		if (seen.has(id)) return;
		seen.add(id);
		if (!Object.hasOwn(manifest, id)) return;
		const chunk = manifest[id];
		// 文言はビルドのときに各ファイルへ埋め込まれるので、文言だけのチャンクは実際には読まれない（packages/frontend-builder の locale-inliner）
		if (chunk.name === 'i18n') return;
		files.add(chunk.file);
		for (const css of chunk.css ?? []) files.add(css);
		for (const imported of chunk.imports ?? []) visit(imported);
	}

	for (const id of entryIds) visit(id);

	return Array.from(files).filter(file => !exclude.has(file));
}

@Injectable()
export class HtmlTemplateService {
	private frontendAssetsReady?: Promise<void>;
	private readonly frontendViteBuilt: string;
	private readonly frontendEmbedViteBuilt: string;
	public frontendViteFiles: ViteFiles | null = null;
	public frontendPreloads: FrontendPreloads | null = null;
	public frontendPreloaderJs: string | null = null;
	public frontendBootloaderJs: string | null = null;
	public frontendBootloaderCss: string | null = null;
	public frontendEmbedViteFiles: ViteFiles | null = null;
	public frontendEmbedBootloaderJs: string | null = null;
	public frontendEmbedBootloaderCss: string | null = null;

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private meta: MiMeta,

		private metaEntityService: MetaEntityService,
	) {
		this.frontendViteBuilt = resolve(this.config.rootDir, 'built/_frontend_vite_');
		this.frontendEmbedViteBuilt = resolve(this.config.rootDir, 'built/_frontend_embed_vite_');
	}

	// 初期ロードで読み込むべきファイルのパスを収集する。
	// See https://ja.vite.dev/guide/backend-integration
	@bindThis
	private collectViteAssetFiles(manifest: Manifest): ViteFiles {
		const entryFile = Object.values(manifest).find((chunk) => chunk.isEntry);
		if (!entryFile) return {
			entryJs: null,
			css: [],
			modulePreloads: [],
		};

		const seenChunkIds = new Set<string>();
		const cssFiles = new Set<string>();
		const modulePreloads = new Set<string>();

		if (entryFile.css) {
			entryFile.css.forEach((css) => cssFiles.add(css));
		}

		if (entryFile.imports != null && Array.isArray(entryFile.imports)) {
			function collectImports(imports: string[], recursive = false) {
				for (const importId of imports) {
					if (seenChunkIds.has(importId)) continue;
					seenChunkIds.add(importId);

					const importedChunk = manifest[importId];
					if (!importedChunk) return;

					if (importedChunk.css) {
						importedChunk.css.forEach((css) => cssFiles.add(css));
					}

					if (importedChunk.imports != null && Array.isArray(importedChunk.imports)) {
						collectImports(importedChunk.imports, true);
					}

					if (!recursive) {
						modulePreloads.add(importedChunk.file);
					}
				}
			}

			collectImports(entryFile.imports);
		}

		return {
			entryJs: entryFile.file,
			css: Array.from(cssFiles),
			modulePreloads: Array.from(modulePreloads),
		};
	}

	// import の入れ子を順にたどると往復が重なるので、起動に要るファイルを loader/preload.js にまとめて知らせる
	@bindThis
	private collectFrontendPreloads(manifest: Manifest): FrontendPreloads {
		const entryId = Object.keys(manifest).find(id => manifest[id].isEntry);
		if (entryId == null) return { startup: [], entrance: [], signedIn: [] };

		// CSS のうち link で HTML に書くものは、そちらで読まれる
		const linkedCss = new Set(this.frontendViteFiles?.css ?? []);
		const startup = collectPreloads(manifest, [entryId, ...STARTUP_DYNAMIC_IMPORTS], linkedCss);
		const loaded = new Set([...linkedCss, ...startup]);

		return {
			startup: [...startup, ...STARTUP_FONTS.filter(id => Object.hasOwn(manifest, id)).map(id => manifest[id].file)],
			entrance: collectPreloads(manifest, ENTRANCE_DYNAMIC_IMPORTS, loaded),
			signedIn: collectPreloads(manifest, SIGNED_IN_DYNAMIC_IMPORTS, loaded),
		};
	}

	@bindThis
	private async prepareFrontendAssets() {
		const [
			bootJs,
			bootCss,
			embedBootJs,
			embedBootCss,
		] = await Promise.all([
			fsp.readFile(resolve(this.frontendViteBuilt, 'loader/boot.js'), 'utf-8').catch(() => null),
			fsp.readFile(resolve(this.frontendViteBuilt, 'loader/style.css'), 'utf-8').catch(() => null),
			fsp.readFile(resolve(this.frontendEmbedViteBuilt, 'loader/boot.js'), 'utf-8').catch(() => null),
			fsp.readFile(resolve(this.frontendEmbedViteBuilt, 'loader/style.css'), 'utf-8').catch(() => null),
		]);

		let feViteManifest: Manifest | null = null;
		let embedFeViteManifest: Manifest | null = null;

		if (this.config.frontendManifestExists) {
			const manifestContent = await fsp.readFile(resolve(this.frontendViteBuilt, 'manifest.json'), 'utf-8').catch(() => null);
			feViteManifest = manifestContent ? JSON.parse(manifestContent) : null;
		}

		if (this.config.frontendEmbedManifestExists) {
			const manifestContent = await fsp.readFile(resolve(this.frontendEmbedViteBuilt, 'manifest.json'), 'utf-8').catch(() => null);
			embedFeViteManifest = manifestContent ? JSON.parse(manifestContent) : null;
		}

		if (feViteManifest != null) {
			this.frontendViteFiles = this.collectViteAssetFiles(feViteManifest);
			this.frontendPreloads = this.collectFrontendPreloads(feViteManifest);
			this.frontendPreloaderJs = await fsp.readFile(resolve(this.frontendViteBuilt, 'loader/preload.js'), 'utf-8').catch(() => null);
		}

		if (bootJs != null) {
			this.frontendBootloaderJs = bootJs;
		}

		if (bootCss != null) {
			this.frontendBootloaderCss = bootCss;
		}

		if (embedFeViteManifest != null) {
			this.frontendEmbedViteFiles = this.collectViteAssetFiles(embedFeViteManifest);
		}

		if (embedBootJs != null) {
			this.frontendEmbedBootloaderJs = embedBootJs;
		}

		if (embedBootCss != null) {
			this.frontendEmbedBootloaderCss = embedBootCss;
		}
	}

	/**
	 * 起動画面に出すアイコン。元の画像は大きいことが多いので、メディアプロキシで縮めたものを使う。
	 * 判定と URL は frontend の small-icon.ts と同じにして、読み込みを 1 回で済ませる
	 */
	@bindThis
	private getSplashIconUrl(): string | null {
		const iconUrl = this.meta.iconUrl;
		if (!iconUrl || !/^https?:\/\//.test(iconUrl)) return iconUrl;
		if (/\.svg(?:[?#]|$)/i.test(iconUrl)) return iconUrl;
		if (iconUrl.startsWith(`${this.config.mediaProxy}/`)) return iconUrl;
		if (iconUrl.startsWith(`${this.config.url}/`) && !iconUrl.startsWith(`${this.config.url}/files/`)) return iconUrl;
		return `${this.config.mediaProxy}/image.webp?${query({ url: iconUrl, fallback: '1', avatar: '1', small: '1' })}`;
	}

	@bindThis
	public async getCommonData(): Promise<CommonData> {
		await (this.frontendAssetsReady ??= this.prepareFrontendAssets().catch(error => {
			this.frontendAssetsReady = undefined;
			throw error;
		}));

		return {
			version: this.config.version,
			config: this.config,
			langs: [...languages],
			instanceName: this.meta.name ?? 'Misskey',
			icon: this.meta.iconUrl,
			splashIcon: this.getSplashIconUrl(),
			appleTouchIcon: this.meta.app512IconUrl,
			themeColor: this.meta.themeColor,
			serverErrorImageUrl: this.meta.serverErrorImageUrl ?? 'https://xn--931a.moe/assets/error.jpg',
			infoImageUrl: this.meta.infoImageUrl ?? 'https://xn--931a.moe/assets/info.jpg',
			notFoundImageUrl: this.meta.notFoundImageUrl ?? 'https://xn--931a.moe/assets/not-found.jpg',
			instanceUrl: this.config.url,
			metaJson: htmlSafeJsonStringify(await this.metaEntityService.packDetailed(this.meta)),
			now: Date.now(),
			federationEnabled: this.meta.federation !== 'none',
			frontendViteFiles: this.frontendViteFiles,
			frontendPreloads: this.frontendPreloads,
			frontendPreloaderJs: this.frontendPreloaderJs,
			frontendBootloaderJs: this.frontendBootloaderJs,
			frontendBootloaderCss: this.frontendBootloaderCss,
			frontendEmbedViteFiles: this.frontendEmbedViteFiles,
			frontendEmbedBootloaderJs: this.frontendEmbedBootloaderJs,
			frontendEmbedBootloaderCss: this.frontendEmbedBootloaderCss,
		};
	}

	public static async replyHtml(reply: FastifyReply, html: string | Promise<string>) {
		reply.header('Content-Type', 'text/html; charset=utf-8');
		const _html = await html;
		return reply.send(_html);
	}
}
