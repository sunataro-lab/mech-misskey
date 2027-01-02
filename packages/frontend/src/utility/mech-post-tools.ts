/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 投稿欄の「工学の道具」（Mech-Misskey で追加。2026.12.0-mech.9）。
// 本家の MkPostForm.vue からは、ボタンを押したときに読み込む。投稿欄の中身は PostFormAccess でだけ触る

import { computed, nextTick, ref, toRaw, watch } from 'vue';
import type { ComputedRef, Ref } from 'vue';
import type * as Misskey from 'misskey-js';
import type { CollectedFigure } from '@/utility/mech-figure-list.js';
import type { StaleFigure } from '@/utility/mech-figure-attach.js';
import type { NotePostData } from '@/utility/mech-post-data.js';
import type { Thread } from '@/utility/mech-thread-post.js';
import type { ThreadSend } from '@/components/MkMechThreadDialog.vue';
import type { PollEditorModelValue } from '@/components/MkPollEditor.vue';
import type { InsertedQuiz } from '@/utility/mech-quiz-make.js';
import { isFigureAttached, noteFigures, planRedo } from '@/utility/mech-figure-attach.js';
import { quizPostProblem, rememberQuiz, restoreQuiz } from '@/utility/mech-quiz-make.js';
import { lastQuizLink } from '@/utility/mech-quiz.js';
import { clearThread, loadThread } from '@/utility/mech-thread-post.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { getAccounts } from '@/accounts.js';
import { instance } from '@/instance.js';

export type PostFormAccess = {
	textarea: Readonly<Ref<HTMLTextAreaElement | null>>;
	text: Ref<string>;
	cw: Ref<string | null>;
	useCw: Ref<boolean>;
	files: Ref<Misskey.entities.DriveFile[]>;
	/** まだ上げていない添付の数 */
	pending: () => number;
	/** クイズが書き込む */
	poll: Ref<PollEditorModelValue | null>;
	/** 続けて投稿が読む、いまの投稿欄の設定 */
	settings: () => {
		/** 長さのほかは、このまま投稿できる */
		ready: boolean;
		scheduled: boolean;
		visibility: NotePostData['visibility'];
		inChannel: boolean;
		/** ハッシュタグの欄。使っていなければ null */
		tags: string | null;
		/** 投稿するアカウント。選んでいなければ null */
		accountId: string | null;
	};
	/** 普通の投稿と同じ確認・アップロード・後始末を通し、送る所だけを send に替える */
	post: (send: ThreadSend) => Promise<void>;
};

export type MechPostTools = {
	showMenu: (anchor: HTMLElement | EventTarget | null) => void;
	/** 本文を直したために古くなった、図の画像 */
	stale: ComputedRef<Misskey.entities.DriveFile[]>;
	/** 古くなった画像を、いまの本文から作り直す。全部済んだら true */
	redo: () => Promise<boolean>;
	/** 投稿してよければ true。古くなった画像があるときと、クイズがアンケートと合わないときだけ聞く */
	confirmPost: () => Promise<boolean>;
};

export function createMechPostTools(form: PostFormAccess): MechPostTools {
	// 付けた画像と元の図の対応。この画面で付けた添付そのものにだけ結び付くので、下書きから戻した添付には対応が無い
	const origins = new WeakMap<Misskey.entities.DriveFile, CollectedFigure>();
	const attachedAny = ref(false);

	const cwText = () => form.useCw.value ? form.cw.value : null;
	const figures = () => noteFigures(form.text.value, cwText());

	function staleFigures(): StaleFigure<Misskey.entities.DriveFile>[] {
		if (!attachedAny.value) return [];
		const attached = form.files.value.flatMap(file => {
			const origin = origins.get(toRaw(file));
			return origin == null ? [] : [{ file, name: origin.name, source: origin.source }];
		});
		if (attached.length === 0) return [];
		const now = new Set(figures().map(f => f.source));
		return attached.filter(a => !now.has(a.source));
	}

	const stale = computed(() => staleFigures().map(s => s.file));

	/** 本文の範囲を書き換えて、画面が閉じたら続きを打てるようにする */
	function replaceText(start: number, end: number, insertion: string, selection: [number, number]): () => void {
		form.text.value = form.text.value.slice(0, start) + insertion + form.text.value.slice(end);
		return () => focusText(selection);
	}

	function focusText([start, end]: [number, number]): void {
		nextTick(() => {
			form.textarea.value?.focus();
			form.textarea.value?.setSelectionRange(start, end);
		});
	}

	function selection(): [number, number] {
		const el = form.textarea.value;
		const length = form.text.value.length;
		return el == null ? [length, length] : [el.selectionStart, el.selectionEnd];
	}

	async function openFormula(): Promise<void> {
		const [start, end] = selection();
		const loaded = await import('@/utility/mech-formula.js').catch(() => null);
		if (loaded == null) {
			os.alert({ type: 'error', text: i18n.ts.cannotLoad });
			return;
		}
		const current = loaded.findFormula(form.text.value, start, end);
		const [from, to] = current != null ? [current.start, current.end] : [start, end];
		let after: (() => void) | null = null;
		const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkMechFormulaDialog.vue').then(x => x.default), {
			before: form.text.value.slice(0, from),
			after: form.text.value.slice(to),
			current,
			// 選んでいた文は、式の書きかけとして開く
			initial: current == null ? form.text.value.slice(from, to) : null,
		}, {
			done: written => {
				// 閉じるあいだにもう一度押されても、1 回だけ入れる
				after ??= replaceText(from, to, written.text, [written.start, written.end]);
			},
			closed: () => {
				dispose();
				if (after != null) after();
				else focusText([start, end]);
			},
		});
	}

	async function openDoi(): Promise<void> {
		const [start, end] = selection();
		let after: (() => void) | null = null;
		const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkMechDoiDialog.vue').then(x => x.default), {
			initial: form.text.value.slice(start, end),
		}, {
			done: mfm => {
				// リンクが前後の英数字とつながらないように空ける
				const head = /[\w%/-]$/.test(form.text.value.slice(0, start)) ? ' ' : '';
				const tail = /^[\x21-\x7e]/.test(form.text.value.slice(end)) ? ' ' : '';
				const insertion = head + mfm + tail;
				after ??= replaceText(start, end, insertion, [start + insertion.length, start + insertion.length]);
			},
			closed: () => {
				dispose();
				if (after != null) after();
				else focusText([start, end]);
			},
		});
	}

	function remember(file: Misskey.entities.DriveFile, figure: CollectedFigure): void {
		origins.set(toRaw(file), figure);
		attachedAny.value = true;
	}

	async function openAttach(): Promise<void> {
		const list = figures();
		if (list.length === 0) {
			await os.alert({ type: 'info', title: i18n.ts._mech._figureAttach.title, text: i18n.ts._mech._figureAttach.noFigures });
			return;
		}
		const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkMechFigureAttachDialog.vue').then(x => x.default), {
			figures: list.map(figure => ({ figure, attached: isFigureAttached(figure.source, form.files.value) })),
			filesNow: form.files.value.length + form.pending(),
		}, {
			attached: (figure, file) => {
				remember(file, figure);
				form.files.value.push(file);
			},
			closed: () => dispose(),
		});
	}

	/** 古い画像を 1 枚ずつ描き直して、同じ場所に入れる。全部済んだら true */
	function redraw(jobs: { file: Misskey.entities.DriveFile; figure: CollectedFigure }[]): Promise<boolean> {
		return new Promise(resolve => {
			let completed = false;
			let dispose = () => {};
			os.popupAsyncWithDialog(import('@/components/MkMechFigureAttachDialog.vue').then(x => x.default), {
				figures: jobs.map(({ figure }) => ({ figure, attached: false })),
				filesNow: 0,
				redo: true,
			}, {
				attached: (figure, file) => {
					remember(file, figure);
					const old = jobs.find(j => j.figure.source === figure.source)?.file;
					const at = form.files.value.findIndex(f => toRaw(f) === toRaw(old));
					// 描き直しているあいだに外された添付は、戻さない
					if (at >= 0) form.files.value.splice(at, 1, file);
				},
				done: () => {
					completed = true;
				},
				closed: () => {
					dispose();
					resolve(completed);
				},
			}).then(popup => {
				dispose = popup.dispose;
			}, () => resolve(false));
		});
	}

	async function redo(): Promise<boolean> {
		const old = staleFigures();
		const plan = planRedo(old, figures(), source => isFigureAttached(source, form.files.value));
		if (plan.redo.length > 0 && !(await redraw(plan.redo))) return false;
		// 本文から消した図の画像は、添付から外す（ドライブには残る）
		if (plan.gone.length > 0) form.files.value = form.files.value.filter(f => !plan.gone.some(g => toRaw(g) === toRaw(f)));
		return true;
	}

	async function confirmFigures(): Promise<boolean> {
		const n = staleFigures().length;
		if (n === 0) return true;
		const { canceled, result } = await os.actions({
			type: 'warning',
			text: i18n.tsx._mech._figureAttach.staleConfirm({ n }),
			actions: [{
				value: 'redo',
				text: i18n.ts._mech._figureAttach.redo,
				primary: true,
			}, {
				value: 'post',
				text: i18n.ts._mech._captionPrompt.post,
			}, {
				value: 'cancel',
				text: i18n.ts.cancel,
			}],
		});
		if (canceled || result === 'cancel') return false;
		return result === 'post' ? true : await redo();
	}

	async function confirmPost(): Promise<boolean> {
		return await confirmFigures() && await confirmQuiz();
	}

	//#region 続けて投稿とクイズ

	function accountId(): string {
		return form.settings().accountId ?? $i?.id ?? '';
	}

	async function openThreadDialog(rest: Thread | null, token?: string): Promise<void> {
		const { visibility, inChannel, tags } = form.settings();
		const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkMechThreadDialog.vue').then(x => x.default), {
			accountId: accountId(),
			maxLength: instance.maxNoteTextLength,
			draft: rest != null ? null : {
				text: form.text.value,
				visibility,
				inChannel,
				hasCw: form.useCw.value,
				hasAttachments: form.files.value.length + form.pending() > 0 || form.poll.value != null,
				tags,
			},
			submit: rest != null ? null : form.post,
			rest,
			token,
		}, {
			edited: text => {
				form.text.value = text;
			},
			closed: () => dispose(),
		});
	}

	async function resumeThread(rest: Thread): Promise<void> {
		let token: string | undefined;
		if (rest.accountId !== $i?.id) {
			token = (await getAccounts()).find(x => x.id === rest.accountId)?.token ?? undefined;
			if (token == null) {
				await os.alert({ type: 'error', text: i18n.ts._mech._thread.noToken });
				return;
			}
		}
		await openThreadDialog(rest, token);
	}

	async function openThread(): Promise<void> {
		const problem = form.settings().scheduled ? i18n.ts._mech._thread.scheduled
			: form.text.value.trim() === '' ? i18n.ts._mech._thread.empty
				: lastQuizLink(form.text.value) != null ? i18n.ts._mech._thread.quiz
					: !form.settings().ready ? i18n.ts._mech._thread.notReady
						: null;
		if (problem != null) {
			await os.alert({ type: 'info', title: i18n.ts._mech._thread.title, text: problem });
			return;
		}
		const rest = loadThread(accountId());
		if (rest != null) {
			const { canceled, result } = await os.actions({
				type: 'question',
				text: i18n.tsx._mech._thread.existing({ n: rest.parts.length - rest.noteIds.length }),
				actions: [{
					value: 'resume',
					text: i18n.ts._mech._thread.resume,
					primary: true,
				}, {
					value: 'discard',
					text: i18n.ts._mech._thread.startNew,
					danger: true,
				}, {
					value: 'cancel',
					text: i18n.ts.cancel,
				}],
			});
			if (canceled || result === 'cancel') return;
			if (result === 'resume') return await resumeThread(rest);
			clearThread(rest.accountId);
		}
		await openThreadDialog(null);
	}

	/** 最後に入れたクイズ。もう一度開いたときに、並びを変えたあとでも正解の選択肢を追うため。下書きから開き直した投稿欄では null のまま */
	let insertedQuiz: InsertedQuiz | null = null;

	// 投稿などで投稿欄が空になったら、次のクイズと比べないように忘れる
	watch(() => form.text.value === '' && form.poll.value == null, empty => {
		if (empty) insertedQuiz = null;
	});

	/** アンケートを直したために、クイズの正解がずれるか、クイズにならないときに聞く */
	async function confirmQuiz(): Promise<boolean> {
		const problem = quizPostProblem(form.text.value, form.poll.value);
		if (problem == null) return true;
		const reason = problem.type === 'noPoll' ? i18n.ts._mech._quiz.postNoPoll
			: problem.type === 'multiple' ? i18n.ts._mech._quiz.postMultiple
				: problem.type === 'noChoice' ? i18n.tsx._mech._quiz.postNoChoice({ n: problem.n })
					: i18n.tsx._mech._quiz.postChanged({ n: problem.n, choice: problem.choice });
		const { canceled, result } = await os.actions({
			type: 'warning',
			text: `${reason}\n${i18n.ts._mech._quiz.postFix}`,
			actions: [{
				value: 'post',
				text: i18n.ts._mech._captionPrompt.post,
			}, {
				value: 'cancel',
				text: i18n.ts.cancel,
				primary: true,
			}],
		});
		return !canceled && result === 'post';
	}

	async function openQuiz(): Promise<void> {
		const restored = restoreQuiz(form.text.value, form.poll.value, insertedQuiz);
		if (form.poll.value != null && restored == null) {
			const { canceled } = await os.confirm({ type: 'warning', text: i18n.ts._mech._thread.replacePoll });
			if (canceled) return;
		}
		let after: (() => void) | null = null;
		const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkMechQuizDialog.vue').then(x => x.default), {
			initialText: form.text.value,
			restored: restored ?? undefined,
		}, {
			done: ({ text, poll }) => {
				after ??= () => {
					insertedQuiz = rememberQuiz({ text, poll });
					form.text.value = text;
					// アンケートの編集は開いたときの値しか読まないので、いったん消す
					form.poll.value = null;
					nextTick(() => {
						form.poll.value = poll;
					});
				};
			},
			closed: () => {
				dispose();
				after?.();
			},
		});
	}

	//#endregion

	function showMenu(anchor: HTMLElement | EventTarget | null): void {
		const rest = loadThread(accountId());
		os.popupMenu([...(rest == null ? [] : [{
			icon: 'ti ti-player-play',
			text: i18n.ts._mech._thread.resume,
			caption: i18n.tsx._mech._thread.resumeCaption({ n: rest.parts.length - rest.noteIds.length }),
			action: () => {
				resumeThread(rest);
			},
		}, {
			type: 'divider' as const,
		}]), {
			type: 'label',
			text: i18n.ts._mech._postTools.title,
		}, {
			icon: 'ti ti-math',
			text: i18n.ts._mech._postTools.formula,
			action: () => {
				openFormula();
			},
		}, {
			icon: 'ti ti-book-2',
			text: i18n.ts._mech._postTools.doi,
			action: () => {
				openDoi();
			},
		}, {
			icon: 'ti ti-photo-scan',
			text: i18n.ts._mech._postTools.figure,
			action: () => {
				openAttach();
			},
		}, {
			type: 'divider',
		}, {
			icon: 'ti ti-list-numbers',
			text: i18n.ts._mech._thread.title,
			action: () => {
				openThread();
			},
		}, {
			icon: 'ti ti-help-hexagon',
			text: i18n.ts._mech._quiz.title,
			action: () => {
				openQuiz();
			},
		}, {
			type: 'divider',
		}, {
			// 書きかけの投稿を残すため、別のタブで開く
			type: 'a',
			icon: 'ti ti-notebook',
			text: i18n.ts._mech._postTools.notebook,
			caption: i18n.ts._mech._postTools.notebookCaption,
			href: '/mech-notebook',
			target: '_blank',
		}], anchor);
	}

	return { showMenu, stale, redo, confirmPost };
}
