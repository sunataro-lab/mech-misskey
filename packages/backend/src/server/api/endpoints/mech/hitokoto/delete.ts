/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import ms from 'ms';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MechHitokotoService } from '@/core/MechHitokotoService.js';
import { ApiError } from '@/server/api/error.js';

export const meta = {
	tags: ['mech'],

	requireCredential: true,

	secure: true,

	limit: {
		duration: ms('1min'),
		max: 10,
	},

	errors: {
		disabled: {
			message: 'This feature is disabled.',
			code: 'HITOKOTO_DISABLED',
			id: '2ff7ab41-6637-40e7-aa4e-55e238da3d21',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private mechHitokotoService: MechHitokotoService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (!this.mechHitokotoService.isEnabled) throw new ApiError(meta.errors.disabled);

			await this.mechHitokotoService.remove(me.id);
		});
	}
}
