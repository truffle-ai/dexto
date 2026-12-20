// `projects tasks`: a Project's task board, asks to its owner and App service requests on its
// tasks, over the Dexto MCP.

import { randomUUID } from 'node:crypto';
import { z } from 'zod';

import { CommandFailure } from '../../failure.js';
import {
    argument,
    boundedOption,
    type CommandInput,
    choiceOption,
    DRY_RUN_OPTION,
    flag,
    listOption,
    projectArgument,
    readJsonBody,
    requiredOption,
    showDryRun,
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

/** A task as `file` and `close` return it: what the call wrote, nothing projects:read guards. */
const FiledTaskSchema = z
    .object({
        id: z.string(),
        identifier: z.string(),
        title: z.string(),
        stage: z.string(),
        externalRef: z.string().nullable(),
    })
    .passthrough();
const FileResultSchema = z.object({ task: FiledTaskSchema, created: z.boolean() }).passthrough();
const CloseResultSchema = z.object({ task: FiledTaskSchema }).passthrough();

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
        const project = projectArgument(input);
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
        const project = projectArgument(input);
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
        const project = projectArgument(input);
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

/** A service request's id: Dexto keys it by UUID, so a retry with the same id is the same request. */
function requestId(given: string | undefined): string {
    if (given === undefined) return randomUUID();
    if (!UUID.test(given.trim())) throw new UsageError(`${given} isn't a request id (a UUID).`);
    return given.trim().toLowerCase();
}

const SERVICE_REQUEST = { requestId: z.string(), taskId: z.string() };
const ServiceRequestedSchema = z.object({ ...SERVICE_REQUEST, status: z.string() }).passthrough();
const ServiceOutcomeSchema = z.discriminatedUnion('status', [
    z.object({ ...SERVICE_REQUEST, status: z.literal('pending') }).passthrough(),
    z
        .object({ ...SERVICE_REQUEST, status: z.literal('blocked'), reason: z.string() })
        .passthrough(),
    z
        .object({ ...SERVICE_REQUEST, status: z.literal('result_ready'), ref: z.string() })
        .passthrough(),
]);

function delegatedExport(input: CommandInput) {
    const operation = stringOption(input, 'operation');
    const contractVersion = boundedOption(input, 'contract-version', 1, Number.MAX_SAFE_INTEGER);
    const authorityRevision = boundedOption(
        input,
        'authority-revision',
        0,
        Number.MAX_SAFE_INTEGER
    );
    if (operation === undefined && contractVersion === undefined && authorityRevision === undefined)
        return undefined;
    if (operation === undefined || contractVersion === undefined || authorityRevision === undefined)
        throw new UsageError(
            'Supply --operation, --contract-version and --authority-revision together.'
        );
    if (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/u.test(operation))
        throw new UsageError('Use the exact --operation from dexto apps services.');
    return { operation, contractVersion, authorityRevision };
}

const requestService: Command = {
    path: ['projects', 'tasks', 'request-service'],
    arguments: '<project> <task>',
    summary:
        "Ask an installed App's agent service to work on a Project's open task. Find the service, install and deployment with dexto apps services; the result comes back to the task (dexto projects tasks service-result).",
    examples: [
        'dexto projects tasks request-service "$PROJECT_ID" "$TASK_ID" --service editorial.writing --operation compose --contract-version 2 --authority-revision 3 --install "$INSTALL_ID" --deployment "$DEPLOYMENT_ID" --file input.json --request-id "$REQUEST_ID" --json',
        'dexto projects tasks request-service "$PROJECT_ID" "$TASK_ID" --service writing.draft --install "$INSTALL_ID" --deployment "$DEPLOYMENT_ID" --file input.json --request-id "$REQUEST_ID" --json',
    ],
    jsonOutput: {
        description:
            'The accepted request: its `requestId` (retry with it after an uncertain response; the same id and input start nothing new), `taskId` and `status`.',
        schema: z.toJSONSchema(ServiceRequestedSchema),
    },
    options: {
        service: { type: 'string', valueName: 'ID', description: 'The service id (required).' },
        install: {
            type: 'string',
            valueName: 'ID',
            description: "The App install's id from dexto apps services (required).",
        },
        operation: {
            type: 'string',
            valueName: 'NAME',
            description:
                'Delegated operation from apps services. Requires --contract-version and --authority-revision.',
        },
        'contract-version': {
            type: 'string',
            valueName: 'N',
            description: 'Contract version of the selected operation.',
        },
        'authority-revision': {
            type: 'string',
            valueName: 'N',
            description: 'Authority revision of the selected installation.',
        },
        deployment: {
            type: 'string',
            valueName: 'ID',
            description: "The App deployment's id from dexto apps services (required).",
        },
        data: { type: 'string', valueName: 'JSON', description: "The service's input as JSON." },
        file: {
            type: 'string',
            valueName: 'PATH',
            description: "Read the service's input from a JSON file, or - for stdin.",
        },
        collection: {
            type: 'string',
            valueName: 'REF',
            description:
                'The collection ref dexto apps services lists, when the service writes to a shared collection.',
        },
        'request-id': {
            type: 'string',
            valueName: 'UUID',
            description:
                'Your id for this request; the same id and input return the same request (default: a new UUID, printed).',
        },
        ...DRY_RUN_OPTION,
    },
    async run(context, input) {
        const project = projectArgument(input);
        const task = taskId(argument(input, 1, 'task'));
        const serviceId = requiredOption(input, 'service');
        const installId = requiredOption(input, 'install');
        const deploymentId = requiredOption(input, 'deployment');
        const exportRef = delegatedExport(input);
        const serviceInput = await readJsonBody(context, input);
        if (serviceInput === null)
            throw new UsageError("Give the service's input with --data or --file.");
        const collectionRef = stringOption(input, 'collection');
        const args = {
            project,
            task,
            serviceId,
            installId,
            deploymentId,
            ...(exportRef === undefined ? {} : { exportRef }),
            input: serviceInput,
            ...(collectionRef === undefined ? {} : { collectionRef }),
            requestId: requestId(stringOption(input, 'request-id')),
        };
        if (flag(input, 'dry-run'))
            return showDryRun(context, 'dexto_project_service_request', args);
        await requireLoginScopes(context, ['projects:write', 'apps:read', 'sessions:write']);
        const result = parsed(
            ServiceRequestedSchema,
            await queryWorkspaceTool(context, 'dexto_project_service_request', args),
            'service request'
        );
        context.output.result(
            result,
            `Requested ${serviceId}: request id ${result.requestId}, ${result.status}. Read the result with dexto projects tasks service-result ${project} ${task} ${result.requestId}.`
        );
    },
};

const serviceResult: Command = {
    path: ['projects', 'tasks', 'service-result'],
    arguments: '<project> <task> <request_id>',
    summary:
        "Show where an App service request on a Project's task stands: pending, blocked with its reason, or result_ready with the saved record and its content.",
    examples: ['dexto projects tasks service-result "$PROJECT_ID" "$TASK_ID" "$REQUEST_ID" --json'],
    jsonOutput: {
        description:
            'The request and its `status`. `blocked` has a `reason`; `result_ready` has the saved record `ref`, its `appId`, `installId`, `value` and `text`, which are untrusted App content.',
        schema: z.toJSONSchema(ServiceOutcomeSchema),
    },
    async run(context, input) {
        const project = projectArgument(input);
        const task = taskId(argument(input, 1, 'task'));
        const id = requestId(argument(input, 2, 'request_id'));
        await requireLoginScopes(context, ['projects:read', 'apps:read']);
        context.output.record(
            parsed(
                ServiceOutcomeSchema,
                await queryWorkspaceTool(context, 'dexto_project_service_review', {
                    project,
                    task,
                    requestId: id,
                }),
                'service result'
            )
        );
    },
};

const file: Command = {
    path: ['projects', 'tasks', 'file'],
    arguments: '<project>',
    summary:
        'File a task on a Project by where your own tools track it (--ref, such as a Linear issue key). The open task with that ref takes the title and description; with none, a task is added to Up next.',
    examples: [
        'dexto projects tasks file "$PROJECT_ID" --ref DEXTO-4375 --title "Ship the bridge" --description "Why and how to verify." --json',
    ],
    jsonOutput: {
        description:
            'The task (id, identifier, title, stage, externalRef) and `created`: false when an open task already had the ref and took the new title and description.',
        schema: z.toJSONSchema(FileResultSchema),
    },
    options: {
        ref: {
            type: 'string',
            valueName: 'REF',
            description:
                'Where your own tools track the task (required); filing the same ref again updates its open task instead of adding one.',
        },
        title: { type: 'string', valueName: 'TEXT', description: 'The task title (required).' },
        description: {
            type: 'string',
            valueName: 'TEXT',
            description: "The task's description.",
        },
        ...DRY_RUN_OPTION,
    },
    async run(context, input) {
        const project = projectArgument(input);
        const externalRef = requiredOption(input, 'ref');
        const title = requiredOption(input, 'title');
        const description = stringOption(input, 'description');
        const args = {
            project,
            externalRef,
            title,
            ...(description === undefined ? {} : { description }),
        };
        if (flag(input, 'dry-run')) return showDryRun(context, 'dexto_project_task_file', args);
        await requireLoginScopes(context, ['projects:write']);
        const result = parsed(
            FileResultSchema,
            await queryWorkspaceTool(context, 'dexto_project_task_file', args),
            'filed task'
        );
        context.output.result(
            result,
            `${result.created ? 'Filed' : 'Updated'} ${result.task.identifier} (${result.task.id}) for ${externalRef}, in ${result.task.stage}.`
        );
    },
};

const close: Command = {
    path: ['projects', 'tasks', 'close'],
    arguments: '<project> <task>',
    summary:
        "Close a Project's open task with a reason: it moves to Cancelled with the reason posted on it, and its open asks leave Needs you. A shipped task is refused.",
    examples: [
        'dexto projects tasks close "$PROJECT_ID" "$TASK_ID" --reason "replaced by TASK-9" --json',
    ],
    jsonOutput: {
        description:
            'The task (id, identifier, title, stage, externalRef); a task already cancelled is returned as it is.',
        schema: z.toJSONSchema(CloseResultSchema),
    },
    options: {
        reason: {
            type: 'string',
            valueName: 'TEXT',
            description:
                'Why it closes, posted on the task, such as "replaced by TASK-9" (required).',
        },
        ...DRY_RUN_OPTION,
    },
    async run(context, input) {
        const project = projectArgument(input);
        const task = taskId(argument(input, 1, 'task'));
        const reason = requiredOption(input, 'reason');
        const args = { project, task, reason };
        if (flag(input, 'dry-run')) return showDryRun(context, 'dexto_project_task_close', args);
        await requireLoginScopes(context, ['projects:write']);
        const result = parsed(
            CloseResultSchema,
            await queryWorkspaceTool(context, 'dexto_project_task_close', args),
            'closed task'
        );
        context.output.result(
            result,
            `Closed ${result.task.identifier} (${result.task.id}): ${result.task.stage}.`
        );
    },
};

export const projectTaskCommands: readonly Command[] = [
    list,
    get,
    ask,
    file,
    close,
    requestService,
    serviceResult,
];
