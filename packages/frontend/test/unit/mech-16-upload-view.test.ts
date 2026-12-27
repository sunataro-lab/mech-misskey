/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { cleanup, render } from '@testing-library/vue';
import { afterEach, describe, expect, test } from 'vitest';
import { nextTick, reactive } from 'vue';
import type { UploaderItem } from '@/composables/use-uploader.js';
import { i18n } from '@/i18n.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import MkUploaderItems from '@/components/MkUploaderItems.vue';

afterEach(() => cleanup());

describe('アップロードの一覧', () => {
	test('圧縮を途中で止めたものにだけ、上げるときに圧縮すると出す', async () => {
		const items = reactive([{ id: 'a' }, { id: 'b' }].map(({ id }) => ({
			id, name: `${id}.mp4`, suffix: '', file: new File(['x'], `${id}.mp4`, { type: 'video/mp4' }),
			thumbnail: null, progress: null, preprocessing: false, preprocessProgress: null, uploading: false, uploaded: null, uploadFailed: false, compressionAborted: false,
		}))) as unknown as UploaderItem[];
		const view = render(MkUploaderItems, { props: { items }, global: { components, directives: { ...directives, panel: {} } } });
		const count = () => view.container.textContent!.split(i18n.ts._mech._upload.compressOnUpload).length - 1;
		expect(count()).toBe(0);
		items[1].compressionAborted = true;
		await nextTick();
		expect(count()).toBe(1);
		items[1].preprocessing = true;
		await nextTick();
		expect(count()).toBe(0);
	});
});
