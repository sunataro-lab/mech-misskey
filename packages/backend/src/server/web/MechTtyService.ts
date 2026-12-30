/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { setImmediate } from 'node:timers/promises';
import { Inject, Injectable } from '@nestjs/common';
import { Brackets, In, IsNull } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import type { MiMeta, MiNote, MiUser, NotesRepository, UsersRepository } from '@/models/_.js';
import type { Packed } from '@/misc/json-schema.js';
import { MAX_NOTE_TEXT_LENGTH } from '@/const.js';
import { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import { FanoutTimelineEndpointService } from '@/core/FanoutTimelineEndpointService.js';
import { QueryService } from '@/core/QueryService.js';
import { RoleService } from '@/core/RoleService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { RateLimiterService } from '@/server/api/RateLimiterService.js';
import { getIpHash } from '@/misc/get-ip-hash.js';
import { isQuote, isRenote } from '@/misc/is-renote.js';
import { bindThis } from '@/decorators.js';
import { ClientLoggerService } from './ClientLoggerService.js';
import { MechTtyBusyError, MechTtyPageCache } from './MechTtyPageCache.js';
import {
	createTtyBlock, formatTtyAgo, formatTtyDate, mfmToTtySpans, parseTtyWidth, renderTtyPage, toTtyLine,
	TTY_BODY_MAX_CHARS, TTY_BODY_MAX_LINES, TTY_WIDTH_DEFAULT, TTY_WIDTH_MAX, TTY_WIDTH_MIN,
} from './mech-tty-text.js';
import type { TtyBlock, TtySpan } from './mech-tty-text.js';
import type { FastifyError, FastifyInstance, FastifyPluginOptions, FastifyReply, FastifyRequest } from 'fastify';

/** 1 回に出すノートの数 */
export const TTY_NOTES_LIMIT = 15;
/** 接続元ごとに 1 分に受け付ける回数 */
export const TTY_RATE_LIMIT = 20;
/** 中身を使い回す長さと数、同時に作る数 */
export const TTY_PAGE_LIFETIME = 1000 * 30;
export const TTY_PAGE_MAX = 200;
export const TTY_BUILDING_MAX = 4;
/** 使い回す中身の文字数の合計。1 文字に 70 バイトほど使う */
export const TTY_CACHE_MAX_LENGTH = 500_000;
/** 1 画面で MFM の解釈に使う時間の目安 [ms]。超えたら、残りのノートの本文は出さない */
const PARSE_BUDGET = 200;

const NAME_MAX = 40;
const ACCT_MAX = 80;

/**
 * - content: 中身を出す
 * - link: 名前とアドレスだけを出す
 * - none: 何も出さない
 */
type TargetView = 'content' | 'link' | 'none';

type BuildContext = {
	now: number;
	parseTime: number;
	/** 返信先・引用元・リノート元 (その先のものも含む) */
	targets: Map<MiNote['id'], MiNote>;
};

/**
 * 端末で読む文字の画面 (Mech-Misskey で追加)。
 * ログインしていない人に見せてよいものだけを出す
 */
@Injectable()
export class MechTtyService {
	private readonly pages = new MechTtyPageCache<TtyBlock[]>({
		lifetime: TTY_PAGE_LIFETIME,
		maxPages: TTY_PAGE_MAX,
		maxBuilding: TTY_BUILDING_MAX,
		sizeOf: blocks => blocks.reduce((sum, block) => sum + block.cells.length, 0),
		maxTotalSize: TTY_CACHE_MAX_LENGTH,
	});

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.notesRepository)
		private notesRepository: NotesRepository,

		private noteEntityService: NoteEntityService,
		private fanoutTimelineEndpointService: FanoutTimelineEndpointService,
		private queryService: QueryService,
		private roleService: RoleService,
		private utilityService: UtilityService,
		private rateLimiterService: RateLimiterService,
		private clientLoggerService: ClientLoggerService,
	) {
	}

	//#region 応答

	@bindThis
	public createServer(fastify: FastifyInstance, options: FastifyPluginOptions, done: (err?: Error) => void) {
		fastify.addHook('onRequest', (request, reply, done) => {
			this.setHeaders(reply);
			done();
		});

		fastify.setErrorHandler<FastifyError>(async (error, request, reply) => {
			this.setHeaders(reply);
			if (error instanceof MechTtyBusyError) {
				reply.code(503);
				reply.header('Retry-After', '5');
				return this.renderMessage(request, '混んでいます。少し待ってから、もう一度試してください。');
			}
			this.clientLoggerService.logger.error(`Internal error occurred in ${request.routeOptions.url}: ${error.message}`, {
				code: error.name,
				stack: error.stack,
			});
			reply.code(500);
			return this.renderMessage(request, 'エラーが発生しました。');
		});

		fastify.get('/tty', this.handle);
		fastify.get('/tty/*', this.handle);

		done();
	}

	private setHeaders(reply: FastifyReply) {
		reply.header('Content-Type', 'text/plain; charset=utf-8');
		reply.header('Cache-Control', 'private, no-store');
		reply.header('X-Content-Type-Options', 'nosniff');
		reply.header('X-Robots-Tag', 'noindex, noai');
	}

	@bindThis
	private async handle(request: FastifyRequest, reply: FastifyReply): Promise<string> {
		if (this.config.enableIpRateLimit) {
			if (process.env.NODE_ENV === 'production' && (request.ip === '::1' || request.ip === '127.0.0.1')) {
				this.clientLoggerService.logger.warn('Received /tty request from localhost IP address for rate limiting in production environment. This is likely due to an improper trustProxy setting in the config file.');
			}

			const rateLimit = await this.rateLimiterService.limit({ key: 'mech-tty', duration: 1000 * 60, max: TTY_RATE_LIMIT }, getIpHash(request.ip));
			if (rateLimit != null) {
				reply.code(429);
				reply.header('Retry-After', '60');
				return this.renderMessage(request, `アクセスが多すぎます。1 分に ${TTY_RATE_LIMIT} 回まで読めます。`);
			}
		}

		const path = (request.params as { '*'?: string })['*'] ?? '';

		if (path === 'help') return this.render(request, this.createHelpPage());

		if (path === '') {
			// サーバー全体の設定で決まり、読む人によらない
			const policies = await this.roleService.getUserPolicies(null);
			if (!policies.ltlAvailable || this.meta.ugcVisibilityForVisitor === 'none') {
				reply.code(403);
				return this.renderMessage(request, 'このサーバーでは、ログインしていない人はローカルタイムラインを見られません。');
			}
			const page = await this.pages.get('local', this.buildLocalTimeline);
			return this.render(request, page!);
		}

		const page = await this.getPage(path);
		if (page == null) {
			reply.code(404);
			return this.renderMessage(request, '見つかりません。');
		}
		return this.render(request, page);
	}

	/** 形の合わない名前と ID は、DB を見ずに「見つかりません」にする */
	private async getPage(path: string): Promise<TtyBlock[] | null> {
		const username = /^@(\w{1,20})$/.exec(path)?.[1].toLowerCase();
		if (username != null) return await this.pages.get(`user:${username}`, () => this.buildUserPage(username));

		const noteId = /^notes\/([a-zA-Z0-9]{1,32})$/.exec(path)?.[1];
		if (noteId != null) return await this.pages.get(`note:${noteId}`, () => this.buildNotePage(noteId));

		return null;
	}

	private render(request: FastifyRequest, blocks: readonly TtyBlock[]): string {
		const query = request.query as Record<string, unknown>;
		return renderTtyPage(blocks, {
			width: parseTtyWidth(query['w']),
			color: query['plain'] === undefined,
		});
	}

	private renderMessage(request: FastifyRequest, message: string): string {
		return this.render(request, [
			createTtyBlock([{ text: message, style: 'text' }]),
			this.createFooter(),
		]);
	}

	//#endregion

	//#region 画面

	private createHeading(title: string, path: string): TtyBlock[] {
		return [
			createTtyBlock([{ text: toTtyLine(title, 100), style: 'heading' }]),
			createTtyBlock([{ text: `${this.config.url}${path}`, style: 'link' }]),
		];
	}

	private createFooter(): TtyBlock {
		return createTtyBlock([{ text: `使い方: curl ${this.config.url}/tty/help`, style: 'dim' }]);
	}

	private createHelpPage(): TtyBlock[] {
		const rows: [string, string][] = [
			['/tty', 'ローカルタイムライン'],
			['/tty/@ユーザー名', 'そのユーザーのノート（このサーバーのユーザーだけ）'],
			['/tty/notes/ノートのID', 'ノート 1 件'],
			['/tty/help', 'この使い方'],
			['?plain', '色を付けない'],
			[`?w=${TTY_WIDTH_MIN}〜${TTY_WIDTH_MAX}`, `1 行の幅。はじめは ${TTY_WIDTH_DEFAULT}`],
		];
		return [
			...this.createHeading(`${this.serverName} をターミナルで読む`, '/tty'),
			createTtyBlock([]),
			createTtyBlock([{ text: `curl ${this.config.url}/tty`, style: 'strong' }], { indent: 2 }),
			createTtyBlock([{ text: `curl '${this.config.url}/tty?plain&w=100'`, style: 'strong' }], { indent: 2 }),
			createTtyBlock([]),
			...rows.flatMap(([name, description]) => [
				createTtyBlock([{ text: name, style: 'link' }], { indent: 2 }),
				createTtyBlock([{ text: description, style: 'text' }], { indent: 6 }),
			]),
			createTtyBlock([]),
			createTtyBlock([{ text: `ログインしていない人に公開されているノートだけを、新しい順に ${TTY_NOTES_LIMIT} 件まで表示します。1 分に ${TTY_RATE_LIMIT} 回まで読めます。続けて見るときは watch を使ってください。`, style: 'text' }]),
			createTtyBlock([{ text: `watch -n 60 curl -s '${this.config.url}/tty?plain'`, style: 'strong' }], { indent: 2 }),
		];
	}

	private get serverName(): string {
		return toTtyLine(this.meta.name ?? 'Misskey', NAME_MAX);
	}

	@bindThis
	private async buildLocalTimeline(): Promise<TtyBlock[]> {
		const notes = await this.fetchLocalTimeline();
		return [
			...this.createHeading(`${this.serverName} ローカルタイムライン`, '/tty'),
			...await this.buildNotes(notes, note => note.visibility === 'public'),
			createTtyBlock([]),
			this.createFooter(),
		];
	}

	private async buildUserPage(usernameLower: string): Promise<TtyBlock[] | null> {
		if (this.meta.ugcVisibilityForVisitor === 'none') return null;

		const user = await this.usersRepository.findOneBy({ usernameLower, host: IsNull() });
		if (user == null || !this.isUserOpen(user)) return null;

		const notes = await this.fetchUserNotes(user);
		return [
			...this.createHeading(`${toTtyLine(user.name ?? user.username, NAME_MAX)} @${user.username}`, `/tty/@${user.username}`),
			...await this.buildNotes(notes, () => true),
			createTtyBlock([]),
			this.createFooter(),
		];
	}

	private async buildNotePage(noteId: string): Promise<TtyBlock[] | null> {
		const note = await this.notesRepository.findOne({
			where: { id: noteId, userHost: IsNull(), channelId: IsNull(), visibility: In(['public', 'home']) },
			relations: {
				user: true,
				reply: { user: true },
				renote: { user: true },
			},
		});
		if (note == null || !this.isUserOpen(note.user!)) return null;

		const packed = await this.noteEntityService.pack(note, null, { detail: true });
		const context = await this.createContext([note]);
		const blocks = this.buildNote(note, packed, context);
		if (blocks == null) return null;
		return [
			...blocks,
			createTtyBlock([{ text: formatTtyDate(new Date(packed.createdAt)), style: 'dim' }], { indent: 2 }),
			createTtyBlock([]),
			this.createFooter(),
		];
	}

	//#endregion

	//#region ノートを集める

	/** notes/local-timeline を、ログインなしで既定の引数で呼んだときと同じ範囲 */
	private async fetchLocalTimeline(): Promise<MiNote[]> {
		const getFromDb = async (untilId: string | null, sinceId: string | null, limit: number) => {
			const query = this.createNotesQuery(untilId, sinceId)
				.andWhere('(note.visibility = \'public\') AND (note.userHost IS NULL) AND (note.channelId IS NULL)')
				.andWhere(new Brackets(qb => {
					qb
						.where('note.replyId IS NULL')
						.orWhere('note.replyUserId = note.userId');
				}));
			this.queryService.generateBaseNoteFilteringQuery(query, null);
			return await query.limit(limit).getMany();
		};

		if (!this.meta.enableFanoutTimeline) return await getFromDb(null, null, TTY_NOTES_LIMIT);

		return await this.fanoutTimelineEndpointService.getMiNotes({
			untilId: null,
			sinceId: null,
			limit: TTY_NOTES_LIMIT,
			allowPartial: false,
			me: null,
			useDbFallback: this.meta.enableFanoutTimelineDbFallback,
			redisTimelines: ['localTimeline'],
			excludePureRenotes: false,
			dbFallback: getFromDb,
		});
	}

	/** users/notes を、ログインなしで既定の引数で呼んだときと同じ範囲 */
	private async fetchUserNotes(user: MiUser): Promise<MiNote[]> {
		const getFromDb = async (untilId: string | null, sinceId: string | null, limit: number) => {
			const query = this.createNotesQuery(untilId, sinceId)
				.andWhere('note.userId = :userId', { userId: user.id })
				.andWhere('note.channelId IS NULL');
			this.queryService.generateUgcVisibilityQueryForVisitor(query);
			this.queryService.generateBaseNoteFilteringQuery(query, null, {
				excludeAuthor: true,
				excludeUserFromMute: user.id,
			});
			return await query.limit(limit).getMany();
		};

		if (!this.meta.enableFanoutTimeline) return await getFromDb(null, null, TTY_NOTES_LIMIT);

		return await this.fanoutTimelineEndpointService.getMiNotes({
			untilId: null,
			sinceId: null,
			limit: TTY_NOTES_LIMIT,
			allowPartial: false,
			me: null,
			useDbFallback: true,
			redisTimelines: [`userTimeline:${user.id}`],
			ignoreAuthorFromMute: true,
			ignoreAuthorFromInstanceBlock: true,
			ignoreAuthorFromUserSuspension: true,
			excludePureRenotes: false,
			noteFilter: note => note.channelId == null && (note.visibility === 'public' || note.visibility === 'home'),
			dbFallback: getFromDb,
		});
	}

	private createNotesQuery(untilId: string | null, sinceId: string | null) {
		const query = this.queryService.makePaginationQuery(this.notesRepository.createQueryBuilder('note'), sinceId, untilId)
			.innerJoinAndSelect('note.user', 'user')
			.leftJoinAndSelect('note.reply', 'reply')
			.leftJoinAndSelect('note.renote', 'renote')
			.leftJoinAndSelect('reply.user', 'replyUser')
			.leftJoinAndSelect('renote.user', 'renoteUser');
		this.queryService.generateVisibilityQuery(query, null);
		return query;
	}

	private async createContext(notes: readonly MiNote[]): Promise<BuildContext> {
		const ids = new Set(notes.flatMap(note => [
			note.replyId, note.renoteId, note.renote?.replyId, note.renote?.renoteId,
		]).filter(id => id != null));
		const targets = ids.size === 0 ? [] : await this.notesRepository.find({
			where: { id: In([...ids]) },
			relations: { user: true },
		});
		return {
			now: Date.now(),
			parseTime: 0,
			targets: new Map(targets.map(note => [note.id, note])),
		};
	}

	//#endregion

	//#region 見せてよいか

	private isUserOpen(user: MiUser): boolean {
		return !user.isSuspended && !user.isDeleted && !user.requireSigninToViewContents;
	}

	/** 画面に並べてよいノートか。packed は、ログインなしで pack したもの */
	private isNoteOpen(note: MiNote, packed: Packed<'Note'>): boolean {
		return this.meta.ugcVisibilityForVisitor !== 'none'
			&& packed.isHidden !== true
			&& (packed.visibility === 'public' || packed.visibility === 'home')
			&& note.userHost == null
			&& note.channelId == null
			&& this.isUserOpen(note.user!);
	}

	private getTargetView(note: MiNote | undefined, packed: Packed<'Note'> | null | undefined): TargetView {
		if (note?.user == null || packed == null || packed.isHidden === true) return 'none';
		if (packed.visibility !== 'public' && packed.visibility !== 'home') return 'none';
		if (!this.isUserOpen(note.user)) return 'none';
		if (packed.channel?.isSensitive === true) return 'none';
		if (this.utilityService.isBlockedHost(this.meta.blockedHosts, note.userHost)) return 'none';
		return packed.visibility === 'public' && this.isNoteOpen(note, packed) ? 'content' : 'link';
	}

	//#endregion

	//#region ノートを文字にする

	private async buildNotes(notes: MiNote[], filter: (packed: Packed<'Note'>) => boolean): Promise<TtyBlock[]> {
		const packedNotes = await this.noteEntityService.packMany(notes, null);
		const context = await this.createContext(notes);
		const blocks: TtyBlock[] = [];
		for (const [i, note] of notes.entries()) {
			if (!filter(packedNotes[i])) continue;
			const noteBlocks = this.buildNote(note, packedNotes[i], context);
			if (noteBlocks == null) continue;
			blocks.push(createTtyBlock([]), ...noteBlocks);
			// 解釈が続いて、ほかの要求を待たせないようにする
			await setImmediate();
		}
		if (blocks.length === 0) blocks.push(createTtyBlock([]), createTtyBlock([{ text: 'ノートはありません', style: 'dim' }]));
		return blocks;
	}

	/** 見せてはいけないノートなら null */
	private buildNote(note: MiNote, packed: Packed<'Note'>, context: BuildContext): TtyBlock[] | null {
		if (!this.isNoteOpen(note, packed)) return null;

		if (!isRenote(note) || isQuote(note)) return this.buildNoteContent(packed, context);

		const target = packed.renote;
		const view = this.getTargetView(context.targets.get(note.renoteId), target);
		if (target == null || view === 'none') return null;

		const renoter = createTtyBlock([
			{ text: `${this.getUserName(packed.user)} ${this.getAcct(packed.user)} がリノート`, style: 'dim' },
			{ text: `・${formatTtyAgo(new Date(packed.createdAt), context.now)}`, style: 'dim' },
		]);
		if (view === 'content') return [renoter, ...this.buildNoteContent(target, context)];
		return [renoter, ...this.createTargetBlocks('リノート元', target, view)];
	}

	private buildNoteContent(packed: Packed<'Note'>, context: BuildContext): TtyBlock[] {
		const blocks: TtyBlock[] = [createTtyBlock([
			{ text: this.getUserName(packed.user), style: 'strong' },
			{ text: ` ${this.getAcct(packed.user)}・${formatTtyAgo(new Date(packed.createdAt), context.now)}${packed.visibility === 'home' ? '・ホーム' : ''}`, style: 'dim' },
		])];

		if (packed.replyId != null) {
			blocks.push(...this.createTargetBlocks('返信先', packed.reply, this.getTargetView(context.targets.get(packed.replyId), packed.reply)));
		}

		if (packed.cw != null) {
			blocks.push(
				this.createBodyBlock(packed.cw, context),
				createTtyBlock([{ text: '閲覧注意。続きはブラウザで', style: 'notice' }], { indent: 2 }),
			);
		} else {
			if (packed.text != null) blocks.push(this.createBodyBlock(packed.text, context));

			for (const choice of packed.poll?.choices ?? []) {
				blocks.push(createTtyBlock([{ text: `・${toTtyLine(choice.text, 100)}（${choice.votes}票）`, style: 'text' }], { indent: 2 }));
			}

			if (packed.files != null && packed.files.length > 0) {
				blocks.push(createTtyBlock([{ text: this.describeFiles(packed.files), style: 'notice' }], { indent: 2 }));
			}

			if (packed.renoteId != null) {
				blocks.push(...this.createTargetBlocks('引用元', packed.renote, this.getTargetView(context.targets.get(packed.renoteId), packed.renote)));
			}
		}

		blocks.push(createTtyBlock([{ text: this.getNoteUrl(packed), style: 'link' }], { indent: 2 }));
		return blocks;
	}

	/** 全文を解釈してから切る */
	private createBodyBlock(text: string, context: BuildContext): TtyBlock {
		let spans: TtySpan[];
		if (text.length > MAX_NOTE_TEXT_LENGTH || context.parseTime > PARSE_BUDGET) {
			spans = [{ text: '長いため省略しました。ブラウザで見られます', style: 'notice' }];
		} else {
			const startedAt = performance.now();
			spans = mfmToTtySpans(text);
			context.parseTime += performance.now() - startedAt;
		}
		return createTtyBlock(spans, { indent: 2, maxChars: TTY_BODY_MAX_CHARS, maxLines: TTY_BODY_MAX_LINES });
	}

	/** 返信先・引用元・リノート元は、名前とアドレスだけを出す */
	private createTargetBlocks(label: string, packed: Packed<'Note'> | null | undefined, view: TargetView): TtyBlock[] {
		if (packed == null || view === 'none') {
			return [createTtyBlock([{ text: `${label}: 表示できないノート`, style: 'dim' }], { indent: 2 })];
		}
		return [
			createTtyBlock([{ text: `${label}: ${this.getUserName(packed.user)} ${this.getAcct(packed.user)}`, style: 'dim' }], { indent: 2 }),
			createTtyBlock([{ text: this.getNoteUrl(packed), style: 'link' }], { indent: 4 }),
		];
	}

	private describeFiles(files: Packed<'DriveFile'>[]): string {
		const kinds = [
			['画像', (type: string) => type.startsWith('image/')],
			['動画', (type: string) => type.startsWith('video/')],
			['音声', (type: string) => type.startsWith('audio/')],
		] as const;
		const counts = new Map<string, number>();
		for (const file of files) {
			const kind = kinds.find(([, test]) => test(file.type))?.[0] ?? 'ファイル';
			counts.set(kind, (counts.get(kind) ?? 0) + 1);
		}
		const text = [...counts].map(([kind, count]) => `${kind} ${count}`).join('、');
		return `［添付: ${text}${files.some(file => file.isSensitive) ? '、センシティブ' : ''}］`;
	}

	private getUserName(user: Packed<'UserLite'>): string {
		return toTtyLine(user.name ?? user.username, NAME_MAX);
	}

	private getAcct(user: Packed<'UserLite'>): string {
		return toTtyLine(user.host == null ? `@${user.username}` : `@${user.username}@${user.host}`, ACCT_MAX);
	}

	private getNoteUrl(packed: Packed<'Note'>): string {
		return `${this.config.url}/notes/${packed.id}`;
	}

	//#endregion
}
