/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[countdown …] の表示（Mech-Misskey で追加）

/**
 * 残り（ミリ秒）を `T−3d 04:05:06` の形にする。過ぎたら `T+00:00:12`。
 * 1 秒未満は切り捨て（残り 0.5 秒は T−00:00:00、過ぎて 0.5 秒も T+00:00:00）。
 */
export function formatCountdown(remainingMs: number): string {
	const sign = remainingMs > 0 ? 'T−' : 'T+';
	const total = Math.floor(Math.abs(remainingMs) / 1000);
	const days = Math.floor(total / 86400);
	const hours = Math.floor(total / 3600) % 24;
	const minutes = Math.floor(total / 60) % 60;
	const seconds = total % 60;
	const pad = (n: number) => n.toString().padStart(2, '0');
	const hms = `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
	return days > 0 ? `${sign}${days}d ${hms}` : `${sign}${hms}`;
}
