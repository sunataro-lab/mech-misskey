/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 画面に出ている要素を、そのまま canvas に描き写す（Mech-Misskey で追加。mech.16）。
// SVG の foreignObject に HTML を入れて画像にする方法は、WebKit で canvas から書き出せなくなり、アイコンのフォントも載らないので使わない。
// 代わりに、できあがった DOM をなぞる: 文字は実際の折り返しの位置に fillText、SVG は計算済みの見た目を書き込んだ複製を画像にして、
// canvas はそのまま写す。独自の MFM の図とノートブックの結果で使われているものだけに対応する
// （背景の単色・枠線・角の丸み・切り取り・不透明度・字の飾り・::before と ::after の文字）。
// 影・背景の画像・HTML 要素の transform・右から左の文字は写さない

export type RenderElementOptions = {
	/** 1 CSS px を何画素にするか */
	scale: number;
	/** 地の色。透けた色はこの上に重なる */
	background?: string;
	/** 要素の外側に足す余白 [CSS px] */
	padding?: number;
	signal?: AbortSignal;
};

type Decoration = { line: string; color: string };

type Env = {
	ctx: CanvasRenderingContext2D;
	scale: number;
	/** canvas の左上にあたる、画面の座標 */
	ox: number;
	oy: number;
	signal: AbortSignal | undefined;
};

/** 計算済みの色を、古めのブラウザの canvas と SVG でも読める形にそろえる（color-mix や相対色は color(srgb …) で返ってくる） */
export function normalizeColor(color: string): string {
	const m = /^color\(srgb\s+([-\d.e]+)\s+([-\d.e]+)\s+([-\d.e]+)(?:\s*\/\s*([-\d.e]+))?\)$/i.exec(color.trim());
	if (m == null) return color;
	const byte = (v: string) => Math.round(Math.min(1, Math.max(0, Number(v))) * 255);
	return `rgba(${byte(m[1])}, ${byte(m[2])}, ${byte(m[3])}, ${m.at(4) == null ? 1 : Number(m[4])})`;
}

function isInvisible(color: string): boolean {
	return color === 'transparent' || /^rgba\(.*,\s*0\)$/.test(color) || /\/\s*0\)$/.test(color);
}

function px(value: string): number {
	const n = Number.parseFloat(value);
	return Number.isFinite(n) ? n : 0;
}

//#region 文字

export type TextRun = { text: string; left: number; right: number; top: number; bottom: number; chars: { char: string; left: number; right: number }[] };

let segmenter: Intl.Segmenter | null = null;

function graphemes(text: string): string[] {
	if (typeof Intl.Segmenter === 'undefined') return Array.from(text);
	segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
	return Array.from(segmenter.segment(text), s => s.segment);
}

/** 文字の並びを、実際に折り返された行ごとにまとめる。詰められた空白や改行は、場所が無いので落ちる */
function textRuns(node: Text): TextRun[] {
	const range = window.document.createRange();
	const runs: TextRun[] = [];
	let offset = 0;
	for (const char of graphemes(node.data)) {
		range.setStart(node, offset);
		offset += char.length;
		range.setEnd(node, offset);
		// 折り返しの直後の字は、前の行の終わりの幅 0 の場所も返すことがある
		const rect = [...range.getClientRects()].find(r => r.width > 0);
		if (rect == null) continue;
		const run = runs.at(-1);
		if (run != null && Math.abs(run.top - rect.top) < 1 && Math.abs(run.right - rect.left) < 1) {
			run.text += char;
			run.right = rect.right;
			run.chars.push({ char, left: rect.left, right: rect.right });
		} else {
			runs.push({ text: char, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, chars: [{ char, left: rect.left, right: rect.right }] });
		}
	}
	return runs;
}

function fontOf(cs: CSSStyleDeclaration): string {
	return `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
}

/** 字の入る箱の上の端から、ベースラインまで。箱の高さは、ふつうフォントの上と下の合計になる */
function baselineIn(m: TextMetrics, top: number, height: number): number {
	const ascent = m.fontBoundingBoxAscent;
	const descent = m.fontBoundingBoxDescent;
	return top + (height - (ascent + descent)) / 2 + ascent;
}

function transformText(text: string, cs: CSSStyleDeclaration): string {
	switch (cs.textTransform) {
		case 'uppercase': return text.toUpperCase();
		case 'lowercase': return text.toLowerCase();
		default: return text;
	}
}

/** 幅を詰められた全角の始め括弧。字は枠の右半分にある */
const OPENING = /^[（「『【〔［｛〈《]$/;

function drawText(env: Env, node: Text, parent: Element, cs: CSSStyleDeclaration, decorations: readonly Decoration[]): void {
	if (node.data.trim() === '' && decorations.length === 0) return;
	if (cs.visibility !== 'visible' || px(cs.fontSize) === 0) return;
	const { ctx, scale } = env;
	const color = normalizeColor(cs.color);
	if (isInvisible(color)) return;
	ctx.font = fontOf(cs);
	ctx.fillStyle = color;
	ctx.textBaseline = 'alphabetic';
	ctx.textAlign = 'left';
	const tabular = cs.fontVariantNumeric.includes('tabular-nums');
	for (const run of textRuns(node)) {
		const text = transformText(run.text, cs);
		const metrics = ctx.measureText(text);
		const x = run.left - env.ox;
		// 縦は画素に合わせる（ブラウザと同じく、横の線がにじまない）
		const y = Math.round(baselineIn(metrics, run.top - env.oy, run.bottom - run.top) * scale) / scale;
		const width = run.right - run.left;
		if (Math.abs(metrics.width - width) <= Math.max(0.5, width * 0.005)) {
			ctx.fillText(text, x, y);
		} else {
			// 字間・等幅の数字・約物の詰めなど、canvas には無い組み方は、1 字ずつ実際の場所に置く
			for (const c of run.chars) {
				const char = transformText(c.char, cs);
				const over = ctx.measureText(char).width - (c.right - c.left);
				// 等幅の数字の「1」などは、桁の真ん中に置く
				const shift = over > 1 && OPENING.test(char) ? over : tabular && /^\d$/.test(char) ? over / 2 : 0;
				ctx.fillText(char, c.left - shift - env.ox, y);
			}
		}
		const size = px(cs.fontSize);
		for (const d of decorations) {
			ctx.fillStyle = d.color;
			const thick = Math.max(1 / scale, size / 14);
			if (d.line.includes('underline')) ctx.fillRect(x, y + size * 0.12, width, thick);
			if (d.line.includes('line-through')) ctx.fillRect(x, y - size * 0.32, width, thick);
			ctx.fillStyle = color;
		}
	}
}

/** ::before / ::after の content が文字 1 つなら取り出す */
export function pseudoText(content: string): string | null {
	const m = /^"((?:[^"\\]|\\.)*)"$/.exec(content);
	if (m == null || m[1] === '') return null;
	return m[1].replace(/\\([0-9a-f]{1,6})\s?|\\(.)/gi, (_, hex: string | undefined, ch: string | undefined) => hex != null ? String.fromCodePoint(Number.parseInt(hex, 16)) : ch ?? '');
}

/**
 * アイコンのフォントなど、擬似要素の文字を描く。擬似要素の場所は測れないので、要素の内側の左右の端に置く
 * （アイコンの <i> のように、中身が擬似要素だけのもののため）
 */
function drawPseudo(env: Env, el: Element, cs: CSSStyleDeclaration, which: '::before' | '::after'): void {
	const ps = window.getComputedStyle(el, which);
	const text = pseudoText(ps.content);
	if (text == null || ps.display === 'none' || ps.visibility !== 'visible') return;
	const rect = [...el.getClientRects()].at(which === '::before' ? 0 : -1);
	if (rect == null) return;
	const { ctx } = env;
	ctx.textBaseline = 'alphabetic';
	ctx.textAlign = 'left';
	const top = rect.top + px(cs.borderTopWidth) + px(cs.paddingTop) - env.oy;
	const height = rect.height - px(cs.borderTopWidth) - px(cs.paddingTop) - px(cs.borderBottomWidth) - px(cs.paddingBottom);
	// 文中の要素なら、字は要素のフォントのベースラインに乗る。箱になる要素では、擬似要素の字が行の真ん中に来る
	const inline = cs.display === 'inline';
	ctx.font = inline ? fontOf(cs) : fontOf(ps);
	const y = Math.round(baselineIn(ctx.measureText(text), top, height) * env.scale) / env.scale;
	ctx.font = fontOf(ps);
	const width = ctx.measureText(text).width;
	const left = rect.left + px(cs.borderLeftWidth) + px(cs.paddingLeft);
	const right = rect.right - px(cs.borderRightWidth) - px(cs.paddingRight);
	let x = which === '::before' ? left : right - width;
	if (cs.textAlign === 'center' && el.childNodes.length === 0) x = (left + right - width) / 2;
	ctx.fillStyle = normalizeColor(ps.color);
	ctx.fillText(text, x - env.ox, y);
}

//#endregion

//#region 箱

function snap(env: Env, v: number): number {
	return Math.round(v * env.scale) / env.scale;
}

type Rect = { x: number; y: number; w: number; h: number };

function localRect(env: Env, r: DOMRect): Rect {
	const x = snap(env, r.left - env.ox);
	const y = snap(env, r.top - env.oy);
	return { x, y, w: snap(env, r.right - env.ox) - x, h: snap(env, r.bottom - env.oy) - y };
}

function radii(cs: CSSStyleDeclaration, r: Rect): [number, number, number, number] {
	const one = (v: string) => {
		const n = v.includes('%') ? px(v) / 100 * Math.min(r.w, r.h) : px(v);
		return Math.max(0, Math.min(n, r.w / 2, r.h / 2));
	};
	return [one(cs.borderTopLeftRadius), one(cs.borderTopRightRadius), one(cs.borderBottomRightRadius), one(cs.borderBottomLeftRadius)];
}

/** 角の丸い四角の道を足す（ctx.roundRect は Safari 16 より前に無い） */
function pathRect(ctx: CanvasRenderingContext2D, r: Rect, [tl, tr, br, bl]: [number, number, number, number]): void {
	ctx.beginPath();
	ctx.moveTo(r.x + tl, r.y);
	ctx.arcTo(r.x + r.w, r.y, r.x + r.w, r.y + r.h, tr);
	ctx.arcTo(r.x + r.w, r.y + r.h, r.x, r.y + r.h, br);
	ctx.arcTo(r.x, r.y + r.h, r.x, r.y, bl);
	ctx.arcTo(r.x, r.y, r.x + r.w, r.y, tl);
	ctx.closePath();
}

function strokeSide(ctx: CanvasRenderingContext2D, style: string, width: number): void {
	ctx.lineWidth = width;
	ctx.setLineDash(style === 'dashed' ? [width * 3, width * 3] : style === 'dotted' ? [width, width] : []);
}

function drawBox(env: Env, cs: CSSStyleDeclaration, r: Rect): void {
	if (r.w <= 0 || r.h <= 0 || cs.visibility !== 'visible') return;
	const { ctx } = env;
	const bg = normalizeColor(cs.backgroundColor);
	const corner = radii(cs, r);
	if (!isInvisible(bg)) {
		ctx.fillStyle = bg;
		pathRect(ctx, r, corner);
		ctx.fill();
	}
	const sides = (['Top', 'Right', 'Bottom', 'Left'] as const).map((s) => {
		const style = cs[`border${s}Style`];
		const width = style === 'none' || style === 'hidden' ? 0 : px(cs[`border${s}Width`]);
		return { width: width > 0 ? Math.max(1 / env.scale, snap(env, width)) : 0, style, color: normalizeColor(cs[`border${s}Color`]) };
	});
	if (sides.every(s => s.width === 0)) return;
	const [top] = sides;
	if (sides.every(s => s.width === top.width && s.style === top.style && s.color === top.color)) {
		const h = top.width / 2;
		pathRect(ctx, { x: r.x + h, y: r.y + h, w: r.w - top.width, h: r.h - top.width }, corner.map(c => Math.max(0, c - h)) as typeof corner);
		ctx.strokeStyle = top.color;
		strokeSide(ctx, top.style, top.width);
		ctx.stroke();
	} else {
		sides.forEach((s, i) => {
			if (s.width === 0 || isInvisible(s.color)) return;
			const h = s.width / 2;
			ctx.beginPath();
			if (i === 0) { ctx.moveTo(r.x, r.y + h); ctx.lineTo(r.x + r.w, r.y + h); }
			if (i === 1) { ctx.moveTo(r.x + r.w - h, r.y); ctx.lineTo(r.x + r.w - h, r.y + r.h); }
			if (i === 2) { ctx.moveTo(r.x, r.y + r.h - h); ctx.lineTo(r.x + r.w, r.y + r.h - h); }
			if (i === 3) { ctx.moveTo(r.x + h, r.y); ctx.lineTo(r.x + h, r.y + r.h); }
			ctx.strokeStyle = s.color;
			strokeSide(ctx, s.style, s.width);
			ctx.stroke();
		});
	}
	ctx.setLineDash([]);
}

/** 枠と内側の余白を除いた、中身の場所 */
function contentRect(env: Env, el: Element, cs: CSSStyleDeclaration): Rect {
	const r = el.getBoundingClientRect();
	const x = r.left + px(cs.borderLeftWidth) + px(cs.paddingLeft) - env.ox;
	const y = r.top + px(cs.borderTopWidth) + px(cs.paddingTop) - env.oy;
	return {
		x: snap(env, x),
		y: snap(env, y),
		w: r.width - px(cs.borderLeftWidth) - px(cs.paddingLeft) - px(cs.borderRightWidth) - px(cs.paddingRight),
		h: r.height - px(cs.borderTopWidth) - px(cs.paddingTop) - px(cs.borderBottomWidth) - px(cs.paddingBottom),
	};
}

//#endregion

//#region SVG

const SVG_NS = 'http://www.w3.org/2000/svg';

/** 親から受け継ぐもの。親と違うときだけ書く */
const SVG_INHERITED = [
	'color', 'fill', 'fill-opacity', 'fill-rule', 'clip-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
	'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'visibility', 'paint-order', 'text-anchor', 'dominant-baseline',
	'font-family', 'font-size', 'font-style', 'font-weight', 'font-variant-numeric', 'letter-spacing',
] as const;

/** 受け継がないもの。初めの値と違うときだけ書く */
const SVG_OWN: Record<string, string> = {
	'opacity': '1',
	'display': 'inline',
	'vector-effect': 'none',
	'stop-color': 'rgb(0, 0, 0)',
	'stop-opacity': '1',
};

const SVG_COLORS: ReadonlySet<string> = new Set(['color', 'fill', 'stroke', 'stop-color']);

/** 「1px, 2px」のような長さの並びを k 倍する */
function scaleLengths(value: string, k: number): string {
	return value.replace(/-?[\d.]+(?:e[-+]?\d+)?/gi, n => String(Number(n) * k));
}

function bakeStyles(source: Element, clone: Element, scale: number, parent: CSSStyleDeclaration | null): void {
	const cs = window.getComputedStyle(source);
	const style: string[] = [];
	const nonScaling = cs.getPropertyValue('vector-effect') === 'non-scaling-stroke';
	const put = (name: string, value: string) => {
		let v = SVG_COLORS.has(name) ? normalizeColor(value) : value;
		// 画面の太さのまま描く線は、絵を大きくした分だけ自分で太らせる
		if (nonScaling && (name === 'stroke-width' || name === 'stroke-dasharray' || name === 'stroke-dashoffset')) v = scaleLengths(v, scale);
		style.push(`${name}:${v}`);
	};
	for (const name of SVG_INHERITED) {
		const value = cs.getPropertyValue(name);
		if (value === '') continue;
		if (parent == null || value !== parent.getPropertyValue(name) || source.hasAttribute(name) || (nonScaling && name.startsWith('stroke-'))) put(name, value);
	}
	for (const [name, initial] of Object.entries(SVG_OWN)) {
		// いちばん外の不透明度は、canvas に置くときに掛ける
		if (parent == null) break;
		const value = cs.getPropertyValue(name);
		if (value !== '' && value !== initial) put(name, value);
	}
	clone.removeAttribute('class');
	clone.setAttribute('style', style.join(';'));
	const children = source.children;
	const cloned = clone.children;
	for (let i = 0; i < children.length; i++) bakeStyles(children[i], cloned[i], scale, cs);
}

/**
 * 画面の SVG を、それだけで同じ見た目になる SVG の文にする。width と height は画素の大きさにする
 * （小さく描いてから引き伸ばすブラウザでも、線と字がぼけないように）
 */
export function standaloneSvg(svg: SVGSVGElement, w: number, h: number, scale: number): { markup: string; margin: number } {
	const cs = window.getComputedStyle(svg);
	const clone = svg.cloneNode(true) as SVGSVGElement;
	bakeStyles(svg, clone, scale, null);
	// 枠の外にはみ出して描く図（寸法の矢印など）は、まわりを広げて写す
	const margin = cs.overflow === 'visible' ? 32 : 0;
	const viewBox = svg.getAttribute('viewBox') ?? `0 0 ${w} ${h}`;
	clone.setAttribute('viewBox', viewBox);
	const outer = window.document.createElementNS(SVG_NS, 'svg');
	outer.setAttribute('width', String(Math.max(1, Math.round((w + 2 * margin) * scale))));
	outer.setAttribute('height', String(Math.max(1, Math.round((h + 2 * margin) * scale))));
	outer.setAttribute('viewBox', `${-margin} ${-margin} ${w + 2 * margin} ${h + 2 * margin}`);
	clone.setAttribute('x', '0');
	clone.setAttribute('y', '0');
	clone.setAttribute('width', String(w));
	clone.setAttribute('height', String(h));
	clone.setAttribute('style', `${clone.getAttribute('style') ?? ''};overflow:${margin > 0 ? 'visible' : 'hidden'};display:inline`);
	outer.append(clone);
	return { markup: new XMLSerializer().serializeToString(outer), margin };
}

/** SVG を画像として読む。decode() は SVG で失敗するブラウザがあるので、load を待つ */
function loadSvg(markup: string, signal: AbortSignal | undefined): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const image = new Image();
		const abort = () => {
			image.onload = image.onerror = null;
			image.src = '';
			reject(new DOMException('aborted', 'AbortError'));
		};
		const done = (settle: () => void) => {
			signal?.removeEventListener('abort', abort);
			settle();
		};
		image.onload = () => done(() => resolve(image));
		image.onerror = () => done(() => reject(new Error('svg image')));
		signal?.addEventListener('abort', abort, { once: true });
		// blob: の SVG は、描いた canvas を書き出せなくするブラウザがあった。data: で渡す
		image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
	});
}

async function drawSvg(env: Env, svg: SVGSVGElement, cs: CSSStyleDeclaration): Promise<void> {
	const r = contentRect(env, svg, cs);
	if (r.w <= 0 || r.h <= 0 || cs.visibility !== 'visible') return;
	const { markup, margin } = standaloneSvg(svg, r.w, r.h, env.scale);
	const image = await loadSvg(markup, env.signal);
	const w = Math.max(1, Math.round((r.w + 2 * margin) * env.scale)) / env.scale;
	const h = Math.max(1, Math.round((r.h + 2 * margin) * env.scale)) / env.scale;
	env.ctx.drawImage(image, r.x - margin, r.y - margin, w, h);
}

//#endregion

/** 描く順。位置を決めた要素（重ねた字など）は、そうでないものの上に来る */
function paintOrder(el: Element): Node[] {
	const flow: Node[] = [];
	const positioned: { node: Node; z: number }[] = [];
	for (const node of el.childNodes) {
		if (node instanceof Element) {
			const cs = window.getComputedStyle(node);
			if (cs.position !== 'static') {
				positioned.push({ node, z: Number(cs.zIndex) || 0 });
				continue;
			}
		}
		flow.push(node);
	}
	positioned.sort((a, b) => a.z - b.z);
	return [...positioned.filter(p => p.z < 0).map(p => p.node), ...flow, ...positioned.filter(p => p.z >= 0).map(p => p.node)];
}

async function drawElement(env: Env, el: Element, decorations: readonly Decoration[]): Promise<void> {
	env.signal?.throwIfAborted();
	const cs = window.getComputedStyle(el);
	const opacity = Number(cs.opacity);
	if (cs.display === 'none' || opacity === 0) return;
	const { ctx } = env;
	ctx.save();
	ctx.globalAlpha *= opacity;

	if (cs.display === 'inline') {
		// 折り返した文中の要素は、行ごとの箱に塗る
		for (const rect of el.getClientRects()) drawBox(env, cs, localRect(env, rect));
	} else if (cs.display !== 'contents') {
		drawBox(env, cs, localRect(env, el.getBoundingClientRect()));
	}

	if (el instanceof SVGSVGElement) {
		await drawSvg(env, el, cs);
	} else if (el instanceof HTMLCanvasElement) {
		const r = contentRect(env, el, cs);
		if (el.width > 0 && el.height > 0) ctx.drawImage(el, r.x, r.y, r.w, r.h);
	} else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
		drawFieldValue(env, el, cs);
	} else {
		if (cs.display !== 'inline' && cs.display !== 'contents' && (cs.overflowX !== 'visible' || cs.overflowY !== 'visible')) {
			const r = localRect(env, el.getBoundingClientRect());
			const [t, right, b, l] = [px(cs.borderTopWidth), px(cs.borderRightWidth), px(cs.borderBottomWidth), px(cs.borderLeftWidth)];
			const inner = { x: r.x + l, y: r.y + t, w: Math.max(0, r.w - l - right), h: Math.max(0, r.h - t - b) };
			pathRect(ctx, inner, radii(cs, r).map(c => Math.max(0, c - l)) as [number, number, number, number]);
			ctx.clip();
		}
		const own = cs.textDecorationLine !== 'none' && cs.textDecorationLine !== '' ? [...decorations, { line: cs.textDecorationLine, color: normalizeColor(cs.textDecorationColor) }] : decorations;
		drawPseudo(env, el, cs, '::before');
		for (const node of paintOrder(el)) {
			if (node instanceof Text) drawText(env, node, el, cs, own);
			else if (node instanceof Element) await drawElement(env, node, own);
		}
		drawPseudo(env, el, cs, '::after');
	}
	ctx.restore();
}

/** 入力欄は、入っている値を 1 行の字として描く。ブラウザが描く部品（スライダー・チェックなど）は写せない */
function drawFieldValue(env: Env, el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, cs: CSSStyleDeclaration): void {
	if (el instanceof HTMLInputElement && ['range', 'checkbox', 'radio', 'color', 'file', 'password', 'hidden'].includes(el.type)) return;
	const text = el instanceof HTMLSelectElement ? el.selectedOptions[0]?.textContent ?? '' : el.value;
	if (text === '') return;
	const { ctx } = env;
	const r = contentRect(env, el, cs);
	ctx.save();
	ctx.beginPath();
	ctx.rect(r.x, r.y, r.w, r.h);
	ctx.clip();
	ctx.font = fontOf(cs);
	ctx.fillStyle = normalizeColor(cs.color);
	ctx.textBaseline = 'alphabetic';
	const m = ctx.measureText(text);
	const x = cs.textAlign === 'right' || cs.textAlign === 'end' ? r.x + r.w - m.width : cs.textAlign === 'center' ? r.x + (r.w - m.width) / 2 : r.x;
	ctx.fillText(text, x, baselineIn(m, r.y, r.h));
	ctx.restore();
}

/** 使われるフォントを先に読んでおく（アイコンのフォントなど、初めて出る字は読み込みが遅れる） */
async function loadFonts(el: Element): Promise<void> {
	// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
	if (window.document.fonts == null) return;
	const wanted = new Map<string, string>();
	for (const e of [el, ...el.querySelectorAll('*')]) {
		if (e instanceof SVGElement) continue;
		for (const which of ['::before', '::after'] as const) {
			const ps = window.getComputedStyle(e, which);
			const text = pseudoText(ps.content);
			if (text != null) wanted.set(fontOf(ps), (wanted.get(fontOf(ps)) ?? '') + text);
		}
	}
	await Promise.all([...wanted].map(([font, text]) => window.document.fonts.load(font, text).catch(() => [])));
	await window.document.fonts.ready;
}

/**
 * 画面に出ている要素を、見えているとおりに新しい canvas に写す。要素は document の中にあり、場所と大きさが決まっていること。
 * 写す間は、要素の中身を変えないこと
 */
export async function renderElementToCanvas(el: Element, options: RenderElementOptions): Promise<HTMLCanvasElement> {
	const { scale, signal, padding = 0, background = '#ffffff' } = options;
	await loadFonts(el);
	signal?.throwIfAborted();
	const rect = el.getBoundingClientRect();
	const canvas = window.document.createElement('canvas');
	canvas.width = Math.max(1, Math.round((rect.width + padding * 2) * scale));
	canvas.height = Math.max(1, Math.round((rect.height + padding * 2) * scale));
	// あとで画素を読むだけなので、読み出しに向いた置き方を頼む
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	if (ctx == null) throw new Error('canvas context');
	ctx.fillStyle = background;
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.scale(scale, scale);
	await drawElement({ ctx, scale, ox: rect.left - padding, oy: rect.top - padding, signal }, el, []);
	return canvas;
}
