/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { h } from 'vue';
import * as mfm from 'mfm-js';
import * as Misskey from 'misskey-js';
import { host } from './config.js';
import { fnChildText, mechMfmAllowed, parseNacaCode, parseCountdownTime, parseLinkage, parseSandglassLength, parseWindtunnel, sandglassAnimated } from './mfm-extra.js';
import type { Component, VNode, SetupContext } from 'vue';

function safeParseFloat(str: unknown): number | null {
	if (typeof str !== 'string' || str === '') return null;
	const num = parseFloat(str);
	if (isNaN(num)) return null;
	return num;
}

const QUOTE_STYLE = `
display: block;
margin: 8px;
padding: 6px 0 6px 12px;
color: var(--MI_THEME-fg);
border-left: solid 3px var(--MI_THEME-fg);
opacity: 0.7;
`.split('\n').join(' ');

export type MfmBaseProps = {
	text: string;
	plain?: boolean;
	nowrap?: boolean;
	author?: Misskey.entities.UserLite;
	isNote?: boolean;
	emojiUrls?: Record<string, string>;
	rootScale?: number;
	nyaize?: boolean | 'respect';
	parsedNodes?: mfm.MfmNode[] | null;
};

/** `supports` で有効にした場合のみ参照される props */
type MfmOptionalProps = {
	enableEmojiMenu?: boolean;
	enableEmojiMenuReaction?: boolean;
	linkNavigationBehavior?: unknown;
};

export type MfmEvents = {
	clickEv(id: string): void;
};

export type MfmRendererConfig = {
	/**
	 * 描画時に呼ばれる
	 * 循環インポートを防ぐために、単純なkey-valueではなく関数を採用
	 */
	components: () => {
		Url: Component;
		Link: Component;
		Mention: Component;
		A: Component;
		Time: Component;
		Emoji: Component;
		CustomEmoji: Component;
		/** 省略時は `<code>` で描画する */
		Code?: Component;
		/** 省略時は `<code>` で描画する */
		CodeInline?: Component;
		/** 省略時は検索語をそのまま描画する */
		Search?: Component;
		/** 省略時は sparkle を無視して子要素のみ描画する */
		Sparkle?: Component;
		/** 数式（props: formula, display）。省略時は `<code>` で描画する（Mech-Misskey で追加） */
		Math?: Component;
		/** `$[naca 2412]` の翼型（props: code）。省略時は関数の原文のまま（Mech-Misskey で追加） */
		Naca?: Component;
		/** `$[countdown …]` のカウントダウン（props: time = ミリ秒）。省略時は関数の原文のまま（Mech-Misskey で追加） */
		Countdown?: Component;
		/** `$[sandglass 10m]` の砂時計（props: length = ミリ秒、posted = 投稿の時刻から数えるか、animate = 砂を動かしてよいか）。省略時は関数の原文のまま（Mech-Misskey で追加。mech.2） */
		Sandglass?: Component;
		/** `$[linkage …]` の 4 節リンク機構（props: params = LinkageParams か null、source = 原文）。省略時は関数の原文のまま（Mech-Misskey で追加） */
		Linkage?: Component;
		/** `$[bode …]` / `$[step …]` / `$[pid …]` の制御の図（props: source = 原文）。省略時は関数の原文のまま（Mech-Misskey で追加） */
		Bode?: Component;
		Step?: Component;
		Pid?: Component;
		/** `$[windtunnel 2412 aoa=4]` の風洞（props: code、aoa = 初めの迎角 [°]、source = 原文）。省略時は関数の原文のまま（Mech-Misskey で追加） */
		Windtunnel?: Component;
		/**
		 * mech.4 の MFM（props: source = 関数の中身の原文。読めないときは部品が原文とエラーを出す）。省略時は関数の原文のまま（Mech-Misskey で追加）
		 * `$[unit …]` 単位の換算、`$[gear …]` 歯車、`$[ra …]` 表面粗さの記号、`$[gdt …]` 幾何公差の枠、
		 * `$[nyquist …]` ナイキスト線図、`$[pzmap …]` 極・零点の配置、`$[pendulum …]` 倒立振子
		 */
		Unit?: Component;
		Gear?: Component;
		Ra?: Component;
		Gdt?: Component;
		Nyquist?: Component;
		Pzmap?: Component;
		Pendulum?: Component;
		/**
		 * mech.5 の MFM（props: source = 関数の中身の原文。mech.4 と同じ渡し方）（Mech-Misskey で追加）
		 * `$[beam …]` はり、`$[mohr …]` モールの応力円、`$[truss …]` 平面トラス、`$[buckling …]` 柱の座屈、
		 * `$[fft …]` フーリエ変換、`$[uncertainty …]` 不確かさの合成、`$[bridge …]` ひずみゲージのブリッジ、`$[cae …]` 2 次元の CAE
		 */
		Beam?: Component;
		Mohr?: Component;
		Truss?: Component;
		Buckling?: Component;
		Fft?: Component;
		Uncertainty?: Component;
		Bridge?: Component;
		Cae?: Component;
		/**
		 * mech.6 の MFM（props: source = 関数の中身の原文）（Mech-Misskey で追加）
		 * 熱力学・伝熱（cycle / heat / fin / hx）、流体（flow / pipe / pump）、振動（vib / vib2 / dpend / critspeed / balance）
		 */
		Cycle?: Component;
		Heat?: Component;
		Fin?: Component;
		Hx?: Component;
		Flow?: Component;
		Pipe?: Component;
		Pump?: Component;
		Vib?: Component;
		Vib2?: Component;
		Dpend?: Component;
		Critspeed?: Component;
		Balance?: Component;
		/**
		 * mech.7 の MFM（props: source = 関数の中身の原文）（Mech-Misskey で追加）
		 * 航空宇宙: atm（標準大気）・orbit（軌道）・rocket（ロケット方程式）・nozzle（ノズル）・aircraft（飛行機の性能）・wing（翼の平面形）
		 */
		Atm?: Component;
		Orbit?: Component;
		Rocket?: Component;
		Nozzle?: Component;
		Aircraft?: Component;
		Wing?: Component;
		/**
		 * mech.8 の MFM（props: source = 関数の中身の原文）（Mech-Misskey で追加）
		 * 複合材料: mixrule（複合則）・laminate（古典積層理論）・plyfail（最初の層の破壊）・epolar（向きごとの弾性率）・sandwich（サンドイッチパネル）
		 */
		Mixrule?: Component;
		Laminate?: Component;
		Plyfail?: Component;
		Epolar?: Component;
		Sandwich?: Component;
		/** mech.8 の破壊力学・疲労: sif（応力拡大係数）・crackgrowth（Paris 則）・goodman（修正グッドマン線図）・miner（マイナー則） */
		Sif?: Component;
		Crackgrowth?: Component;
		Goodman?: Component;
		Miner?: Component;
		/** mech.9 の粒子法（SPH）: orifice（小孔からの流出）・poiseuille（平行平板のあいだの流れ）・hele（粘性フィンガリング）。押してから計算する */
		Orifice?: Component;
		Poiseuille?: Component;
		Hele?: Component;
		/** mech.10 のトライボロジー: hertz（ヘルツの接触）・stribeck（ストライベック曲線）・jbearing（すべり軸受の短軸受の近似） */
		Hertz?: Component;
		Stribeck?: Component;
		Jbearing?: Component;
		/** mech.10 の音響・騒音: spl（dB の合成と距離の減衰）・tube（管の共鳴）・aweight（A 特性）・masslaw（遮音の質量則） */
		Spl?: Component;
		Tube?: Component;
		Aweight?: Component;
		Masslaw?: Component;
		/** mech.10 の信頼性工学: weibull（ワイブル分布）・rbd（系の信頼度のブロック図）・mtbf（MTBF と稼働率） */
		Weibull?: Component;
		Rbd?: Component;
		Mtbf?: Component;
		/** mech.11 の機構: cam（板カム）・arm2（2 リンクのアーム）・planet（遊星歯車） */
		Cam?: Component;
		Arm2?: Component;
		Planet?: Component;
		/** mech.11 の機械要素とグラフ: rbearing（転がり軸受の寿命）・spring（圧縮コイルばね）・shaft（軸の径）・plot（関数のグラフ）・csv（表のグラフ） */
		Rbearing?: Component;
		Spring?: Component;
		Shaft?: Component;
		Fnplot?: Component;
		Csv?: Component;
		/** mech.12 の計算: calc（単位つきの電卓）・matrix（小さい行列）・ode（常微分方程式） */
		Calc?: Component;
		Matrix?: Component;
		Ode?: Component;
		/** `$[frame3d …]` の立体の骨組み（props: source = 原文）。省略時は関数の原文のまま（Mech-Misskey で追加。mech.12） */
		Frame3d?: Component;
		/** `$[arm6 …]` の 6 軸アームと `$[chladni …]` のクラドニ図形（props: source = 原文）（Mech-Misskey で追加。mech.12） */
		Arm6?: Component;
		Chladni?: Component;
		/** `$[groundtrack …]` の地上軌跡と `$[reentry …]` の再突入（props: source = 原文）（Mech-Misskey で追加。2026.12.0-mech.6） */
		Groundtrack?: Component;
		Reentry?: Component;
		/** `$[attitude …]` の姿勢制御、`$[windtri …]` の風の三角形、`$[wbal …]` の重量と重心、`$[takeoff …]` の離着陸の距離（props: source = 原文）（Mech-Misskey で追加。2026.12.0-mech.6） */
		Attitude?: Component;
		Windtri?: Component;
		Wbal?: Component;
		Takeoff?: Component;
		/** `$[cfd …]` の 2 次元の格子法の CFD（props: source = 原文）（Mech-Misskey で追加。2026.12.0-mech.6） */
		Cfd?: Component;
		/** `$[place …]` の状態フィードバックの極配置（props: source = 原文）（Mech-Misskey で追加。2026.12.0-mech.7） */
		Place?: Component;
		/** `$[c2d …]` の伝達関数の離散化と z 平面（props: source = 原文）（Mech-Misskey で追加。2026.12.0-mech.7） */
		C2d?: Component;
		/** `$[dcmotor …]` `$[stepper …]` `$[inertia …]` のメカトロニクス（props: source = 原文）（Mech-Misskey で追加。2026.12.0-mech.7） */
		Dcmotor?: Component;
		Stepper?: Component;
		Inertia?: Component;
		/** `$[gcode …]` の G コードのプレビューと `$[cutting …]` の切削条件（props: source = 原文）（Mech-Misskey で追加。2026.12.0-mech.7） */
		Gcode?: Component;
		Cutting?: Component;
		/** `$[xbar …]`・`$[cpk …]`・`$[doe …]` の品質工学（props: source = 原文）（Mech-Misskey で追加。2026.12.0-mech.7） */
		Xbar?: Component;
		Cpk?: Component;
		Doe?: Component;
		/** `$[engine …]`・`$[vehicle …]`・`$[quartercar …]`・`$[tire …]` の自動車（props: source = 原文）（Mech-Misskey で追加。2026.12.0-mech.8） */
		Engine?: Component;
		Vehicle?: Component;
		Quartercar?: Component;
		Tire?: Component;
		/** `$[windturbine …]`・`$[prop …]`・`$[specspeed …]` の流体機械（props: source = 原文）（Mech-Misskey で追加。2026.12.0-mech.8） */
		Windturbine?: Component;
		Prop?: Component;
		Specspeed?: Component;
		/** `$[circuit …]` のフィルタとオペアンプの回路、`$[shortfiber …]` の不連続繊維の弾性率（props: source = 原文）（Mech-Misskey で追加） */
		Circuit?: Component;
		Shortfiber?: Component;
	};
	/** 描画のたびに呼ばれる (設定の変更をリアクティブに反映するため) 。省略時はすべて有効 */
	getOptions?: () => {
		advancedMfm: boolean;
		animatedMfm: boolean;
	};
	/** 子コンポーネントが対応している追加の props */
	supports?: {
		/** Url / Link / Mention の `navigationBehavior` 、A の `behavior` */
		navigationBehavior?: boolean;
		/** Emoji / CustomEmoji の `menu` / `menuReaction` */
		emojiMenu?: boolean;
	};
};

/** Mech-Misskey: ノート 1 つで KaTeX で描く数式の数の上限 */
export const MATH_PER_NOTE = 64;

export function createMfmRenderer<P extends MfmBaseProps = MfmBaseProps>(config: MfmRendererConfig) {
	const supportsNavigationBehavior = config.supports?.navigationBehavior ?? false;
	const supportsEmojiMenu = config.supports?.emojiMenu ?? false;

	return function (_props: P, { emit }: { emit: SetupContext<MfmEvents>['emit'] }) {
		// こうしたいところだけど functional component 内では provide は使えない
		//provide('linkNavigationBehavior', props.linkNavigationBehavior);

		const props = _props as P & MfmOptionalProps;
		const { Url, Link, Mention, A, Time, Emoji, CustomEmoji, Code, CodeInline, Search, Sparkle, Math: MathFormula, Naca, Countdown, Sandglass, Linkage, Bode, Step, Pid, Windtunnel, Unit, Gear, Ra, Gdt, Nyquist, Pzmap, Pendulum, Beam, Mohr, Truss, Buckling, Fft, Uncertainty, Bridge, Cae, Cycle, Heat, Fin, Hx, Flow, Pipe, Pump, Vib, Vib2, Dpend, Critspeed, Balance, Atm, Orbit, Rocket, Nozzle, Aircraft, Wing, Mixrule, Laminate, Plyfail, Epolar, Sandwich, Sif, Crackgrowth, Goodman, Miner, Orifice, Poiseuille, Hele, Hertz, Stribeck, Jbearing, Spl, Tube, Aweight, Masslaw, Weibull, Rbd, Mtbf, Cam, Arm2, Planet, Rbearing, Spring, Shaft, Fnplot, Csv, Calc, Matrix, Ode, Frame3d, Arm6, Chladni, Groundtrack, Reentry, Attitude, Windtri, Wbal, Takeoff, Cfd, Place, C2d, Dcmotor, Stepper, Inertia, Gcode, Cutting, Xbar, Cpk, Doe, Engine, Vehicle, Quartercar, Tire, Windturbine, Prop, Specspeed, Circuit, Shortfiber } = config.components();

		const isNote = props.isNote ?? true;
		const shouldNyaize = props.nyaize ? props.nyaize === 'respect' ? props.author?.isCat : false : false;

		// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
		if (props.text == null || props.text === '') return;

		const rootAst = props.parsedNodes ?? (props.plain ? mfm.parseSimple : mfm.parse)(props.text);

		const validTime = (t: string | boolean | null | undefined) => {
			if (t == null) return null;
			if (typeof t === 'boolean') return null;
			return t.match(/^\-?[0-9.]+s$/) ? t : null;
		};

		const validColor = (c: unknown): string | null => {
			if (typeof c !== 'string') return null;
			return c.match(/^[0-9a-f]{3,6}$/i) ? c : null;
		};

		const { advancedMfm, animatedMfm } = config.getOptions?.() ?? { advancedMfm: true, animatedMfm: true };
		const useAnim = advancedMfm && animatedMfm;

		// Mech-Misskey: 独自の MFM を、このノートにいくつ置いたか（上限を超えたものは関数の原文のまま）
		const mechCounts = new Map<string, number>();
		// Mech-Misskey: 数式（KaTeX）もノート 1 つあたり MATH_PER_NOTE 個まで。超えた分は区切りごと原文をコードで出す
		let mathCount = 0;
		const overMathLimit = (): boolean => ++mathCount > MATH_PER_NOTE;
		// Mech-Misskey: 原文を setup で読む部品が多いので、原文が変わったら（投稿フォームのプレビューなど）部品を作り直す。
		// 何番目かも鍵に入れ、同じ原文が並んでも鍵が重ならないようにする
		const mechSource = (token: mfm.MfmFn): { key: string; source: string } => {
			const source = fnChildText(token);
			return { key: `${token.props.name}:${mechCounts.get(token.props.name) ?? 0}:${source}`, source };
		};

		const linkProps = supportsNavigationBehavior ? { navigationBehavior: props.linkNavigationBehavior } : {};
		const hashtagProps = supportsNavigationBehavior ? { behavior: props.linkNavigationBehavior } : {};
		const emojiMenuProps = supportsEmojiMenu ? { menu: props.enableEmojiMenu, menuReaction: props.enableEmojiMenuReaction } : {};

		/**
		 * Gen Vue Elements from MFM AST
		 * @param ast MFM AST
		 * @param scale How times large the text is
		 * @param disableNyaize Whether nyaize is disabled or not
		 */
		const genEl = (ast: mfm.MfmNode[], scale: number, disableNyaize = false) => ast.map((token): VNode | string | (VNode | string)[] => {
			switch (token.type) {
				case 'text': {
					let text = token.props.text.replace(/(\r\n|\n|\r)/g, '\n');
					if (!disableNyaize && shouldNyaize) {
						text = Misskey.nyaize(text);
					}

					if (!props.plain) {
						const res: (VNode | string)[] = [];
						for (const t of text.split('\n')) {
							res.push(h('br'));
							res.push(t);
						}
						res.shift();
						return res;
					} else {
						return [text.replace(/\n/g, ' ')];
					}
				}

				case 'bold': {
					return [h('b', genEl(token.children, scale))];
				}

				case 'strike': {
					return [h('del', genEl(token.children, scale))];
				}

				case 'italic': {
					return h('i', {
						style: 'font-style: oblique;',
					}, genEl(token.children, scale));
				}

				case 'fn': {
					// TODO: CSSを文字列で組み立てていくと token.props.args.~~~ 経由でCSSインジェクションできるのでよしなにやる
					let style: string | undefined;
					// Mech-Misskey: 独自の MFM は 1 つのノートに置ける数に上限がある。超えたものは style を付けずに原文のまま出す
					const mechOver = !mechMfmAllowed(mechCounts, token.props.name);
					switch (mechOver ? '' : token.props.name) {
						case 'tada': {
							const speed = validTime(token.props.args.speed) ?? '1s';
							const delay = validTime(token.props.args.delay) ?? '0s';
							style = 'font-size: 150%;' + (useAnim ? `animation: global-tada ${speed} linear infinite both; animation-delay: ${delay};` : '');
							break;
						}
						case 'jelly': {
							const speed = validTime(token.props.args.speed) ?? '1s';
							const delay = validTime(token.props.args.delay) ?? '0s';
							style = (useAnim ? `animation: mfm-rubberBand ${speed} linear infinite both; animation-delay: ${delay};` : '');
							break;
						}
						case 'twitch': {
							const speed = validTime(token.props.args.speed) ?? '0.5s';
							const delay = validTime(token.props.args.delay) ?? '0s';
							style = useAnim ? `animation: mfm-twitch ${speed} ease infinite; animation-delay: ${delay};` : '';
							break;
						}
						case 'shake': {
							const speed = validTime(token.props.args.speed) ?? '0.5s';
							const delay = validTime(token.props.args.delay) ?? '0s';
							style = useAnim ? `animation: mfm-shake ${speed} ease infinite; animation-delay: ${delay};` : '';
							break;
						}
						case 'spin': {
							const direction =
								token.props.args.left ? 'reverse' :
								token.props.args.alternate ? 'alternate' :
								'normal';
							const anime =
								token.props.args.x ? 'mfm-spinX' :
								token.props.args.y ? 'mfm-spinY' :
								'mfm-spin';
							const speed = validTime(token.props.args.speed) ?? '1.5s';
							const delay = validTime(token.props.args.delay) ?? '0s';
							style = useAnim ? `animation: ${anime} ${speed} linear infinite; animation-direction: ${direction}; animation-delay: ${delay};` : '';
							break;
						}
						case 'jump': {
							const speed = validTime(token.props.args.speed) ?? '0.75s';
							const delay = validTime(token.props.args.delay) ?? '0s';
							style = useAnim ? `animation: mfm-jump ${speed} linear infinite; animation-delay: ${delay};` : '';
							break;
						}
						case 'bounce': {
							const speed = validTime(token.props.args.speed) ?? '0.75s';
							const delay = validTime(token.props.args.delay) ?? '0s';
							style = useAnim ? `animation: mfm-bounce ${speed} linear infinite; transform-origin: center bottom; animation-delay: ${delay};` : '';
							break;
						}
						case 'flip': {
							const transform =
								(token.props.args.h && token.props.args.v) ? 'scale(-1, -1)' :
								token.props.args.v ? 'scaleY(-1)' :
								'scaleX(-1)';
							style = `transform: ${transform};`;
							break;
						}
						case 'x2': {
							return h('span', {
								class: advancedMfm ? 'mfm-x2' : '',
							}, genEl(token.children, scale * 2));
						}
						case 'x3': {
							return h('span', {
								class: advancedMfm ? 'mfm-x3' : '',
							}, genEl(token.children, scale * 3));
						}
						case 'x4': {
							return h('span', {
								class: advancedMfm ? 'mfm-x4' : '',
							}, genEl(token.children, scale * 4));
						}
						case 'font': {
							const family =
								token.props.args.serif ? 'serif' :
								token.props.args.monospace ? 'monospace' :
								token.props.args.cursive ? 'cursive' :
								token.props.args.fantasy ? 'fantasy' :
								token.props.args.emoji ? 'emoji' :
								token.props.args.math ? 'math' :
								null;
							if (family) style = `font-family: ${family};`;
							break;
						}
						case 'blur': {
							return h('span', {
								class: '_mfm_blur_',
							}, genEl(token.children, scale));
						}
						case 'rainbow': {
							if (!useAnim) {
								return h('span', {
									class: '_mfm_rainbow_fallback_',
								}, genEl(token.children, scale));
							}
							const speed = validTime(token.props.args.speed) ?? '1s';
							const delay = validTime(token.props.args.delay) ?? '0s';
							style = `animation: mfm-rainbow ${speed} linear infinite; animation-delay: ${delay};`;
							break;
						}
						case 'sparkle': {
							if (!useAnim || Sparkle == null) {
								return genEl(token.children, scale);
							}
							// スロット関数の中で genEl を呼ぶと Sparkle が再描画されるたびに子の VNode が作り直される
							const sparkleChildren = genEl(token.children, scale);
							return h(Sparkle, {}, { default: () => sparkleChildren });
						}
						case 'rotate': {
							const degrees = safeParseFloat(token.props.args.deg) ?? 90;
							style = `transform: rotate(${degrees}deg); transform-origin: center center;`;
							break;
						}
						case 'position': {
							if (!advancedMfm) {
								style = '';
								break;
							}
							const x = safeParseFloat(token.props.args.x) ?? 0;
							const y = safeParseFloat(token.props.args.y) ?? 0;
							style = `transform: translateX(${x}em) translateY(${y}em);`;
							break;
						}
						case 'scale': {
							if (!advancedMfm) {
								style = '';
								break;
							}
							const x = Math.min(safeParseFloat(token.props.args.x) ?? 1, 5);
							const y = Math.min(safeParseFloat(token.props.args.y) ?? 1, 5);
							style = `transform: scale(${x}, ${y});`;
							scale = scale * Math.max(x, y);
							break;
						}
						case 'fg': {
							let color = validColor(token.props.args.color);
							color = color ?? 'f00';
							style = `color: #${color}; overflow-wrap: anywhere;`;
							break;
						}
						case 'bg': {
							let color = validColor(token.props.args.color);
							color = color ?? 'f00';
							style = `background-color: #${color}; overflow-wrap: anywhere;`;
							break;
						}
						case 'border': {
							let color = validColor(token.props.args.color);
							color = color ? `#${color}` : 'var(--MI_THEME-accent)';
							let b_style = token.props.args.style;
							if (
								typeof b_style !== 'string' ||
								!['hidden', 'dotted', 'dashed', 'solid', 'double', 'groove', 'ridge', 'inset', 'outset']
									.includes(b_style)
							) b_style = 'solid';
							const width = safeParseFloat(token.props.args.width) ?? 1;
							const radius = safeParseFloat(token.props.args.radius) ?? 0;
							style = `border: ${width}px ${b_style} ${color}; border-radius: ${radius}px;${token.props.args.noclip ? '' : ' overflow: clip;'}`;
							break;
						}
						case 'ruby': {
							if (token.children.length === 1) {
								const child = token.children[0];
								let text = child.type === 'text' ? child.props.text : '';
								if (!disableNyaize && shouldNyaize) {
									text = Misskey.nyaize(text);
								}
								return h('ruby', {}, [text.split(' ')[0], h('rt', text.split(' ')[1])]);
							} else {
								const rt = token.children.at(-1)!;
								let text = rt.type === 'text' ? rt.props.text : '';
								if (!disableNyaize && shouldNyaize) {
									text = Misskey.nyaize(text);
								}
								return h('ruby', {}, [...genEl(token.children.slice(0, token.children.length - 1), scale), h('rt', text.trim())]);
							}
						}
						case 'unixtime': {
							const child = token.children[0];
							const unixtime = parseInt(child.type === 'text' ? child.props.text : '');
							return h('span', {
								style: 'display: inline-block; font-size: 90%; border: solid 1px var(--MI_THEME-divider); border-radius: 999px; padding: 4px 10px 4px 6px;',
							}, [
								h('i', {
									class: 'ti ti-clock',
									style: 'margin-right: 0.25em;',
								}),
								h(Time, {
									time: unixtime * 1000,
									mode: 'detail',
								}),
							]);
						}
						case 'naca': {
							// Mech-Misskey: NACA 4 桁の翼型
							const code = parseNacaCode(fnChildText(token));
							if (Naca == null || code == null) break;
							return h(Naca, { code });
						}
						case 'countdown': {
							// Mech-Misskey: カウントダウン（砂時計は mech.2 で $[sandglass …] に分けた）
							const time = parseCountdownTime(fnChildText(token));
							if (Countdown == null || time == null) break;
							return h(Countdown, { time });
						}
						case 'sandglass': {
							// Mech-Misskey: 砂時計（mech.2）。長さが読めなければ原文のまま。砂が動くのは 1 つのノートに 2 つまで
							const length = parseSandglassLength(fnChildText(token));
							if (Sandglass == null || length == null) break;
							return h(Sandglass, { length, posted: Object.hasOwn(token.props.args, 'posted'), animate: sandglassAnimated(mechCounts) });
						}
						case 'linkage': {
							// Mech-Misskey: 4 節リンク機構。読めないときも部品に渡して、原文とエラーを出す
							if (Linkage == null) break;
							const source = fnChildText(token);
							return h(Linkage, { ...mechSource(token), params: parseLinkage(source) });
						}
						case 'bode':
						case 'step':
						case 'pid': {
							// Mech-Misskey: 制御の図。式は部品の中で読む（読めないときは部品が原文とエラーを出す）
							const component = token.props.name === 'bode' ? Bode : token.props.name === 'step' ? Step : Pid;
							if (component == null) break;
							return h(component, mechSource(token));
						}
						case 'windtunnel': {
							// Mech-Misskey: 翼型の風洞（パネル法）。読めないときは naca と同じく関数の原文のまま
							const source = fnChildText(token);
							const parsed = parseWindtunnel(source);
							if (Windtunnel == null || parsed == null) break;
							return h(Windtunnel, { ...parsed, ...mechSource(token) });
						}
						case 'unit':
						case 'gear':
						case 'ra':
						case 'gdt':
						case 'nyquist':
						case 'pzmap':
						case 'pendulum': {
							// Mech-Misskey（mech.4）: 中身は部品の中で読む
							const component = { unit: Unit, gear: Gear, ra: Ra, gdt: Gdt, nyquist: Nyquist, pzmap: Pzmap, pendulum: Pendulum }[token.props.name];
							if (component == null) break;
							return h(component, mechSource(token));
						}
						case 'beam':
						case 'mohr':
						case 'truss':
						case 'buckling':
						case 'fft':
						case 'uncertainty':
						case 'bridge':
						case 'cae': {
							// Mech-Misskey（mech.5）: 中身は部品の中で読む
							const component = { beam: Beam, mohr: Mohr, truss: Truss, buckling: Buckling, fft: Fft, uncertainty: Uncertainty, bridge: Bridge, cae: Cae }[token.props.name];
							if (component == null) break;
							return h(component, mechSource(token));
						}
						case 'cycle':
						case 'heat':
						case 'fin':
						case 'hx':
						case 'flow':
						case 'pipe':
						case 'pump':
						case 'vib':
						case 'vib2':
						case 'dpend':
						case 'critspeed':
						case 'balance': {
							// Mech-Misskey（mech.6）: 中身は部品の中で読む
							const component = { cycle: Cycle, heat: Heat, fin: Fin, hx: Hx, flow: Flow, pipe: Pipe, pump: Pump, vib: Vib, vib2: Vib2, dpend: Dpend, critspeed: Critspeed, balance: Balance }[token.props.name];
							if (component == null) break;
							return h(component, mechSource(token));
						}
						case 'atm':
						case 'orbit':
						case 'rocket':
						case 'nozzle':
						case 'aircraft':
						case 'wing': {
							// Mech-Misskey（mech.7）: 中身は部品の中で読む
							const component = { atm: Atm, orbit: Orbit, rocket: Rocket, nozzle: Nozzle, aircraft: Aircraft, wing: Wing }[token.props.name];
							if (component == null) break;
							return h(component, mechSource(token));
						}
						case 'mixrule':
						case 'laminate':
						case 'plyfail':
						case 'epolar':
						case 'sandwich':
						case 'sif':
						case 'crackgrowth':
						case 'goodman':
						case 'miner': {
							// Mech-Misskey（mech.8）: 中身は部品の中で読む
							const component = { mixrule: Mixrule, laminate: Laminate, plyfail: Plyfail, epolar: Epolar, sandwich: Sandwich, sif: Sif, crackgrowth: Crackgrowth, goodman: Goodman, miner: Miner }[token.props.name];
							if (component == null) break;
							return h(component, mechSource(token));
						}
						case 'orifice':
						case 'poiseuille':
						case 'hele': {
							// Mech-Misskey（mech.9）: 中身は部品の中で読む。計算は押してから
							const component = { orifice: Orifice, poiseuille: Poiseuille, hele: Hele }[token.props.name];
							if (component == null) break;
							return h(component, mechSource(token));
						}
						case 'hertz':
						case 'stribeck':
						case 'jbearing': {
							// Mech-Misskey（mech.10）: 中身は部品の中で読む
							const component = { hertz: Hertz, stribeck: Stribeck, jbearing: Jbearing }[token.props.name];
							if (component == null) break;
							return h(component, mechSource(token));
						}
						case 'spl':
						case 'tube':
						case 'aweight':
						case 'masslaw': {
							// Mech-Misskey（mech.10）: 中身は部品の中で読む
							const component = { spl: Spl, tube: Tube, aweight: Aweight, masslaw: Masslaw }[token.props.name];
							if (component == null) break;
							return h(component, mechSource(token));
						}
						case 'weibull':
						case 'rbd':
						case 'mtbf': {
							// Mech-Misskey（mech.10）: 中身は部品の中で読む
							const component = { weibull: Weibull, rbd: Rbd, mtbf: Mtbf }[token.props.name];
							if (component == null) break;
							return h(component, mechSource(token));
						}
						case 'cam':
						case 'arm2':
						case 'planet': {
							// Mech-Misskey（mech.11）: 中身は部品の中で読む
							const component = { cam: Cam, arm2: Arm2, planet: Planet }[token.props.name];
							if (component == null) break;
							return h(component, mechSource(token));
						}
						case 'rbearing':
						case 'spring':
						case 'shaft':
						case 'plot':
						case 'csv': {
							// Mech-Misskey（mech.11）: 中身は部品の中で読む
							const component = { rbearing: Rbearing, spring: Spring, shaft: Shaft, plot: Fnplot, csv: Csv }[token.props.name];
							if (component == null) break;
							return h(component, mechSource(token));
						}
						case 'calc':
						case 'matrix':
						case 'ode':
						case 'frame3d':
						case 'arm6':
						case 'chladni':
						case 'groundtrack':
						case 'reentry':
						case 'attitude':
						case 'windtri':
						case 'wbal':
						case 'takeoff':
						case 'cfd':
						case 'place':
						case 'c2d':
						case 'dcmotor':
						case 'stepper':
						case 'inertia':
						case 'gcode':
						case 'cutting':
						case 'xbar':
						case 'cpk':
						case 'doe':
						case 'engine':
						case 'vehicle':
						case 'quartercar':
						case 'tire':
						case 'windturbine':
						case 'prop':
						case 'specspeed':
						case 'circuit':
						case 'shortfiber': {
							// Mech-Misskey（mech.12・2026.12.0-mech.6）: 中身は部品の中で読む
							const component = { calc: Calc, matrix: Matrix, ode: Ode, frame3d: Frame3d, arm6: Arm6, chladni: Chladni, groundtrack: Groundtrack, reentry: Reentry, attitude: Attitude, windtri: Windtri, wbal: Wbal, takeoff: Takeoff, cfd: Cfd, place: Place, c2d: C2d, dcmotor: Dcmotor, stepper: Stepper, inertia: Inertia, gcode: Gcode, cutting: Cutting, xbar: Xbar, cpk: Cpk, doe: Doe, engine: Engine, vehicle: Vehicle, quartercar: Quartercar, tire: Tire, windturbine: Windturbine, prop: Prop, specspeed: Specspeed, circuit: Circuit, shortfiber: Shortfiber }[token.props.name];
							if (component == null) break;
							return h(component, mechSource(token));
						}
						case 'clickable': {
							return h('span', {
								style: 'user-select: none;',
								onClick(ev: PointerEvent): void {
									ev.stopPropagation();
									ev.preventDefault();
									const clickEv = typeof token.props.args.ev === 'string' ? token.props.args.ev : '';
									emit('clickEv', clickEv);
								},
							}, genEl(token.children, scale));
						}
					}
					if (style === undefined) {
						return h('span', {}, ['$[', token.props.name, ' ', ...genEl(token.children, scale), ']']);
					} else {
						return h('span', {
							style: 'display: inline-block; ' + style,
						}, genEl(token.children, scale));
					}
				}

				case 'small': {
					return [h('small', {
						style: 'opacity: 0.7;',
					}, genEl(token.children, scale))];
				}

				case 'center': {
					return [h('div', {
						style: 'text-align:center;',
					}, genEl(token.children, scale))];
				}

				case 'url': {
					return [h(Url, {
						url: token.props.url,
						rel: 'nofollow noopener',
						...linkProps,
					})];
				}

				case 'link': {
					// スロット関数の中で genEl を呼ぶと再描画されるたびに子の VNode が作り直される
					const linkChildren = genEl(token.children, scale, true);
					return [h(Link, {
						url: token.props.url,
						rel: 'nofollow noopener',
						...linkProps,
					}, { default: () => linkChildren })];
				}

				case 'mention': {
					return [h(Mention, {
						host: (token.props.host == null && props.author && props.author.host != null ? props.author.host : token.props.host) ?? host,
						username: token.props.username,
						...linkProps,
					})];
				}

				case 'hashtag': {
					return [h(A, {
						to: isNote ? `/tags/${encodeURIComponent(token.props.hashtag)}` : `/user-tags/${encodeURIComponent(token.props.hashtag)}`,
						style: 'color:var(--MI_THEME-hashtag);',
						...hashtagProps,
					}, { default: () => `#${token.props.hashtag}` })];
				}

				case 'blockCode': {
					if (Code == null) {
						return [h('code', {
							lang: token.props.lang ?? undefined,
						}, token.props.code)];
					}
					return [h(Code, {
						code: token.props.code,
						lang: token.props.lang ?? undefined,
					})];
				}

				case 'inlineCode': {
					if (CodeInline == null) {
						return [h('code', {
						}, token.props.code)];
					}
					return [h(CodeInline, {
						code: token.props.code,
					})];
				}

				case 'quote': {
					if (!props.nowrap) {
						return [h('div', {
							style: QUOTE_STYLE,
						}, genEl(token.children, scale, true))];
					} else {
						return [h('span', {
							style: QUOTE_STYLE,
						}, genEl(token.children, scale, true))];
					}
				}

				case 'emojiCode': {
					if (props.author?.host == null) {
						return [h(CustomEmoji, {
							name: token.props.name,
							normal: props.plain,
							host: null,
							useOriginalSize: scale >= 2.5,
							...emojiMenuProps,
							fallbackToImage: false,
						})];
					} else {
						// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
						if (props.emojiUrls && (props.emojiUrls[token.props.name] == null)) {
							return [h('span', `:${token.props.name}:`)];
						} else {
							return [h(CustomEmoji, {
								name: token.props.name,
								url: props.emojiUrls && props.emojiUrls[token.props.name],
								normal: props.plain,
								host: props.author.host,
								useOriginalSize: scale >= 2.5,
								// リモートの絵文字はリアクションできないので menuReaction は常に false
								...(supportsEmojiMenu ? { menu: props.enableEmojiMenu, menuReaction: false } : {}),
							})];
						}
					}
				}

				case 'unicodeEmoji': {
					return [h(Emoji, {
						emoji: token.props.emoji,
						...emojiMenuProps,
					})];
				}

				case 'mathInline': {
					if (MathFormula == null) {
						return [h('code', token.props.formula)];
					}
					if (overMathLimit()) return [h('code', mfm.toString([token]))];
					// 太字の中などに書かれた $$…$$ / \[…\] / 環境は、文中のノードでも別行立てで描く
					const display = token.props.delimiter === '$$' || token.props.delimiter === '\\[' || token.props.delimiter === 'env';
					return [h(MathFormula, {
						formula: token.props.formula,
						display,
					})];
				}

				case 'mathBlock': {
					if (MathFormula == null) {
						return [h('code', token.props.formula)];
					}
					if (overMathLimit()) return [h('code', mfm.toString([token]))];
					return [h(MathFormula, {
						formula: token.props.formula,
						display: true,
					})];
				}

				case 'search': {
					if (Search == null) {
						return [h('div', token.props.query)];
					}
					return [h(Search, {
						q: token.props.query,
					})];
				}

				case 'plain': {
					return [h('span', genEl(token.children, scale, true))];
				}

				default: {
					// @ts-expect-error 存在しないASTタイプ
					console.error('unrecognized ast type:', token.type);

					return [];
				}
			}
		}).flat(Infinity) as (VNode | string)[];

		// 数式の番号（KaTeX の align・equation の (1)(2)…）は、1 つの本文の中で通して数え、本文ごとに 1 から数え直す（Mech-Misskey で追加）。
		// KaTeX は body で counter-reset するが、ノートの要素の contain の内側には届かず、行ごとに別のカウンタになって全部 (1) になるため
		const counterReset = ' counter-reset: katexEqnNo mmlEqnNo;';
		return h('span', {
			// https://codeday.me/jp/qa/20190424/690106.html
			style: (props.nowrap ? 'white-space: pre; word-wrap: normal; overflow: hidden; text-overflow: ellipsis;' : 'white-space: pre-wrap;') + counterReset,
		}, genEl(rootAst, props.rootScale ?? 1));
	};
}
