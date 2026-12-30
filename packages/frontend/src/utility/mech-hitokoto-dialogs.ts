/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// ひとことを書く画面を開く（Mech-Misskey で追加）

import type { Hitokoto } from '@/utility/mech-hitokoto.js';
import * as os from '@/os.js';

export async function openHitokotoEditor(current: Hitokoto | null): Promise<void> {
	const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkMechHitokotoDialog.vue').then(x => x.default), {
		current,
	}, {
		closed: () => dispose(),
	});
}
