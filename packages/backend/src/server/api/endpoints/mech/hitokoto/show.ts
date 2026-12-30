/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import ms from 'ms';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MechHitokotoService } from '@/core/MechHitokotoService.js';
import { hitokotoVisibilities, packHitokoto } from '@/misc/mech-hitokoto.js';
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
			id: '1cfc08b2-d848-45e0-87d8-fa2e8f5d56ad',
		},
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			// 端末の時計とのずれを直すため
			serverTime: {
				type: 'string',
				optional: false, nullable: false,
				format: 'date-time',
			},
			// 見えないときも、無いときと同じ null
			hitokoto: {
				type: 'object',
				optional: false, nullable: true,
				properties: {
					text: {
						type: 'string',
						optional: false, nullable: false,
					},
					visibility: {
						type: 'string',
						optional: false, nullable: false,
						enum: hitokotoVisibilities,
					},
					writtenAt: {
						type: 'string',
						optional: false, nullable: false,
						format: 'date-time',
					},
					expiresAt: {
						type: 'string',
						optional: false, nullable: false,
						format: 'date-time',
					},
				},
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		userId: { type: 'string', format: 'misskey:id' },
	},
	required: ['userId'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private mechHitokotoService: MechHitokotoService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (!this.mechHitokotoService.isEnabled) throw new ApiError(meta.errors.disabled);

			const hitokoto = await this.mechHitokotoService.getVisible(me, ps.userId);
			return {
				serverTime: new Date().toISOString(),
				hitokoto: hitokoto == null ? null : packHitokoto(hitokoto),
			};
		});
	}
}
