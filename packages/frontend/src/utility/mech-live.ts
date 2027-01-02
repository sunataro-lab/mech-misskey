/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 実況モード（Mech-Misskey で追加）。タグの付いたノートを、字幕のように右から左へ流す。
// 流してよいノートの判定、字幕の文の作り方、レーンの割り当てと溜め方をここに置く。画面は pages/mech-live.vue

import * as mfm from 'mfm-js';
import * as Misskey from 'misskey-js';

type Note = Misskey.entities.Note;

/** 同時に流す（一覧では並べる）件数 */
export const MAX_FLYING = 30;
/** レーンが空くのを待つ件数。超えたら、古いものから「ほか N 件」に回す */
export const MAX_PENDING = 20;
/** 「ほか N 件」に溜める件数。超えたら、古いものから捨てる */
export const MAX_OVERFLOW = 200;
/** 二重に出さないように覚えておく件数 */
export const MAX_SEEN = 1000;
/** 初めと、画面に戻ったときに読む件数 */
export const LOAD_LIMIT = 20;
/** 字幕の本文の長さ。絵文字は 1 つを 1 字と数える */
export const MAX_TEXT = 80;
/** tick を呼ぶ間隔 */
export const TICK = 200;
/** 字幕を 1 つ出してから、次を出すまでの最短の時間 */
export const LAUNCH_GAP = 400;
/** 動かさない一覧に、新しいノートを足す間隔 */
export const LIST_GAP = 2000;

const MIN_LANES = 4;
const MAX_LANES = 10;
const LANE_HEIGHT = 56;
/** サーバーが受け付けるタグの長さ */
const MAX_TAG = 128;
/** 結合文字を重ねた 1 字が、長くなりすぎないようにする（UTF-16 の数） */
const MAX_GRAPHEME = 32;

//#region タグ

/** 入力やアドレスから、タグの名前だけを取り出す。先頭の # と ＃ は除く。無ければ空文字 */
export function cleanTag(input: string | null | undefined): string {
	const tag = (input ?? '').split(/[\s#＃]+/u).find(x => x !== '') ?? '';
	return Array.from(tag).slice(0, MAX_TAG).join('');
}

//#endregion

//#region 流してよいノートか

/** 過去のノートを隠す設定の対象か。0 以下は投稿からの秒数、正の数はその時刻（秒）まで。サーバーの should-hide-note-by-time.ts と同じ決まり */
function isPast(before: number | null | undefined, createdAt: string, now: number): boolean {
	if (before == null) return false;
	const created = Date.parse(createdAt);
	return before <= 0 ? now - created >= -before * 1000 : created <= before * 1000;
}

/**
 * 会場の画面に映しても困らないものだけを通す。サーバーからは、自分に見えるフォロワー限定や指名のノートも届くので、ここで除く。
 * 字幕にも一覧にも、これを通ったものしか出さない。
 * ログインを必須にしている人のノートは、ログインしていない人も見る画面に映るかもしれないので、自分がログインしていても除く。
 * 過去のノートを隠す設定はサーバーも見るが、自分のノートはそのまま届き、開いている間に期限が来ることもあるので、ここでも見る
 */
export function isFlowable(note: Note, isMuted: (note: Note) => boolean, now = Date.now()): boolean {
	return (note.visibility === 'public' || note.visibility === 'home')
		&& !note.isHidden
		&& !note.user.requireSigninToViewContents
		&& !isPast(note.user.makeNotesHiddenBefore, note.createdAt, now)
		&& !isPast(note.user.makeNotesFollowersOnlyBefore, note.createdAt, now)
		&& note.cw == null
		&& !(note.files ?? []).some(f => f.isSensitive)
		&& !note.channel?.isSensitive
		&& !Misskey.note.isPureRenote(note)
		&& !isMuted(note);
}

//#endregion

//#region 字幕の文

/** ぼかし（$[blur …]）の代わりに出す字 */
const HIDDEN = '…';

function text(value: string): mfm.MfmText {
	return { type: 'text', props: { text: value } };
}

/** 飾りを外して、文字と絵文字だけにする */
function flatten(nodes: mfm.MfmNode[], out: mfm.MfmNode[]): void {
	for (const node of nodes) {
		switch (node.type) {
			case 'text': out.push(node); break;
			case 'emojiCode': out.push(node); break;
			case 'unicodeEmoji': out.push(node); break;
			case 'mention': out.push(text(node.props.acct)); break;
			case 'hashtag': out.push(text(`#${node.props.hashtag}`)); break;
			case 'url': out.push(text(node.props.url)); break;
			case 'inlineCode': out.push(text(node.props.code)); break;
			case 'mathInline': out.push(text(node.props.formula)); break;
			case 'blockCode': out.push(text(` ${node.props.code} `)); break;
			case 'mathBlock': out.push(text(` ${node.props.formula} `)); break;
			case 'search': out.push(text(` ${node.props.query} `)); break;
			case 'quote':
			case 'center':
				out.push(text(' '));
				flatten(node.children, out);
				out.push(text(' '));
				break;
			case 'fn':
				// 隠してある所は、字幕でも読めないままにする
				if (node.props.name === 'blur') out.push(text(HIDDEN));
				else flatten(node.children, out);
				break;
			default: flatten(node.children, out); break;
		}
	}
}

let segmenter: Intl.Segmenter | null = null;

function* graphemes(value: string): Generator<string> {
	if (typeof Intl.Segmenter === 'undefined') {
		yield* value;
		return;
	}
	segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
	for (const { segment } of segmenter.segment(value)) yield segment;
}

/**
 * 字幕の本文。<Mfm :parsedNodes> にそのまま渡せる形で、text・emojiCode・unicodeEmoji しか入らない。
 * 改行と続く空白は 1 つの空白にし、max 字で切る。文字や絵文字の途中では切らない
 */
export function captionNodes(source: string | null | undefined, max = MAX_TEXT): mfm.MfmNode[] {
	if (source == null || source === '') return [];
	const flat: mfm.MfmNode[] = [];
	flatten(mfm.parse(source), flat);

	const out: mfm.MfmNode[] = [];
	let buffer = '';
	let count = 0;
	// 先頭の空白を出さないように、空白の続きから始める
	let space = true;
	let over = false;

	const flush = () => {
		if (buffer !== '') out.push(text(buffer));
		buffer = '';
	};

	outer: for (const node of flat) {
		if (node.type !== 'text') {
			if (count >= max) {
				over = true;
				break;
			}
			flush();
			out.push(node);
			count++;
			space = false;
			continue;
		}
		for (const g of graphemes(node.props.text)) {
			const blank = /^\s+$/u.test(g);
			if (blank && space) continue;
			if (count >= max) {
				// 残りが空白だけなら、省いたことにしない
				if (blank) continue;
				over = true;
				break outer;
			}
			buffer += blank ? ' ' : g.length > MAX_GRAPHEME ? Array.from(g).slice(0, MAX_GRAPHEME / 2).join('') : g;
			count++;
			space = blank;
		}
	}
	if (over) buffer = `${buffer.trimEnd()}…`;
	else buffer = buffer.trimEnd();
	flush();
	return out;
}

/** 字幕の幅の目安（em）。置いたあとに測った幅で直すので、だいたいでよい */
export function estimateEm(nodes: mfm.MfmNode[]): number {
	let em = 0;
	for (const node of nodes) {
		if (node.type !== 'text') {
			em += 1.25;
			continue;
		}
		for (const c of node.props.text) em += c.charCodeAt(0) < 0x0250 ? 0.6 : 1;
	}
	return em;
}

//#endregion

//#region レーンの割り当てと溜め方

export type LiveLayout = { width: number; height: number; lanes: number; laneHeight: number; fontSize: number };

/** 画面の大きさから、レーンの数（4〜10）と字の大きさを決める */
export function layoutOf(width: number, height: number): LiveLayout {
	const lanes = Math.min(MAX_LANES, Math.max(MIN_LANES, Math.floor(height / LANE_HEIGHT)));
	const laneHeight = height / lanes;
	return { width, height, lanes, laneHeight, fontSize: Math.round(Math.min(64, Math.max(14, Math.min(laneHeight * 0.55, width / 15)))) };
}

/** 字幕の速さ（px/ミリ秒）。1 秒に 6 字ほど進む速さにし、画面を抜けるまでを 6〜20 秒に収める */
export function speedOf(width: number, layout: LiveLayout): number {
	const distance = layout.width + width;
	const seconds = Math.min(20, Math.max(6, distance / (layout.fontSize * 6)));
	return distance / (seconds * 1000);
}

export type Caption = {
	note: Note;
	nodes: mfm.MfmNode[];
	lane: number;
	/** 右の端を出た時刻（止まっている間は進まない時計で） */
	start: number;
	width: number;
	speed: number;
	/** 右の端から左の端を抜けるまでの時間（ミリ秒） */
	duration: number;
};

/** レーンの前の字幕 prev のあとに、速さ speed の字幕を出してよくなる時刻 */
export function laneFreeAt(prev: Pick<Caption, 'start' | 'width' | 'speed'> | undefined, speed: number, layout: LiveLayout): number {
	if (prev == null) return -Infinity;
	const gap = layout.fontSize * 2;
	// 前の字幕の終わりが、画面に入りきって間が空くまで
	const entered = prev.start + (prev.width + gap) / prev.speed;
	// 前の字幕が左の端を抜けるときに、追いついていないこと
	const gone = prev.start + (layout.width + prev.width) / prev.speed;
	return Math.max(entered, gone - (layout.width - gap) / speed);
}

/** レーンが空くのを待っているもの。nodes は、初めて出そうとしたときに作って持っておく */
type Waiting = { note: Note; nodes: mfm.MfmNode[] | null };

/** 合うものだけを残す。減らなければ元の配列を返すので、変わったかどうかが分かる */
function keepOnly<T>(items: T[], ok: (item: T) => boolean): T[] {
	const rest = items.filter(ok);
	return rest.length === items.length ? items : rest;
}

/**
 * 流すものと溜めるものを持つ。時刻は呼ぶ側が渡す（ミリ秒。戻らない時計）。
 * flying と listed は、変わったときだけ新しい配列になる
 */
export class LiveFlow {
	/** false なら流さずに、新しい順の一覧にする */
	public moving: boolean;
	public flying: Caption[] = [];
	/** 動かさない一覧。新しい順 */
	public listed: Note[] = [];
	/** 「ほか N 件」。古い順 */
	public overflow: Note[] = [];
	/** 「ほか N 件」から、古いものを捨てたか */
	public dropped = false;
	public layout: LiveLayout | null = null;

	private pending: Waiting[] = [];
	private seen = new Set<string>();
	private lanes: (Caption | undefined)[] = [];
	private clock = 0;
	private last: number | null = null;
	private paused = false;
	private frozen = false;
	private launchedAt = -Infinity;
	private listedAt = -Infinity;

	constructor(moving: boolean) {
		this.moving = moving;
	}

	public get pendingCount(): number {
		return this.pending.length;
	}

	/** 流してよいノートを受け取る。前に受け取ったものなら何もしない */
	public push(note: Note): void {
		if (this.seen.has(note.id)) return;
		this.seen.add(note.id);
		if (this.seen.size > MAX_SEEN) this.seen.delete(this.seen.values().next().value!);
		if (this.paused) {
			this.keep(note);
			return;
		}
		this.pending.push({ note, nodes: null });
		this.trimPending();
	}

	/** 時計を進め、抜けた字幕を消し、出せるものを出す。変わったら true */
	public tick(now: number): boolean {
		this.advance(now);
		if (this.paused || this.frozen) return false;
		return this.moving ? this.tickFlow() : this.tickList();
	}

	/** 一時停止。止めている間に来たものは「ほか N 件」に溜める */
	public setPaused(paused: boolean, now: number): void {
		this.advance(now);
		this.paused = paused;
	}

	/** 画面を見ていない間の停止。時計だけを止める */
	public setFrozen(frozen: boolean, now: number): void {
		this.advance(now);
		this.frozen = frozen;
	}

	/** 画面の大きさが変わったとき。流れているものは、初めから流し直す */
	public setLayout(layout: LiveLayout | null): void {
		this.recall();
		this.layout = layout;
	}

	/** 置いたあとに測った幅。速さは変えずに、抜けるまでの時間を直す */
	public settle(id: string, width: number): void {
		const caption = this.flying.find(c => c.note.id === id);
		if (caption == null || this.layout == null || width <= 0) return;
		caption.width = width;
		caption.duration = (this.layout.width + width) / caption.speed;
		this.flying = [...this.flying];
	}

	/** あとから画像が出て幅が広がったとき。同じレーンの次の字幕を待たせる */
	public grow(id: string, width: number): void {
		const caption = this.flying.find(c => c.note.id === id);
		if (caption != null && width > caption.width) caption.width = width;
	}

	/** 左の端を抜けた */
	public finish(id: string): void {
		this.flying = keepOnly(this.flying, c => c.note.id !== id);
	}

	/** 消されたノートを、どこからも除く */
	public remove(id: string): void {
		this.retain(n => n.id !== id);
	}

	/** 合わないノートを、どこからも除く */
	public retain(ok: (note: Note) => boolean): void {
		this.flying = keepOnly(this.flying, c => ok(c.note));
		this.pending = keepOnly(this.pending, w => ok(w.note));
		this.listed = keepOnly(this.listed, ok);
		this.overflow = keepOnly(this.overflow, ok);
		if (this.overflow.length < MAX_OVERFLOW) this.dropped = false;
	}

	/** 流れている途中のものを、待っている列の先頭に戻す */
	public recall(): void {
		this.pending.unshift(...this.flying.map(({ note, nodes }) => ({ note, nodes })));
		this.flying = [];
		this.lanes = [];
		this.launchedAt = -Infinity;
		this.trimPending();
	}

	/** 「ほか N 件」を新しい順に取り出して、空にする */
	public takeOverflow(): Note[] {
		const notes = this.overflow.reverse();
		this.overflow = [];
		this.dropped = false;
		return notes;
	}

	/** 別のタグにしたとき */
	public reset(): void {
		this.flying = [];
		this.listed = [];
		this.overflow = [];
		this.pending = [];
		this.lanes = [];
		this.seen.clear();
		this.dropped = false;
		this.launchedAt = -Infinity;
		this.listedAt = -Infinity;
	}

	private advance(now: number): void {
		if (this.last != null && !this.paused && !this.frozen) this.clock += Math.max(0, now - this.last);
		this.last = now;
	}

	private keep(note: Note): void {
		let i = this.overflow.length;
		while (i > 0 && this.overflow[i - 1].createdAt > note.createdAt) i--;
		this.overflow.splice(i, 0, note);
		if (this.overflow.length > MAX_OVERFLOW) {
			this.overflow.shift();
			this.dropped = true;
		}
	}

	private trimPending(): void {
		while (this.pending.length > MAX_PENDING) this.keep(this.pending.shift()!.note);
	}

	private tickFlow(): boolean {
		// ふだんは animationend で消える。届かなかったときのために、少し待ってここでも消す
		const before = this.flying;
		this.flying = keepOnly(this.flying, c => this.clock < c.start + c.duration + 1000);
		const expired = this.flying !== before;
		return this.launch() || expired;
	}

	private launch(): boolean {
		const layout = this.layout;
		if (layout == null || this.pending.length === 0 || this.flying.length >= MAX_FLYING || this.clock - this.launchedAt < LAUNCH_GAP) return false;

		const next = this.pending[0];
		const { note } = next;
		const nodes = next.nodes ??= captionNodes(note.text);
		// 名前と余白の分を足しておく
		const width = (estimateEm(nodes) + 8) * layout.fontSize;
		const speed = speedOf(width, layout);

		// いちばん早くから空いているレーン。同じなら上から
		let lane = -1;
		let best = Infinity;
		for (let i = 0; i < layout.lanes; i++) {
			const freeAt = laneFreeAt(this.lanes[i], speed, layout);
			if (freeAt <= this.clock && freeAt < best) {
				lane = i;
				best = freeAt;
			}
		}
		if (lane === -1) return false;

		this.pending.shift();
		const caption: Caption = { note, nodes, lane, start: this.clock, width, speed, duration: (layout.width + width) / speed };
		this.lanes[lane] = caption;
		this.flying = [...this.flying, caption];
		this.launchedAt = this.clock;
		return true;
	}

	private tickList(): boolean {
		if (this.pending.length === 0 || this.clock - this.listedAt < LIST_GAP) return false;
		const all = [...this.pending.reverse().map(w => w.note), ...this.listed].sort((a, b) => a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0);
		this.pending = [];
		this.listed = all.slice(0, MAX_FLYING);
		for (const note of all.slice(MAX_FLYING)) this.keep(note);
		this.listedAt = this.clock;
		return true;
	}
}

//#endregion
