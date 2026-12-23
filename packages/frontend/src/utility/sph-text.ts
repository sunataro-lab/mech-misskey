/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// SPH の MFM の計算の終わり方の文言（Mech-Misskey で追加。mech.9）

import type { SphState } from '@/utility/sph-run.js';
import { i18n } from '@/i18n.js';

/** 出す文言が無い状態（まだ流していない・計算中）は null */
export function sphStateText(state: SphState): string | null {
	switch (state) {
		case 'idle':
		case 'running':
			return null;
		case 'end': return i18n.ts._mech._sph.ended;
		case 'diverged': return i18n.ts._mech._sph.diverged;
		case 'timeout': return i18n.ts._mech._sph.timeout;
		case 'hidden': return i18n.ts._mech._sph.hidden;
		case 'replaced': return i18n.ts._mech._sph.replaced;
		case 'cancelled': return i18n.ts._mech._sph.cancelled;
		case 'unsupported': return i18n.ts._mech._sph.unsupported;
		case 'invalid':
		case 'failed':
			return i18n.ts._mech._sph.failed;
	}
}
