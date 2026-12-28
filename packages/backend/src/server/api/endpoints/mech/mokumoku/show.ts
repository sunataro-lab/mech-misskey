/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import ms from 'ms';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MechMokumokuService } from '@/core/MechMokumokuService.js';

export const meta = {
	tags: ['mech'],

	requireCredential: true,

	// 外部アプリのトークンから、部屋の様子を記録し続けられないようにする
	secure: true,

	limit: {
		duration: ms('1min'),
		max: 10,
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			usersCount: {
				type: 'integer',
				optional: false, nullable: false,
			},
			tags: {
				type: 'object',
				optional: false, nullable: false,
				properties: {
					paper: { type: 'integer', optional: false, nullable: false },
					design: { type: 'integer', optional: false, nullable: false },
					analysis: { type: 'integer', optional: false, nullable: false },
					experiment: { type: 'integer', optional: false, nullable: false },
					programming: { type: 'integer', optional: false, nullable: false },
					drafting: { type: 'integer', optional: false, nullable: false },
					study: { type: 'integer', optional: false, nullable: false },
					other: { type: 'integer', optional: false, nullable: false },
				},
			},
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
		private mechMokumokuService: MechMokumokuService,
	) {
		super(meta, paramDef, async (ps, me) => {
			return await this.mechMokumokuService.getSummary(me);
		});
	}
}
