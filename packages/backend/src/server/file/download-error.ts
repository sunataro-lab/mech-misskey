/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

type SystemErrorLike = { code?: unknown; syscall?: unknown };

/**
 * ダウンロードの失敗の、おおもとの原因を取り出す。
 * got は原因を cause に入れる。相手のアドレスが複数あり、順に試して全部失敗したときは、cause が AggregateError になる
 */
function getRootCauses(err: unknown): SystemErrorLike[] {
	const cause = err instanceof Error && err.cause != null ? err.cause : err;
	const causes: unknown[] = cause instanceof AggregateError ? cause.errors : [cause];
	return causes.filter((x): x is SystemErrorLike => typeof x === 'object' && x !== null);
}

/**
 * ログに出す、失敗のエラーコード（例: `connect ETIMEDOUT, connect ENETUNREACH`）。コードが無ければ null。
 * AggregateError はメッセージが空で、メッセージだけでは理由が分からない。URL とアドレスは含めない
 */
export function describeErrorCodes(err: unknown): string | null {
	const codes = getRootCauses(err)
		.filter(({ code }) => typeof code === 'string')
		.map(({ code, syscall }) => typeof syscall === 'string' ? `${syscall} ${code}` : `${code}`);
	return codes.length > 0 ? [...new Set(codes)].join(', ') : null;
}
