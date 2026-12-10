// `asks answer`: answer, for the signed-in person, an ask that waits on them, over the Dexto MCP.

import { z } from 'zod';

import { CommandFailure } from '../../failure.js';
import {
    argument,
    DRY_RUN_OPTION,
    flag,
    listOption,
    showDryRun,
    stringOption,
    UsageError,
    type Command,
} from '../command.js';
import { requireLoginScopes } from './deploys.js';
import { queryWorkspaceTool } from './workspace.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const AnsweredSchema = z
    .object({
        answered: z.literal(true),
        delivery: z.enum(['sent_to_asking_chat', 'saved_on_task']),
    })
    .passthrough();

const answer: Command = {
    path: ['asks', 'answer'],
    arguments: '<ask_id>',
    summary:
        'Answer an ask that waits on you, by its id from what waits on you (a brief or a notification). Each --pick is the option label for the next question, in order; --note says the answer in your own words. The chat that asked hears it as your answer; an ask from your own tools is saved on its task. Refused once it no longer waits.',
    examples: [
        'dexto asks answer "$ASK_ID" --pick "Merge now" --json',
        'dexto asks answer "$ASK_ID" --pick Postgres --pick Weekly --note "Keep the old table a week." --json',
        'dexto asks answer "$ASK_ID" --note "Wait until Monday." --json',
    ],
    jsonOutput: {
        description:
            '`answered` and its `delivery`: `sent_to_asking_chat` when a chat asked, `saved_on_task` when the ask came from your own tools.',
        schema: z.toJSONSchema(AnsweredSchema),
    },
    options: {
        pick: {
            type: 'string',
            valueName: 'LABEL',
            multiple: true,
            description:
                'The option label you pick for the next question, in order; repeat once per question (at most 4).',
        },
        note: {
            type: 'string',
            valueName: 'TEXT',
            description: 'The answer in your own words; alone, it answers without a pick.',
        },
        ...DRY_RUN_OPTION,
    },
    async run(context, input) {
        const askId = argument(input, 0, 'ask_id').trim();
        if (!UUID.test(askId)) throw new UsageError(`${askId} isn't an ask id (a UUID).`);
        const picks = listOption(input, 'pick');
        const note = stringOption(input, 'note');
        if (picks.length === 0 && note === undefined)
            throw new UsageError('Give the answer with --pick, --note or both.');
        const args = {
            askId: askId.toLowerCase(),
            ...(picks.length === 0 ? {} : { picks }),
            ...(note === undefined ? {} : { note }),
        };
        if (flag(input, 'dry-run')) return showDryRun(context, 'dexto_ask_answer', args);
        await requireLoginScopes(context, ['sessions:write']);
        const result = AnsweredSchema.safeParse(
            await queryWorkspaceTool(context, 'dexto_ask_answer', args)
        );
        if (!result.success)
            throw new CommandFailure('failed', "Dexto didn't return a valid answer.", null);
        context.output.result(
            result.data,
            result.data.delivery === 'saved_on_task'
                ? 'Answered: saved on its task.'
                : 'Answered: the chat that asked has your answer.'
        );
    },
};

export const askCommands: readonly Command[] = [answer];
