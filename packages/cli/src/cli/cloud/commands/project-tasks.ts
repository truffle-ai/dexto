// `projects tasks`: a Project's task board and asks to its owner, over the Dexto MCP.

import { randomUUID } from 'node:crypto';
import { z } from 'zod';

import { CommandFailure } from '../../failure.js';
import {
    argument,
    choiceOption,
    flag,
    listOption,
    requiredOption,
    stringOption,
    UsageError,
    type Command,
} from '../command.js';
import { requireLoginScopes } from './deploys.js';
import { queryWorkspaceTool } from './workspace.js';

const ASK_GROUPS = ['blocks_merge', 'decision', 'quick_pick'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const TaskSchema = z
    .object({
        id: z.string(),
        identifier: z.string(),
        title: z.string(),
        stage: z.string(),
        openAsk: z.object({ id: z.string(), question: z.string() }).passthrough().nullable(),
    })
    .passthrough();
const AskSchema = z
    .object({
        id: z.string(),
        question: z.string(),
        options: z.array(z.string()),
        state: z.enum(['open', 'answered']),
        answer: z
            .discriminatedUnion('kind', [
                z.object({ kind: z.literal('option'), option: z.string(), answeredAt: z.string() }),
                z.object({ kind: z.literal('text'), text: z.string(), answeredAt: z.string() }),
            ])
            .nullable(),
    })
    .passthrough();
const TaskDetailSchema = z
    .object({
        task: TaskSchema.extend({
            openAsk: z.object({ id: z.string(), text: z.string() }).passthrough().nullable(),
        }),
        asks: z.array(AskSchema),
    })
    .passthrough();
/** The ask as filed: the call needs only projects:write, so it returns no task or answer. */
const AskResultSchema = z
    .object({
        ask: z
            .object({
                id: z.string(),
                taskId: z.string(),
                question: z.string(),
                options: z.array(z.string()),
            })
            .passthrough(),
    })
    .passthrough();

function parsed<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
    const result = schema.safeParse(value);
    if (!result.success)
        throw new CommandFailure('failed', `Dexto didn't return a valid ${what}.`, null);
    return result.data;
}

/** The task's id; the board names each task's `id` beside its TASK-n identifier. */
function taskId(task: string): string {
    if (!UUID.test(task.trim()))
        throw new UsageError(
            `${task} isn't a task id. Find it with dexto projects tasks list "$PROJECT_ID".`
        );
    return task.trim().toLowerCase();
}

const list: Command = {
    path: ['projects', 'tasks', 'list'],
    arguments: '<project>',
    summary:
        "List a Project's tasks, by its id or link: open ones, those with an open ask first, then the latest shipped.",
    examples: ['dexto projects tasks list "$PROJECT_ID" --json'],
    jsonOutput: {
        description: "The Project's tasks, as its board reads them.",
        schema: z.toJSONSchema(z.object({ data: z.array(TaskSchema) })),
    },
    async run(context, input) {
        const project = argument(input, 0, 'project');
        await requireLoginScopes(context, ['projects:read']);
        const { tasks } = parsed(
            z.object({ tasks: z.array(TaskSchema) }).passthrough(),
            await queryWorkspaceTool(context, 'dexto_project_tasks_list', { project }),
            'task list'
        );
        context.output.list({ data: tasks }, [
            { header: 'task', value: (task) => task.identifier },
            { header: 'id', value: (task) => task.id },
            { header: 'stage', value: (task) => task.stage },
            { header: 'title', value: (task) => task.title },
            { header: 'open ask', value: (task) => task.openAsk?.question ?? '' },
        ]);
    },
};

const get: Command = {
    path: ['projects', 'tasks', 'get'],
    arguments: '<project> <task>',
    summary:
        'Show one task of a Project: its entries, checks and asks, each open or answered with its answer.',
    examples: ['dexto projects tasks get "$PROJECT_ID" "$TASK_ID" --json'],
    jsonOutput: {
        description:
            'The task, its description, entries, verifications and asks. An answered ask has `answer`: `{ kind: "option", option }` or `{ kind: "text", text }`, with `answeredAt`.',
        schema: z.toJSONSchema(TaskDetailSchema),
    },
    async run(context, input) {
        const project = argument(input, 0, 'project');
        const task = taskId(argument(input, 1, 'task'));
        await requireLoginScopes(context, ['projects:read']);
        context.output.record(
            parsed(
                TaskDetailSchema,
                await queryWorkspaceTool(context, 'dexto_project_task_get', { project, task }),
                'task'
            )
        );
    },
};

const ask: Command = {
    path: ['projects', 'tasks', 'ask'],
    arguments: '<project> <task>',
    summary:
        "Ask yourself a question on a Project's open task, with 2 to 6 options. It shows in the Project's Needs you; read the answer with projects tasks get.",
    examples: [
        'dexto projects tasks ask "$PROJECT_ID" "$TASK_ID" --question "Merge now?" --option "Merge now" --option Wait --recommended "Merge now" --request-id "$REQUEST_ID" --json',
    ],
    jsonOutput: {
        description:
            'The ask as filed (or filed before for this --request-id, even if the task has since closed) and the request id to retry with.',
        schema: z.toJSONSchema(AskResultSchema.extend({ requestId: z.string() })),
    },
    options: {
        question: { type: 'string', valueName: 'TEXT', description: 'The question (required).' },
        option: {
            type: 'string',
            valueName: 'TEXT',
            multiple: true,
            description: 'An answer to pick; repeat for 2 to 6.',
        },
        recommended: {
            type: 'string',
            valueName: 'TEXT',
            description: 'The option you recommend; one of the --option values.',
        },
        context: {
            type: 'string',
            valueName: 'TEXT',
            description: 'What the person needs to decide, such as a link to the detail.',
        },
        group: {
            type: 'string',
            valueName: 'GROUP',
            description: `One of ${ASK_GROUPS.join(', ')} (default: decision).`,
        },
        section: {
            type: 'string',
            valueName: 'TEXT',
            description: "The part of the task's review page it is about.",
        },
        'request-id': {
            type: 'string',
            valueName: 'ID',
            description:
                'Your id for this ask; the same id returns the same ask and files nothing new (default: a new UUID, printed).',
        },
        'dry-run': { type: 'boolean', description: 'Show the call without filing the ask.' },
    },
    async run(context, input) {
        const project = argument(input, 0, 'project');
        const task = taskId(argument(input, 1, 'task'));
        const question = requiredOption(input, 'question');
        const options = listOption(input, 'option');
        if (options.length < 2 || options.length > 6)
            throw new UsageError('Give 2 to 6 --option values.');
        const recommendedOption = stringOption(input, 'recommended');
        if (recommendedOption !== undefined && !options.includes(recommendedOption))
            throw new UsageError('--recommended must be one of the --option values.');
        const askContext = stringOption(input, 'context');
        const section = stringOption(input, 'section');
        const requestId = stringOption(input, 'request-id') ?? randomUUID();
        const args = {
            project,
            task,
            question,
            options,
            group: choiceOption(input, 'group', ASK_GROUPS) ?? 'decision',
            ...(recommendedOption === undefined ? {} : { recommendedOption }),
            ...(askContext === undefined ? {} : { context: askContext }),
            ...(section === undefined ? {} : { section }),
            requestId,
        };
        if (flag(input, 'dry-run')) {
            context.output.result(
                { dryRun: true, tool: 'dexto_project_task_ask', arguments: args },
                `Would ask "${question}" on task ${task}.`
            );
            return;
        }
        await requireLoginScopes(context, ['projects:write']);
        const result = parsed(
            AskResultSchema,
            await queryWorkspaceTool(context, 'dexto_project_task_ask', args),
            'ask'
        );
        context.output.result(
            { ...result, requestId },
            `Asked: ask ${result.ask.id}, request id ${requestId}. Read the answer with dexto projects tasks get ${project} ${task}.`
        );
    },
};

export const projectTaskCommands: readonly Command[] = [list, get, ask];
