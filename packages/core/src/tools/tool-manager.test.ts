import { describe, it, expect, beforeEach, vi } from 'vitest';
import { z } from 'zod';
import {
    ToolManager,
    type RecordedToolApproval,
    type ApprovalRequiredPreparedToolCall,
} from './tool-manager.js';
import { defineTool } from './define-tool.js';
import { createApprovalRequest } from '../approval/factory.js';
import { MCPManager } from '../mcp/manager.js';
import { DextoRuntimeError } from '../errors/DextoRuntimeError.js';
import { ToolErrorCode } from './error-codes.js';
import { ToolError } from './errors.js';
import { ErrorScope, ErrorType } from '../errors/types.js';
import { AgentEventBus } from '../events/index.js';
import type { ApprovalManager } from '../approval/manager.js';
import type { AllowedToolsProvider } from './approval/allowed-tools-provider/types.js';
import { ApprovalStatus, ApprovalType } from '../approval/types.js';
import { createMockLogger } from '../logger/v2/test-utils.js';
import { SessionError } from '../session/errors.js';
import { createInMemorySessionToolPreferencesStore } from '../test-utils/session-state-stores.js';
import type { SessionToolPreferences } from './session-tool-preferences-store.js';
import { createAgentRunContext } from '../runtime/run-context.js';
import { InMemoryDextoStores } from '../storage/index.js';
import { createToolExecutionId } from '../storage/tool-executions/types.js';
import type { ToolExecutionContext } from './types.js';

function createDeferred<T>() {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

type ToolManagerFactoryArgs =
    ConstructorParameters<typeof ToolManager> extends [
        infer McpManager,
        infer ApprovalManager,
        infer AllowedToolsProvider,
        infer ApprovalMode,
        infer AgentEventBus,
        infer ToolPolicies,
        infer Tools,
        infer Logger,
        infer _SessionToolPreferencesStore,
        infer _ToolExecutionStore,
    ]
        ? [
              McpManager,
              ApprovalManager,
              AllowedToolsProvider,
              ApprovalMode,
              AgentEventBus,
              ToolPolicies,
              Tools,
              Logger,
          ]
        : never;

function createToolManager(...args: ToolManagerFactoryArgs): ToolManager {
    const logger = args[7];
    const toolManager = new ToolManager(
        ...args,
        createInMemorySessionToolPreferencesStore(logger),
        new InMemoryDextoStores().getStore('toolExecutions')
    );
    toolManager.setToolExecutionContextFactory((baseContext) => baseContext);
    return toolManager;
}

function createRecordedToolApproval(
    prepared: ApprovalRequiredPreparedToolCall,
    approvalId: string
): RecordedToolApproval {
    return {
        prepared,
        request: createApprovalRequest(prepared.requestDetails, approvalId),
    };
}

// Mock logger
vi.mock('../logger/index.js', () => ({
    logger: {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
    },
}));

describe('ToolManager - Unit Tests (Pure Logic)', () => {
    let mockMcpManager: MCPManager;
    let mockApprovalManager: ApprovalManager;
    let mockAllowedToolsProvider: AllowedToolsProvider;
    let mockAgentEventBus: AgentEventBus;
    const mockLogger = createMockLogger();

    beforeEach(() => {
        mockMcpManager = {
            getAllTools: vi.fn(),
            getToolDescriptor: vi.fn().mockImplementation((toolName: string) => ({
                name: toolName,
                description: `MCP tool ${toolName}`,
                identity: {
                    type: 'mcp',
                    connectionId: 'test-connection',
                    toolName,
                },
                inputSchema: { type: 'object', additionalProperties: true },
            })),
            validateToolInput: vi.fn().mockImplementation((_toolName, input) => input),
            executeTool: vi.fn(),
            getToolClient: vi.fn(),
            refresh: vi.fn().mockResolvedValue(undefined),
        } as any;

        mockApprovalManager = {
            requestApproval: vi.fn().mockResolvedValue({
                approvalId: 'test-custom-approval-id',
                status: ApprovalStatus.APPROVED,
                data: {},
            }),
            requestToolApproval: vi.fn().mockResolvedValue({
                approvalId: 'test-approval-id',
                status: ApprovalStatus.APPROVED,
                data: { rememberChoice: false },
            }),
            recordApprovalRequest: vi.fn().mockImplementation(async (details) => ({
                approvalId: 'recorded-approval-id',
                timestamp: new Date('2026-05-11T00:00:00.000Z'),
                ...details,
            })),
            recordApprovalResponse: vi.fn().mockResolvedValue({
                approvalId: 'recorded-approval-id',
                status: ApprovalStatus.APPROVED,
                data: { rememberChoice: false },
            }),
            recordApprovalResponseRecord: vi.fn().mockImplementation(async (decision) => ({
                status: 'created',
                response: {
                    approvalId: decision.approvalId,
                    status: decision.status,
                    ...(decision.reason !== undefined ? { reason: decision.reason } : {}),
                    ...(decision.message !== undefined ? { message: decision.message } : {}),
                    ...(decision.timeoutMs !== undefined ? { timeoutMs: decision.timeoutMs } : {}),
                    ...(decision.data !== undefined ? { data: decision.data } : {}),
                },
            })),
            requestApprovalDecision: vi.fn().mockImplementation(async (request) => {
                const response = await mockApprovalManager.requestToolApproval({
                    ...request.metadata,
                    ...(request.sessionId !== undefined ? { sessionId: request.sessionId } : {}),
                    ...(request.hostRuntime !== undefined
                        ? { hostRuntime: request.hostRuntime }
                        : {}),
                });
                return {
                    ...response,
                    approvalId: request.approvalId,
                };
            }),
            addApprovedKey: vi.fn().mockResolvedValue(undefined),
            isApprovalKeySessionApproved: vi.fn().mockReturnValue(false),
            isApprovalKeyApproved: vi.fn().mockReturnValue(false),
            getApprovedKeys: vi.fn().mockReturnValue(new Map()),
            autoApprovePendingRequests: vi.fn().mockReturnValue(0),
            getPendingApprovals: vi.fn().mockReturnValue([]),
            cancelApproval: vi.fn(),
            cancelAllApprovals: vi.fn(),
        } as any;

        mockAllowedToolsProvider = {
            isToolAllowed: vi.fn().mockResolvedValue(false),
            allowTool: vi.fn().mockResolvedValue(undefined),
            disallowTool: vi.fn().mockResolvedValue(undefined),
        } as any;

        mockAgentEventBus = {
            on: vi.fn(),
            emit: vi.fn(),
            off: vi.fn(),
            once: vi.fn(),
            removeAllListeners: vi.fn(),
        } as any;

        vi.clearAllMocks();
    });

    describe('Core Tools', () => {
        function createCoreToolManager() {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );
            toolManager.registerCoreTools([
                defineTool({
                    id: 'tool_output_read',
                    description: 'Core read tool',
                    inputSchema: z.object({}).strict(),
                    execute: async () => 'core',
                }),
            ]);
            return toolManager;
        }

        it('keeps core tools when the host replaces its tools', async () => {
            const toolManager = createCoreToolManager();

            toolManager.setTools([
                defineTool({
                    id: 'tool_output_read',
                    description: 'Host tool with a core id',
                    inputSchema: z.object({}).strict(),
                    execute: async () => 'host',
                }),
            ]);

            const tools = await toolManager.getAllTools();
            expect(tools['tool_output_read']?.description).toBe('Core read tool');
        });

        it('keeps core tools when a session disables them', async () => {
            const toolManager = createCoreToolManager();
            await toolManager.setSessionDisabledTools('session-1', ['tool_output_read']);

            const filtered = toolManager.filterToolsForSession(
                await toolManager.getAllTools(),
                'session-1'
            );

            expect(Object.keys(filtered)).toContain('tool_output_read');
        });
    });

    describe('Tool Source Detection Logic', () => {
        it('should correctly identify MCP tools', () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            expect(toolManager.getToolSource('mcp--file_read')).toBe('mcp');
            expect(toolManager.getToolSource('mcp--web_search')).toBe('mcp');
        });

        it('should correctly identify local tools', () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    {
                        id: 'search_history',
                        description: 'Search history',
                        inputSchema: z.object({}).strict(),
                        execute: vi.fn(),
                    },
                    {
                        id: 'config_manager',
                        description: 'Config manager',
                        inputSchema: z.object({}).strict(),
                        execute: vi.fn(),
                    },
                ] as any,
                mockLogger
            );

            expect(toolManager.getToolSource('search_history')).toBe('local');
            expect(toolManager.getToolSource('config_manager')).toBe('local');
        });

        it('should identify unknown tools', () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            expect(toolManager.getToolSource('invalid_tool')).toBe('unknown');
            expect(toolManager.getToolSource('file_read')).toBe('unknown'); // No prefix
            expect(toolManager.getToolSource('')).toBe('unknown'); // Empty
        });

        it('should handle edge cases with empty tool names', () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            expect(toolManager.getToolSource('mcp--')).toBe('unknown'); // Prefix but no name
        });
    });

    describe('Tool Execution Preparation', () => {
        it('prepares a local tool as ready without executing it in auto-approve mode', async () => {
            const execute = vi.fn().mockResolvedValue('should not run');
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'typed',
                        description: 'Typed tool',
                        inputSchema: z.object({ count: z.number() }).strict(),
                        execute,
                    }),
                ],
                mockLogger
            );

            const prepared = await toolManager.prepareToolCall({
                toolName: 'typed',
                input: { count: 5 },
                toolCallId: 'call-1',
                sessionId: 'session-1',
            });

            expect(prepared).toEqual(
                expect.objectContaining({
                    kind: 'ready',
                    because: 'full-access-mode',
                    call: expect.objectContaining({
                        toolName: 'typed',
                        toolCallId: 'call-1',
                        input: { count: 5 },
                        identity: { type: 'local', toolId: 'typed' },
                    }),
                })
            );
            expect(execute).not.toHaveBeenCalled();
            expect(mockApprovalManager.requestToolApproval).not.toHaveBeenCalled();
        });

        it.each([
            { allowed: 'always-allow', alwaysAllow: ['typed'], providerAllows: false },
            { allowed: 'allowed-tools', alwaysAllow: [], providerAllows: true },
            // Both allow the call: the static list is checked first, so it is the one named.
            { allowed: 'always-allow', alwaysAllow: ['typed'], providerAllows: true },
        ] as const)(
            'names the explicit allow ($allowed) that lets a manual-mode call run',
            async ({ allowed, alwaysAllow, providerAllows }) => {
                const toolManager = createToolManager(
                    mockMcpManager,
                    mockApprovalManager,
                    {
                        ...mockAllowedToolsProvider,
                        isToolAllowed: vi.fn().mockResolvedValue(providerAllows),
                    },
                    'asks-you',
                    mockAgentEventBus,
                    { alwaysAllow: [...alwaysAllow] },
                    [
                        defineTool({
                            id: 'typed',
                            description: 'Typed tool',
                            inputSchema: z.object({ count: z.number() }).strict(),
                            needsApproval: true,
                            execute: vi.fn(),
                        }),
                    ],
                    mockLogger
                );

                await expect(
                    toolManager.prepareToolCall({
                        toolName: 'typed',
                        input: { count: 5 },
                        toolCallId: 'call-1',
                        sessionId: 'session-1',
                    })
                ).resolves.toEqual(expect.objectContaining({ kind: 'ready', because: allowed }));
            }
        );

        it('prepares a local tool as approval-required in manual mode without requesting approval', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute: vi.fn(),
                    }),
                ],
                mockLogger
            );

            const prepared = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'src/app.ts' },
                toolCallId: 'call-2',
                sessionId: 'session-1',
            });

            expect(prepared).toEqual(
                expect.objectContaining({
                    kind: 'approval-required',
                    call: expect.objectContaining({
                        toolName: 'write_file',
                        input: { path: 'src/app.ts' },
                    }),
                    requestDetails: expect.objectContaining({
                        type: ApprovalType.TOOL_APPROVAL,
                        sessionId: 'session-1',
                        metadata: expect.objectContaining({
                            toolName: 'write_file',
                            toolIdentity: { type: 'local', toolId: 'write_file' },
                            toolCallId: 'call-2',
                            args: { path: 'src/app.ts' },
                        }),
                    }),
                })
            );
            expect(mockApprovalManager.requestToolApproval).not.toHaveBeenCalled();
        });

        it('uses the run context session for approval preparation', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute: vi.fn(),
                    }),
                ],
                mockLogger
            );

            const prepared = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'src/app.ts' },
                toolCallId: 'call-run-context',
                runContext: createAgentRunContext({ sessionId: 'run-session' }),
            });

            expect(prepared.kind).toBe('approval-required');
            if (prepared.kind !== 'approval-required') {
                throw new Error('Expected approval-required prepared call');
            }
            expect(prepared.requestDetails.sessionId).toBe('run-session');
            expect(mockAllowedToolsProvider.isToolAllowed).toHaveBeenCalledWith(
                'write_file',
                'run-session'
            );
        });

        it('keeps an unlisted tool out of the model tool set while a host still prepares it with its approval', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            mockMcpManager.getToolDescriptors = vi.fn().mockReturnValue([]);
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'listed_tool',
                        description: 'Listed tool',
                        inputSchema: z.object({}).strict(),
                        execute: vi.fn(),
                    }),
                    defineTool({
                        id: 'save_note',
                        description: 'Saves a note',
                        inputSchema: z.object({ text: z.string() }).strict(),
                        modelListing: 'unlisted',
                        execute: vi.fn(),
                    }),
                ],
                mockLogger
            );

            expect(Object.keys(await toolManager.getAllTools())).toEqual(['listed_tool']);
            expect((await toolManager.getToolDescriptors()).map((tool) => tool.name)).toEqual([
                'listed_tool',
                'save_note',
            ]);
            expect(toolManager.isListedForModel('listed_tool')).toBe(true);
            expect(toolManager.isListedForModel('save_note')).toBe(false);

            const prepared = await toolManager.prepareToolCall({
                toolName: 'save_note',
                input: { text: 'hello' },
                toolCallId: 'call-unlisted',
                sessionId: 'session-1',
            });
            expect(prepared.kind).toBe('approval-required');
        });

        it('prepares invalid local input as a model-visible invalid-input result', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'typed',
                        description: 'Typed tool',
                        inputSchema: z.object({ count: z.number() }).strict(),
                        execute: vi.fn(),
                    }),
                ],
                mockLogger
            );

            const prepared = await toolManager.prepareToolCall({
                toolName: 'typed',
                input: { count: 'wrong' },
                toolCallId: 'call-3',
                sessionId: 'session-1',
            });

            expect(prepared.kind).toBe('terminal');
            if (prepared.kind !== 'terminal') {
                throw new Error('Expected invalid-input prepared');
            }
            expect(prepared.reason).toBe('invalid-input');
            expect(prepared.modelVisibleResult.result).toEqual(
                expect.objectContaining({
                    error: expect.stringContaining('Invalid arguments'),
                })
            );
            expect(mockApprovalManager.requestToolApproval).not.toHaveBeenCalled();
        });

        it('prepares unknown tools as model-visible unknown-tool results', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const prepared = await toolManager.prepareToolCall({
                toolName: 'missing',
                input: {},
                toolCallId: 'call-4',
            });

            expect(prepared.kind).toBe('terminal');
            if (prepared.kind !== 'terminal') {
                throw new Error('Expected unknown-tool prepared');
            }
            expect(prepared.reason).toBe('unknown-tool');
            expect(prepared.modelVisibleResult.result).toEqual(
                expect.objectContaining({
                    error: expect.stringContaining("Tool 'missing' not found"),
                })
            );
            expect(mockMcpManager.executeTool).not.toHaveBeenCalled();
            expect(mockApprovalManager.requestToolApproval).not.toHaveBeenCalled();
        });

        it('prepares discovered MCP tools without executing them', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({
                read_file: {
                    name: 'read_file',
                    description: 'Read file',
                    parameters: {
                        type: 'object',
                        properties: { path: { type: 'string' } },
                        required: ['path'],
                        additionalProperties: false,
                    },
                },
            });
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const prepared = await toolManager.prepareToolCall({
                toolName: 'mcp--read_file',
                input: { path: '/tmp/file.txt' },
                toolCallId: 'call-5',
                sessionId: 'session-1',
            });

            expect(prepared).toEqual(
                expect.objectContaining({
                    kind: 'ready',
                    call: expect.objectContaining({
                        toolName: 'mcp--read_file',
                        identity: {
                            type: 'mcp',
                            connectionId: 'test-connection',
                            toolName: 'read_file',
                        },
                        input: { path: '/tmp/file.txt' },
                    }),
                })
            );
            expect(mockMcpManager.executeTool).not.toHaveBeenCalled();
            expect(mockApprovalManager.requestToolApproval).not.toHaveBeenCalled();
        });

        it('prepares invalid MCP input as a model-visible invalid-input result', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({
                read_file: {
                    name: 'read_file',
                    description: 'Read file',
                    parameters: {
                        type: 'object',
                        properties: { path: { type: 'string' } },
                        required: ['path'],
                        additionalProperties: false,
                    },
                },
            });
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );
            mockMcpManager.validateToolInput = vi.fn(() => {
                throw new Error("MCP tool 'read_file' received invalid arguments: /path: type");
            });

            const prepared = await toolManager.prepareToolCall({
                toolName: 'mcp--read_file',
                input: { path: 42 },
                toolCallId: 'call-mcp-validation-characterization',
            });

            expect(prepared.kind).toBe('terminal');
            if (prepared.kind !== 'terminal') {
                throw new Error('Expected invalid-input prepared');
            }
            expect(prepared.reason).toBe('invalid-input');
            expect(prepared.modelVisibleResult.result).toEqual(
                expect.objectContaining({
                    error: expect.stringContaining('received invalid arguments'),
                })
            );
            expect(mockMcpManager.executeTool).not.toHaveBeenCalled();
        });

        it('records a prepared approval request with stable turn identity', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute: vi.fn(),
                    }),
                ],
                mockLogger
            );
            const prepared = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'src/app.ts' },
                toolCallId: 'call-record',
                sessionId: 'session-1',
            });

            expect(prepared.kind).toBe('approval-required');
            if (prepared.kind !== 'approval-required') {
                throw new Error('Expected approval-required prepared call');
            }

            await expect(
                toolManager.recordApprovalRequest(prepared, {
                    runId: 'run-1',
                    turnId: 'turn-1',
                    modelStepId: 'step-1',
                })
            ).resolves.toEqual(
                expect.objectContaining({
                    prepared,
                    request: expect.objectContaining({
                        approvalId: 'recorded-approval-id',
                        type: ApprovalType.TOOL_APPROVAL,
                        sessionId: 'session-1',
                    }),
                })
            );
            expect(mockApprovalManager.recordApprovalRequest).toHaveBeenCalledWith(
                prepared.requestDetails,
                {
                    runId: 'run-1',
                    turnId: 'turn-1',
                    modelStepId: 'step-1',
                    toolCallId: 'call-record',
                }
            );
            expect(mockApprovalManager.requestToolApproval).not.toHaveBeenCalled();
        });

        it('applies an approved recorded decision and returns a ready tool call', async () => {
            const execute = vi.fn();
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger
            );
            const prepared = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'src/app.ts' },
                toolCallId: 'call-apply',
                sessionId: 'session-1',
            });
            if (prepared.kind !== 'approval-required') {
                throw new Error('Expected approval-required prepared call');
            }
            mockApprovalManager.recordApprovalResponseRecord = vi.fn().mockResolvedValue({
                status: 'created',
                response: {
                    approvalId: '00000000-0000-4000-8000-000000000001',
                    sessionId: 'session-1',
                    status: ApprovalStatus.APPROVED,
                    data: { rememberChoice: true },
                },
            });
            const recorded = createRecordedToolApproval(
                prepared,
                '00000000-0000-4000-8000-000000000001'
            );

            await expect(
                toolManager.applyApprovalDecision(recorded, {
                    approvalId: '00000000-0000-4000-8000-000000000001',
                    status: ApprovalStatus.APPROVED,
                    data: { rememberChoice: true },
                })
            ).resolves.toEqual({
                kind: 'ready',
                call: {
                    ...prepared.call,
                    approval: {
                        requireApproval: true,
                        approvalStatus: 'approved',
                    },
                },
                response: expect.objectContaining({
                    approvalId: '00000000-0000-4000-8000-000000000001',
                    status: ApprovalStatus.APPROVED,
                }),
            });
            expect(mockAllowedToolsProvider.allowTool).toHaveBeenCalledWith(
                'write_file',
                'session-1'
            );
            expect(mockApprovalManager.recordApprovalResponseRecord).toHaveBeenCalledWith(
                {
                    approvalId: '00000000-0000-4000-8000-000000000001',
                    status: ApprovalStatus.APPROVED,
                    data: { rememberChoice: true },
                },
                recorded.request
            );
            expect(execute).not.toHaveBeenCalled();
        });

        it('applies a denied recorded decision as one model-visible terminal result', async () => {
            const execute = vi.fn();
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger
            );
            const prepared = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'src/app.ts' },
                toolCallId: 'call-denied-decision',
                sessionId: 'session-1',
            });
            if (prepared.kind !== 'approval-required') {
                throw new Error('Expected approval-required prepared call');
            }
            mockApprovalManager.recordApprovalResponseRecord = vi.fn().mockResolvedValue({
                status: 'created',
                response: {
                    approvalId: '00000000-0000-4000-8000-000000000002',
                    sessionId: 'session-1',
                    status: ApprovalStatus.DENIED,
                    reason: 'user_denied',
                    message: 'No writes right now',
                },
            });
            const recorded = createRecordedToolApproval(
                prepared,
                '00000000-0000-4000-8000-000000000002'
            );

            await expect(
                toolManager.applyApprovalDecision(recorded, {
                    approvalId: '00000000-0000-4000-8000-000000000002',
                    status: ApprovalStatus.DENIED,
                    reason: 'user_denied',
                    message: 'No writes right now',
                })
            ).resolves.toEqual({
                kind: 'terminal',
                modelVisibleResult: expect.objectContaining({
                    requireApproval: true,
                    approvalStatus: 'rejected',
                    result: expect.objectContaining({
                        error: expect.stringContaining('No writes right now'),
                    }),
                }),
                response: expect.objectContaining({
                    approvalId: '00000000-0000-4000-8000-000000000002',
                    status: ApprovalStatus.DENIED,
                }),
            });
            expect(execute).not.toHaveBeenCalled();
            expect(mockAllowedToolsProvider.allowTool).not.toHaveBeenCalled();
        });

        it('applies a timed-out recorded decision as one model-visible terminal result', async () => {
            const execute = vi.fn();
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger
            );
            const prepared = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'src/app.ts' },
                toolCallId: 'call-timeout-decision',
                sessionId: 'session-1',
            });
            if (prepared.kind !== 'approval-required') {
                throw new Error('Expected approval-required prepared call');
            }
            mockApprovalManager.recordApprovalResponseRecord = vi.fn().mockResolvedValue({
                status: 'created',
                response: {
                    approvalId: '00000000-0000-4000-8000-000000000003',
                    sessionId: 'session-1',
                    status: ApprovalStatus.CANCELLED,
                    reason: 'timeout',
                    timeoutMs: 120000,
                },
            });
            const recorded = createRecordedToolApproval(
                prepared,
                '00000000-0000-4000-8000-000000000003'
            );

            await expect(
                toolManager.applyApprovalDecision(recorded, {
                    approvalId: '00000000-0000-4000-8000-000000000003',
                    status: ApprovalStatus.CANCELLED,
                    reason: 'timeout',
                    timeoutMs: 120000,
                })
            ).resolves.toEqual({
                kind: 'terminal',
                modelVisibleResult: expect.objectContaining({
                    requireApproval: true,
                    approvalStatus: 'rejected',
                    result: {
                        error: "Tool 'write_file' was not executed because approval timed out after 120000ms.",
                    },
                }),
                response: expect.objectContaining({
                    approvalId: '00000000-0000-4000-8000-000000000003',
                    status: ApprovalStatus.CANCELLED,
                }),
            });
            expect(execute).not.toHaveBeenCalled();
            expect(mockAllowedToolsProvider.allowTool).not.toHaveBeenCalled();
        });

        it('shows the host message with a timed-out recorded decision', async () => {
            const execute = vi.fn();
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger
            );
            const prepared = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'src/app.ts' },
                toolCallId: 'call-timeout-decision',
                sessionId: 'session-1',
            });
            if (prepared.kind !== 'approval-required') {
                throw new Error('Expected approval-required prepared call');
            }
            mockApprovalManager.recordApprovalResponseRecord = vi.fn().mockResolvedValue({
                status: 'created',
                response: {
                    approvalId: '00000000-0000-4000-8000-000000000003',
                    sessionId: 'session-1',
                    status: ApprovalStatus.CANCELLED,
                    reason: 'timeout',
                    timeoutMs: 120000,
                    message: 'End this turn now',
                },
            });
            const recorded = createRecordedToolApproval(
                prepared,
                '00000000-0000-4000-8000-000000000003'
            );

            await expect(
                toolManager.applyApprovalDecision(recorded, {
                    approvalId: '00000000-0000-4000-8000-000000000003',
                    status: ApprovalStatus.CANCELLED,
                    reason: 'timeout',
                    timeoutMs: 120000,
                    message: 'End this turn now',
                })
            ).resolves.toEqual({
                kind: 'terminal',
                modelVisibleResult: expect.objectContaining({
                    requireApproval: true,
                    approvalStatus: 'rejected',
                    result: {
                        error: "Tool 'write_file' was not executed because approval timed out after 120000ms: End this turn now.",
                    },
                }),
                response: expect.objectContaining({
                    approvalId: '00000000-0000-4000-8000-000000000003',
                    status: ApprovalStatus.CANCELLED,
                }),
            });
            expect(execute).not.toHaveBeenCalled();
            expect(mockAllowedToolsProvider.allowTool).not.toHaveBeenCalled();
        });

        it.each([
            ['with the host message', 'End this turn now', '. End this turn now'],
            ['without a host message', undefined, ''],
        ])('reports a direct call timeout %s', async (_case, message, shown) => {
            const execute = vi.fn();
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger
            );
            const response = {
                approvalId: 'recorded-approval-id',
                sessionId: 'session-1',
                status: ApprovalStatus.CANCELLED,
                reason: 'timeout',
                timeoutMs: 120000,
                ...(message === undefined ? {} : { message }),
            };
            mockApprovalManager.requestApprovalDecision = vi.fn().mockResolvedValue(response);
            mockApprovalManager.recordApprovalResponseRecord = vi
                .fn()
                .mockResolvedValue({ status: 'created', response });

            await expect(
                toolManager.executeTool('write_file', { path: 'src/app.ts' }, 'call-timeout', {
                    sessionId: 'session-1',
                })
            ).rejects.toMatchObject({
                code: ToolErrorCode.EXECUTION_TIMEOUT,
                message: `Tool 'write_file' execution timed out after 120000ms${shown}`,
            });
            expect(execute).not.toHaveBeenCalled();
        });

        it('applies a cancelled recorded decision as one model-visible terminal result', async () => {
            const execute = vi.fn();
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger
            );
            const prepared = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'src/app.ts' },
                toolCallId: 'call-cancelled-decision',
                sessionId: 'session-1',
            });
            if (prepared.kind !== 'approval-required') {
                throw new Error('Expected approval-required prepared call');
            }
            mockApprovalManager.recordApprovalResponseRecord = vi.fn().mockResolvedValue({
                status: 'created',
                response: {
                    approvalId: '00000000-0000-4000-8000-000000000008',
                    sessionId: 'session-1',
                    status: ApprovalStatus.CANCELLED,
                    reason: 'user_cancelled',
                    message: 'Stopped by user',
                },
            });
            const recorded = createRecordedToolApproval(
                prepared,
                '00000000-0000-4000-8000-000000000008'
            );

            await expect(
                toolManager.applyApprovalDecision(recorded, {
                    approvalId: '00000000-0000-4000-8000-000000000008',
                    status: ApprovalStatus.CANCELLED,
                    reason: 'user_cancelled',
                    message: 'Stopped by user',
                })
            ).resolves.toEqual({
                kind: 'terminal',
                modelVisibleResult: expect.objectContaining({
                    requireApproval: true,
                    approvalStatus: 'rejected',
                    result: {
                        error: "Tool 'write_file' was not executed because approval was cancelled: Stopped by user.",
                    },
                }),
                response: expect.objectContaining({
                    approvalId: '00000000-0000-4000-8000-000000000008',
                    status: ApprovalStatus.CANCELLED,
                }),
            });
            expect(execute).not.toHaveBeenCalled();
            expect(mockAllowedToolsProvider.allowTool).not.toHaveBeenCalled();
        });

        it('rejects applying an approval response to a different prepared tool call', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute: vi.fn(),
                    }),
                ],
                mockLogger
            );
            const prepared = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'src/app.ts' },
                toolCallId: 'call-mismatch',
                sessionId: 'session-1',
            });
            if (prepared.kind !== 'approval-required') {
                throw new Error('Expected approval-required prepared call');
            }
            mockApprovalManager.recordApprovalResponseRecord = vi.fn().mockResolvedValue({
                status: 'created',
                response: {
                    approvalId: '00000000-0000-4000-8000-000000000004',
                    sessionId: 'session-1',
                    status: ApprovalStatus.APPROVED,
                },
            });

            await expect(
                toolManager.applyApprovalDecision(
                    {
                        prepared,
                        request: createApprovalRequest(
                            {
                                type: ApprovalType.TOOL_APPROVAL,
                                sessionId: 'session-1',
                                metadata: {
                                    toolName: 'write_file',
                                    toolCallId: 'other-call',
                                    args: { path: 'other.ts' },
                                },
                            },
                            '00000000-0000-4000-8000-000000000004'
                        ),
                    },
                    {
                        approvalId: '00000000-0000-4000-8000-000000000004',
                        status: ApprovalStatus.APPROVED,
                    }
                )
            ).rejects.toThrow(/Recorded approval request does not match/);
            expect(mockApprovalManager.recordApprovalResponseRecord).not.toHaveBeenCalled();
        });

        it('rejects applying a decision for a different approval before recording it', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute: vi.fn(),
                    }),
                ],
                mockLogger
            );
            const prepared = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'src/app.ts' },
                toolCallId: 'call-decision-mismatch',
                sessionId: 'session-1',
            });
            if (prepared.kind !== 'approval-required') {
                throw new Error('Expected approval-required prepared call');
            }
            const recorded = createRecordedToolApproval(
                prepared,
                '00000000-0000-4000-8000-000000000005'
            );

            await expect(
                toolManager.applyApprovalDecision(recorded, {
                    approvalId: '00000000-0000-4000-8000-000000000006',
                    status: ApprovalStatus.APPROVED,
                })
            ).rejects.toThrow(/Approval decision does not match/);
            expect(mockApprovalManager.recordApprovalResponseRecord).not.toHaveBeenCalled();
        });

        it('rejects mismatched approval granted-effects requests before recording a decision', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute: vi.fn(),
                    }),
                ],
                mockLogger
            );
            const prepared = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'src/app.ts' },
                toolCallId: 'call-granted-mismatch',
                sessionId: 'session-1',
            });
            if (prepared.kind !== 'approval-required') {
                throw new Error('Expected approval-required prepared call');
            }
            const mismatchedPreparation = {
                ...prepared,
                onGrantedRequestDetails: {
                    type: ApprovalType.CUSTOM,
                    sessionId: 'session-1',
                    metadata: { reason: 'mismatch' },
                },
            };

            await expect(
                toolManager.applyApprovalDecision(
                    {
                        prepared: mismatchedPreparation,
                        request: createApprovalRequest(
                            mismatchedPreparation.requestDetails,
                            '00000000-0000-4000-8000-000000000007'
                        ),
                    },
                    {
                        approvalId: '00000000-0000-4000-8000-000000000007',
                        status: ApprovalStatus.APPROVED,
                    }
                )
            ).rejects.toThrow(/granted-effects request does not match/);
            expect(mockApprovalManager.recordApprovalResponseRecord).not.toHaveBeenCalled();
        });

        it('applies approved replayed decisions because execution idempotency owns dedupe', async () => {
            const execute = vi.fn();
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger
            );
            const prepared = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'src/app.ts' },
                toolCallId: 'call-replayed-decision',
                sessionId: 'session-1',
            });
            if (prepared.kind !== 'approval-required') {
                throw new Error('Expected approval-required prepared call');
            }
            mockApprovalManager.recordApprovalResponseRecord = vi.fn().mockResolvedValue({
                status: 'replayed',
                response: {
                    approvalId: '00000000-0000-4000-8000-000000000007',
                    sessionId: 'session-1',
                    status: ApprovalStatus.APPROVED,
                    data: { rememberChoice: true },
                },
            });
            const recorded = createRecordedToolApproval(
                prepared,
                '00000000-0000-4000-8000-000000000007'
            );

            await expect(
                toolManager.applyApprovalDecision(recorded, {
                    approvalId: '00000000-0000-4000-8000-000000000007',
                    status: ApprovalStatus.APPROVED,
                    data: { rememberChoice: true },
                })
            ).resolves.toEqual({
                kind: 'ready',
                call: {
                    ...prepared.call,
                    approval: {
                        requireApproval: true,
                        approvalStatus: 'approved',
                    },
                },
                response: expect.objectContaining({
                    approvalId: '00000000-0000-4000-8000-000000000007',
                    status: ApprovalStatus.APPROVED,
                }),
            });
            expect(mockAllowedToolsProvider.allowTool).toHaveBeenCalledWith(
                'write_file',
                'session-1'
            );
            expect(execute).not.toHaveBeenCalled();
        });

        it('executes a prepared local tool call without re-validating or requesting approval', async () => {
            const inputSchema = z.object({ count: z.coerce.number() }).strict();
            const safeParse = vi.spyOn(inputSchema, 'safeParse');
            const execute = vi.fn().mockResolvedValue({ ok: true });
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'typed',
                        description: 'Typed tool',
                        inputSchema,
                        execute,
                    }),
                ],
                mockLogger
            );
            const prepared = await toolManager.prepareToolCall({
                toolName: 'typed',
                input: { count: '5' },
                toolCallId: 'call-prepared-local',
                sessionId: 'session-1',
            });
            if (prepared.kind !== 'ready') {
                throw new Error('Expected ready prepared call');
            }

            await expect(toolManager.executePreparedToolCall(prepared.call)).resolves.toEqual(
                expect.objectContaining({
                    result: { ok: true },
                    presentationSnapshot: expect.objectContaining({
                        header: expect.objectContaining({
                            title: 'Typed',
                        }),
                    }),
                })
            );
            expect(safeParse).toHaveBeenCalledTimes(1);
            expect(mockApprovalManager.requestToolApproval).not.toHaveBeenCalled();
            expect(mockApprovalManager.requestApproval).not.toHaveBeenCalled();
            expect(mockApprovalManager.recordApprovalRequest).not.toHaveBeenCalled();
            expect(mockApprovalManager.recordApprovalResponseRecord).not.toHaveBeenCalled();
            expect(execute).toHaveBeenCalledWith(
                { count: 5 },
                expect.objectContaining({ toolCallId: 'call-prepared-local' })
            );
        });

        it('executes a prepared MCP tool call through the normalized MCP name', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({
                'filesystem--read_file': {
                    description: 'Read file',
                    parameters: {
                        type: 'object',
                        properties: { path: { type: 'string' } },
                        required: ['path'],
                    },
                },
            });
            mockMcpManager.executeTool = vi.fn().mockResolvedValue({ content: 'hello' });
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );
            const prepared = await toolManager.prepareToolCall({
                toolName: 'mcp--filesystem--read_file',
                input: { path: '/tmp/file.txt' },
                toolCallId: 'call-prepared-mcp',
                sessionId: 'session-1',
            });
            if (prepared.kind !== 'ready') {
                throw new Error('Expected ready prepared call');
            }

            await expect(
                toolManager.executePreparedToolCall(prepared.call, { sessionId: 'session-1' })
            ).resolves.toEqual(
                expect.objectContaining({
                    result: { content: 'hello' },
                })
            );
            expect(mockApprovalManager.requestToolApproval).not.toHaveBeenCalled();
            expect(mockMcpManager.executeTool).toHaveBeenCalledWith(
                'filesystem--read_file',
                { path: '/tmp/file.txt' },
                'session-1'
            );
        });

        it('preserves approved approval metadata in prepared execution results', async () => {
            const execute = vi.fn().mockResolvedValue('written');
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger
            );
            const prepared = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'src/app.ts' },
                toolCallId: 'call-prepared-approved',
                sessionId: 'session-1',
            });
            if (prepared.kind !== 'approval-required') {
                throw new Error('Expected approval-required prepared call');
            }
            mockApprovalManager.recordApprovalResponseRecord = vi.fn().mockResolvedValue({
                status: 'created',
                response: {
                    approvalId: '00000000-0000-4000-8000-000000000009',
                    sessionId: 'session-1',
                    status: ApprovalStatus.APPROVED,
                },
            });
            const recorded = createRecordedToolApproval(
                prepared,
                '00000000-0000-4000-8000-000000000009'
            );
            const application = await toolManager.applyApprovalDecision(recorded, {
                approvalId: '00000000-0000-4000-8000-000000000009',
                status: ApprovalStatus.APPROVED,
            });
            if (application.kind !== 'ready') {
                throw new Error('Expected ready approval application');
            }

            await expect(toolManager.executePreparedToolCall(application.call)).resolves.toEqual(
                expect.objectContaining({
                    result: 'written',
                    requireApproval: true,
                    approvalStatus: 'approved',
                })
            );
        });

        it('replays a completed prepared tool execution without running the tool again', async () => {
            const execute = vi.fn().mockResolvedValueOnce('created');
            const toolExecutionStore = new InMemoryDextoStores().getStore('toolExecutions');
            const toolManager = new ToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger,
                createInMemorySessionToolPreferencesStore(mockLogger),
                toolExecutionStore
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);
            const executionIdentity = {
                runId: 'run-1',
                turnId: 'turn-1',
                modelStepId: 'step-1',
                toolCallId: 'call-prepared-replay',
            };
            const prepared = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'src/app.ts' },
                toolCallId: 'call-prepared-replay',
                sessionId: 'session-1',
            });
            if (prepared.kind !== 'ready') {
                throw new Error('Expected ready prepared call');
            }

            const first = await toolManager.executePreparedToolCall(prepared.call, {
                executionIdentity,
            });
            const replayed = await toolManager.executePreparedToolCall(prepared.call, {
                executionIdentity,
            });

            expect(first).toEqual(replayed);
            expect(execute).toHaveBeenCalledTimes(1);
            await expect(
                toolExecutionStore.get({
                    executionId: createToolExecutionId(executionIdentity),
                })
            ).resolves.toEqual(
                expect.objectContaining({
                    status: 'completed',
                    input: { path: 'src/app.ts' },
                    modelOutput: 'created',
                })
            );
        });

        it('provides the durable execution identity to the executing tool', async () => {
            const executionIdentity = {
                runId: 'run-1',
                turnId: 'turn-1',
                modelStepId: 'step-1',
                toolCallId: 'call-prepared-context',
            };
            const execute = vi.fn(
                async (_input: { path: string }, context: ToolExecutionContext) =>
                    context.executionIdentity
            );
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger
            );
            const prepared = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'src/app.ts' },
                toolCallId: executionIdentity.toolCallId,
                sessionId: 'session-1',
            });
            if (prepared.kind !== 'ready') {
                throw new Error('Expected ready prepared call');
            }

            const result = await toolManager.executePreparedToolCall(prepared.call, {
                executionIdentity,
            });

            expect(result.result).toEqual(executionIdentity);
        });

        it('rejects prepared execution replay when the stored input differs', async () => {
            const execute = vi.fn().mockResolvedValue('created');
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger
            );
            const executionIdentity = {
                runId: 'run-1',
                turnId: 'turn-1',
                modelStepId: 'step-1',
                toolCallId: 'call-prepared-mismatch',
            };
            const first = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'src/app.ts' },
                toolCallId: 'call-prepared-mismatch',
                sessionId: 'session-1',
            });
            const second = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'src/other.ts' },
                toolCallId: 'call-prepared-mismatch',
                sessionId: 'session-1',
            });
            if (first.kind !== 'ready' || second.kind !== 'ready') {
                throw new Error('Expected ready prepared calls');
            }

            await toolManager.executePreparedToolCall(first.call, { executionIdentity });

            await expect(
                toolManager.executePreparedToolCall(second.call, { executionIdentity })
            ).rejects.toThrow(/does not match the current tool call/);
        });

        it('returns and replays a model-visible failed result for prepared execution failures', async () => {
            const execute = vi.fn().mockRejectedValueOnce(new Error('disk full'));
            const toolExecutionStore = new InMemoryDextoStores().getStore('toolExecutions');
            const toolManager = new ToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger,
                createInMemorySessionToolPreferencesStore(mockLogger),
                toolExecutionStore
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);
            const executionIdentity = {
                runId: 'run-1',
                turnId: 'turn-1',
                modelStepId: 'step-1',
                toolCallId: 'call-prepared-failed',
            };
            const prepared = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'src/app.ts' },
                toolCallId: 'call-prepared-failed',
                sessionId: 'session-1',
            });
            if (prepared.kind !== 'ready') {
                throw new Error('Expected ready prepared call');
            }

            const first = await toolManager.executePreparedToolCall(prepared.call, {
                executionIdentity,
            });
            const replayed = await toolManager.executePreparedToolCall(prepared.call, {
                executionIdentity,
            });

            expect(first).toEqual({
                result: { error: 'disk full' },
                presentationSnapshot: prepared.call.presentationSnapshot,
            });
            expect(replayed).toEqual(first);
            expect(execute).toHaveBeenCalledTimes(1);
            await expect(
                toolExecutionStore.get({
                    executionId: createToolExecutionId(executionIdentity),
                })
            ).resolves.toEqual(
                expect.objectContaining({
                    status: 'failed',
                    input: { path: 'src/app.ts' },
                    error: 'disk full',
                })
            );
        });

        it('logs a failure thrown by the tool itself as a warning, not an error', async () => {
            const logger = createMockLogger();
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'read_file',
                        description: 'Read file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute: vi
                            .fn()
                            .mockRejectedValue(ToolError.executionFailed('read_file', 'missing')),
                    }),
                ],
                logger
            );
            const prepared = await toolManager.prepareToolCall({
                toolName: 'read_file',
                input: { path: 'missing.txt' },
                toolCallId: 'call-tool-throws',
                sessionId: 'session-1',
            });
            if (prepared.kind !== 'ready') {
                throw new Error('Expected ready prepared call');
            }

            await expect(
                toolManager.executePreparedToolCall(prepared.call, { sessionId: 'session-1' })
            ).resolves.toEqual(expect.objectContaining({ result: { error: expect.any(String) } }));

            expect(logger.error).not.toHaveBeenCalled();
            expect(logger.warn).toHaveBeenCalledWith('Prepared tool execution failed', {
                toolName: 'read_file',
                code: ToolErrorCode.EXECUTION_FAILED,
                durationMs: expect.any(Number),
                sessionId: 'session-1',
            });
        });

        it('logs invalid tool arguments as a warning, not an error', async () => {
            const logger = createMockLogger();
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'typed',
                        description: 'Typed tool',
                        inputSchema: z.object({ count: z.number() }).strict(),
                        execute: vi.fn(),
                    }),
                ],
                logger
            );

            const prepared = await toolManager.prepareToolCall({
                toolName: 'typed',
                input: { count: 'wrong' },
                toolCallId: 'call-invalid-args',
                sessionId: 'session-1',
            });

            expect(prepared.kind).toBe('terminal');
            expect(logger.error).not.toHaveBeenCalled();
            expect(logger.warn).toHaveBeenCalledWith('Invalid arguments for tool', {
                toolName: 'typed',
                code: ToolErrorCode.VALIDATION_FAILED,
            });
        });

        it('logs a failure outside the tool itself as an error', async () => {
            const logger = createMockLogger();
            const execute = vi.fn();
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                logger
            );
            toolManager.setHookSupport(
                {
                    executeHooks: vi.fn().mockImplementation(async (hookName, payload) => {
                        if (hookName === 'beforeToolCall') {
                            throw new Error('hook crashed');
                        }
                        return payload;
                    }),
                } as any,
                {} as any,
                {} as any
            );
            const prepared = await toolManager.prepareToolCall({
                toolName: 'write_file',
                input: { path: 'a.txt' },
                toolCallId: 'call-hook-throws',
                sessionId: 'session-1',
            });
            if (prepared.kind !== 'ready') {
                throw new Error('Expected ready prepared call');
            }

            await toolManager.executePreparedToolCall(prepared.call, { sessionId: 'session-1' });

            expect(execute).not.toHaveBeenCalled();
            expect(logger.warn).not.toHaveBeenCalledWith(
                'Prepared tool execution failed',
                expect.anything()
            );
            expect(logger.error).toHaveBeenCalledWith('Prepared tool execution failed', {
                toolName: 'write_file',
                durationMs: expect.any(Number),
                sessionId: 'session-1',
            });
        });

        it('runs before and after hooks around prepared local execution', async () => {
            const execute = vi.fn().mockResolvedValue('raw-result');
            const hookManager = {
                executeHooks: vi.fn().mockImplementation(async (hookName, payload) => {
                    if (hookName === 'beforeToolCall') {
                        return { ...payload, args: { name: 'hooked' } };
                    }
                    if (hookName === 'afterToolResult') {
                        return { ...payload, result: 'hooked-result' };
                    }
                    return payload;
                }),
            };
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'hello',
                        description: 'Say hello',
                        inputSchema: z.object({ name: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger
            );
            toolManager.setHookSupport(hookManager as any, {} as any, {} as any);
            const prepared = await toolManager.prepareToolCall({
                toolName: 'hello',
                input: { name: 'original' },
                toolCallId: 'call-prepared-hooks',
                sessionId: 'session-1',
            });
            if (prepared.kind !== 'ready') {
                throw new Error('Expected ready prepared call');
            }

            await expect(toolManager.executePreparedToolCall(prepared.call)).resolves.toEqual(
                expect.objectContaining({
                    result: 'hooked-result',
                })
            );
            expect(execute).toHaveBeenCalledWith(
                { name: 'hooked' },
                expect.objectContaining({ toolCallId: 'call-prepared-hooks' })
            );
            expect(hookManager.executeHooks).toHaveBeenCalledWith(
                'beforeToolCall',
                expect.objectContaining({
                    toolName: 'hello',
                    args: { name: 'original' },
                }),
                expect.objectContaining({ toolManager })
            );
            expect(hookManager.executeHooks).toHaveBeenCalledWith(
                'afterToolResult',
                expect.objectContaining({
                    toolName: 'hello',
                    result: 'raw-result',
                    success: true,
                }),
                expect.objectContaining({ toolManager })
            );
        });

        it('records a nested prepared call as canonical child execution without model tool events', async () => {
            const execute = vi.fn().mockResolvedValue({ found: true });
            const toolExecutionStore = new InMemoryDextoStores().getStore('toolExecutions');
            const toolManager = new ToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'lookup',
                        description: 'Lookup a record',
                        inputSchema: z.object({ id: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger,
                createInMemorySessionToolPreferencesStore(mockLogger),
                toolExecutionStore
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);
            const executionIdentity = {
                modelStepId: 'step-1',
                parentToolCallId: 'code-execute-call',
                runId: 'run-1',
                toolCallId: 'code-execute-call:1',
                turnId: 'turn-1',
            };
            const prepared = await toolManager.prepareToolCall({
                input: { id: 'record-1' },
                parentToolCallId: 'code-execute-call',
                sessionId: 'session-1',
                toolCallId: 'code-execute-call:1',
                toolName: 'lookup',
            });
            if (prepared.kind !== 'ready') {
                throw new Error('Expected ready nested call');
            }

            await expect(
                toolManager.executePreparedToolCall(prepared.call, {
                    executionIdentity,
                    sessionId: 'session-1',
                })
            ).resolves.toEqual(
                expect.objectContaining({
                    result: { found: true },
                })
            );

            expect(execute).toHaveBeenCalledWith(
                { id: 'record-1' },
                expect.objectContaining({
                    parentToolCallId: 'code-execute-call',
                    toolCallId: 'code-execute-call:1',
                })
            );
            await expect(
                toolExecutionStore.get({ executionId: createToolExecutionId(executionIdentity) })
            ).resolves.toEqual(
                expect.objectContaining({
                    identity: executionIdentity,
                    modelOutput: { found: true },
                    status: 'completed',
                })
            );
            expect(mockAgentEventBus.emit).toHaveBeenCalledWith(
                'tool:running',
                expect.objectContaining({
                    parentToolCallId: 'code-execute-call',
                    toolCallId: 'code-execute-call:1',
                })
            );
            expect(mockAgentEventBus.emit).not.toHaveBeenCalledWith(
                'llm:tool-call',
                expect.anything()
            );
            expect(mockAgentEventBus.emit).not.toHaveBeenCalledWith(
                'llm:tool-result',
                expect.anything()
            );
        });

        it('carries the owning parent into nested approval metadata', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'update_record',
                        description: 'Update a record',
                        inputSchema: z.object({ id: z.string() }).strict(),
                        execute: vi.fn(),
                    }),
                ],
                mockLogger
            );

            const prepared = await toolManager.prepareToolCall({
                input: { id: 'record-1' },
                parentToolCallId: 'code-execute-call',
                sessionId: 'session-1',
                toolCallId: 'code-execute-call:2',
                toolName: 'update_record',
            });

            expect(prepared).toEqual(
                expect.objectContaining({
                    kind: 'approval-required',
                    requestDetails: expect.objectContaining({
                        metadata: expect.objectContaining({
                            parentToolCallId: 'code-execute-call',
                            toolCallId: 'code-execute-call:2',
                        }),
                    }),
                })
            );
        });

        it('includes session context when a session id is provided', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const context = await toolManager.buildContributorContext({
                sessionId: 'session-123',
            });

            expect(context.session).toEqual({ id: 'session-123' });
        });

        it('preserves session context when contributor overrides add environment data', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            toolManager.setContributorContextFactory(() => ({
                environment: {
                    cwd: '/workspace',
                    platform: 'linux',
                },
            }));

            const context = await toolManager.buildContributorContext({
                sessionId: 'session-456',
            });

            expect(context.session).toEqual({ id: 'session-456' });
            expect(context.environment).toEqual({
                cwd: '/workspace',
                platform: 'linux',
            });
        });

        it('includes session prompt contributors when session manager support is configured', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            toolManager.setHookSupport(
                {} as any,
                {
                    getSessionSystemPromptContributors: vi.fn().mockResolvedValue([
                        {
                            id: 'peer-origin',
                            priority: 0,
                            content: 'Reply to the originating peer.',
                        },
                    ]),
                } as any,
                {} as any
            );

            const context = await toolManager.buildContributorContext({
                sessionId: 'session-789',
            });

            expect(context.session).toEqual({
                id: 'session-789',
                systemPromptContributors: [
                    {
                        id: 'peer-origin',
                        priority: 0,
                        content: 'Reply to the originating peer.',
                    },
                ],
            });
        });

        it('gracefully ignores missing sessions when building contributor context', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            toolManager.setHookSupport(
                {} as any,
                {
                    getSessionSystemPromptContributors: vi
                        .fn()
                        .mockRejectedValue(SessionError.notFound('missing-session')),
                } as any,
                {} as any
            );

            const context = await toolManager.buildContributorContext({
                sessionId: 'missing-session',
            });

            expect(context.session).toEqual({ id: 'missing-session' });
            expect(mockLogger.debug).toHaveBeenCalledWith(
                'Session not found while building contributor context',
                {
                    sessionId: 'missing-session',
                }
            );
        });
    });

    describe('Tool Name Parsing Logic', () => {
        it('should extract actual tool name from MCP prefix', () => {
            const prefixedName = 'mcp--file_read';
            const actualName = prefixedName.substring('mcp--'.length);
            expect(actualName).toBe('file_read');
        });

        it('should handle complex tool names', () => {
            const complexName = 'mcp--complex_tool_name_with_underscores';
            const actualName = complexName.substring('mcp--'.length);
            expect(actualName).toBe('complex_tool_name_with_underscores');
        });
    });

    describe('Tool Validation Logic', () => {
        it('should return not found for unknown tools', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const error = (await toolManager
                .executeTool('invalid_tool', {}, 'test-call-id')
                .catch((e) => e)) as DextoRuntimeError;
            expect(error).toBeInstanceOf(DextoRuntimeError);
            expect(error.code).toBe(ToolErrorCode.TOOL_NOT_FOUND);
            expect(error.scope).toBe(ErrorScope.TOOLS);
            expect(error.type).toBe(ErrorType.NOT_FOUND);
        });

        it('should reject MCP tools with prefix but no name', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const mcpError = (await toolManager
                .executeTool('mcp--', {}, 'test-call-id')
                .catch((e) => e)) as DextoRuntimeError;
            expect(mcpError).toBeInstanceOf(DextoRuntimeError);
            expect(mcpError.code).toBe(ToolErrorCode.TOOL_INVALID_ARGS);
            expect(mcpError.scope).toBe(ErrorScope.TOOLS);
            expect(mcpError.type).toBe(ErrorType.USER);

            // Should NOT call the underlying managers
            expect(mockMcpManager.executeTool).not.toHaveBeenCalled();
        });

        it('should return not found when local tool is not registered', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const error = (await toolManager
                .executeTool('search_history', {}, 'test-call-id')
                .catch((e) => e)) as DextoRuntimeError;
            expect(error).toBeInstanceOf(DextoRuntimeError);
            expect(error.code).toBe(ToolErrorCode.TOOL_NOT_FOUND);
            expect(error.scope).toBe(ErrorScope.TOOLS);
            expect(error.type).toBe(ErrorType.NOT_FOUND);
        });

        it('should reject invalid local tool args as validation failures', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'typed',
                        description: 'Typed tool',
                        inputSchema: z.object({ count: z.number() }).strict(),
                        execute: vi.fn(),
                    }),
                ],
                mockLogger
            );

            const error = (await toolManager
                .executeTool('typed', { count: 'wrong' }, 'test-call-id')
                .catch((e) => e)) as DextoRuntimeError;

            expect(error).toBeInstanceOf(DextoRuntimeError);
            expect(error.code).toBe(ToolErrorCode.VALIDATION_FAILED);
            expect(error.scope).toBe(ErrorScope.TOOLS);
            expect(error.type).toBe(ErrorType.USER);
            expect(mockApprovalManager.recordApprovalRequest).not.toHaveBeenCalled();
        });
    });

    describe('Local Tool Execution', () => {
        it('passes the invocation abort signal to the local tool execution context', async () => {
            const controller = new AbortController();
            controller.abort('characterization');
            const execute = vi.fn(
                (_input: Record<string, never>, context: ToolExecutionContext) =>
                    context.abortSignal?.aborted
            );
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'observe_abort',
                        description: 'Observe cancellation',
                        inputSchema: z.object({}).strict(),
                        execute,
                    }),
                ],
                mockLogger
            );

            await expect(
                toolManager.executeTool('observe_abort', {}, 'call-abort-characterization', {
                    abortSignal: controller.signal,
                })
            ).resolves.toEqual(
                expect.objectContaining({
                    result: true,
                })
            );
            expect(execute).toHaveBeenCalledWith(
                {},
                expect.objectContaining({ abortSignal: controller.signal })
            );
        });

        it('should execute local tools provided to ToolManager', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    {
                        id: 'hello',
                        description: 'Say hello',
                        inputSchema: z
                            .object({
                                name: z.string(),
                            })
                            .strict(),
                        execute: async (input: unknown) =>
                            `Hello, ${(input as { name: string }).name}`,
                    },
                ] as any,
                mockLogger
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);

            const allTools = await toolManager.getAllTools();
            expect(allTools['hello']).toBeDefined();

            const result = await toolManager.executeTool('hello', { name: 'World' }, 'call-1');
            expect(result).toEqual(expect.objectContaining({ result: 'Hello, World' }));
        });

        it('carries resolved display data through durable execution replay', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            const execution = {
                runId: 'run-1',
                turnId: 'turn-1',
                modelStepId: 'step-1',
                toolCallId: 'call-display',
            };
            const toolExecutionStore = new InMemoryDextoStores().getStore('toolExecutions');
            const toolManager = new ToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'status',
                        description: 'Read status',
                        inputSchema: z.object({ scope: z.string() }).strict(),
                        execute: vi.fn().mockResolvedValue({ ready: true }),
                        presentation: {
                            result: {
                                type: 'display',
                                resolve: (_result, input) => ({
                                    type: 'text',
                                    title: null,
                                    text: `Ready in ${input.scope}`,
                                }),
                            },
                        },
                    }),
                ],
                mockLogger,
                createInMemorySessionToolPreferencesStore(mockLogger),
                toolExecutionStore
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);

            const first = await toolManager.executeTool(
                'status',
                { scope: 'workspace' },
                execution.toolCallId,
                { sessionId: 'session-1', executionIdentity: execution }
            );
            const replayed = await toolManager.executeTool(
                'status',
                { scope: 'workspace' },
                execution.toolCallId,
                { sessionId: 'session-1', executionIdentity: execution }
            );

            expect(first.display).toEqual({
                type: 'text',
                title: null,
                text: 'Ready in workspace',
            });
            expect(first.resultPresentation).toBe('display');
            expect(replayed.display).toEqual(first.display);
            expect(replayed.resultPresentation).toBe('display');
            await expect(
                toolExecutionStore.get({ executionId: createToolExecutionId(execution) })
            ).resolves.toEqual(
                expect.objectContaining({
                    status: 'completed',
                    resultMetadata: expect.objectContaining({
                        display: first.display,
                        resultPresentation: 'display',
                    }),
                })
            );
        });

        it('replays a completed durable execution without invoking the tool body again', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            const execute = vi.fn().mockResolvedValue('created file');
            const toolExecutionStore = new InMemoryDextoStores().getStore('toolExecutions');
            const toolManager = new ToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger,
                createInMemorySessionToolPreferencesStore(mockLogger),
                toolExecutionStore
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);
            const executionIdentity = {
                runId: 'run-1',
                turnId: 'turn-1',
                modelStepId: 'step-1',
                toolCallId: 'call-1',
            };

            const first = await toolManager.executeTool(
                'write_file',
                { path: 'snake/index.html' },
                'call-1',
                { sessionId: 'session-1', executionIdentity }
            );
            const replayed = await toolManager.executeTool(
                'write_file',
                { path: 'snake/index.html' },
                'call-1',
                { sessionId: 'session-1', executionIdentity }
            );

            expect(execute).toHaveBeenCalledTimes(1);
            expect(first).toEqual(expect.objectContaining({ result: 'created file' }));
            expect(replayed).toEqual(first);
            const toolCallEvents = (mockAgentEventBus.emit as any).mock.calls.filter(
                ([eventName]: [string]) => eventName === 'llm:tool-call'
            );
            expect(toolCallEvents).toHaveLength(2);
            await expect(
                toolExecutionStore.get({ executionId: createToolExecutionId(executionIdentity) })
            ).resolves.toEqual(
                expect.objectContaining({
                    status: 'completed',
                    modelOutput: 'created file',
                })
            );
        });

        it('replays a completed durable execution before manual approval can prompt again', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            const execute = vi.fn().mockResolvedValue('should not run');
            const toolExecutionStore = new InMemoryDextoStores().getStore('toolExecutions');
            const executionIdentity = {
                runId: 'run-1',
                turnId: 'turn-1',
                modelStepId: 'step-1',
                toolCallId: 'call-1',
            };
            const startedAt = new Date('2026-05-11T00:00:00.000Z');
            await toolExecutionStore.start({
                record: {
                    executionId: createToolExecutionId(executionIdentity),
                    identity: executionIdentity,
                    input: { path: 'snake/index.html' },
                    toolName: 'write_file',
                    status: 'running',
                    startedAt,
                    updatedAt: startedAt,
                },
            });
            await toolExecutionStore.complete({
                executionId: createToolExecutionId(executionIdentity),
                completedAt: new Date('2026-05-11T00:00:01.000Z'),
                result: {
                    result: 'created file',
                    requireApproval: true,
                    approvalStatus: 'approved',
                },
            });
            const toolManager = new ToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger,
                createInMemorySessionToolPreferencesStore(mockLogger),
                toolExecutionStore
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);

            await expect(
                toolManager.executeTool('write_file', { path: 'snake/index.html' }, 'call-1', {
                    sessionId: 'session-1',
                    executionIdentity,
                })
            ).resolves.toEqual({
                result: 'created file',
                requireApproval: true,
                approvalStatus: 'approved',
            });
            expect(mockApprovalManager.requestToolApproval).not.toHaveBeenCalled();
            expect(mockApprovalManager.recordApprovalRequest).not.toHaveBeenCalled();
            expect(mockApprovalManager.requestApprovalDecision).not.toHaveBeenCalled();
            expect(mockApprovalManager.recordApprovalResponseRecord).not.toHaveBeenCalled();
            expect(execute).not.toHaveBeenCalled();
        });

        it('rejects a durable replay when the current tool call does not match the record', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            const execute = vi.fn().mockResolvedValue('should not run');
            const toolExecutionStore = new InMemoryDextoStores().getStore('toolExecutions');
            const executionIdentity = {
                runId: 'run-1',
                turnId: 'turn-1',
                modelStepId: 'step-1',
                toolCallId: 'call-1',
            };
            const startedAt = new Date('2026-05-11T00:00:00.000Z');
            await toolExecutionStore.start({
                record: {
                    executionId: createToolExecutionId(executionIdentity),
                    identity: executionIdentity,
                    input: { path: 'snake/index.html' },
                    toolName: 'write_file',
                    status: 'running',
                    startedAt,
                    updatedAt: startedAt,
                },
            });
            await toolExecutionStore.complete({
                executionId: createToolExecutionId(executionIdentity),
                completedAt: new Date('2026-05-11T00:00:01.000Z'),
                result: { result: 'created file' },
            });
            const toolManager = new ToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger,
                createInMemorySessionToolPreferencesStore(mockLogger),
                toolExecutionStore
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);

            await expect(
                toolManager.executeTool('write_file', { path: 'other/index.html' }, 'call-1', {
                    sessionId: 'session-1',
                    executionIdentity,
                })
            ).rejects.toThrow('Tool execution record does not match');
            expect(execute).not.toHaveBeenCalled();
        });

        it('derives durable execution identity from host runtime ids', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            const execute = vi.fn().mockResolvedValue('listed files');
            const toolExecutionStore = new InMemoryDextoStores().getStore('toolExecutions');
            const toolManager = new ToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'list_files',
                        description: 'List files',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger,
                createInMemorySessionToolPreferencesStore(mockLogger),
                toolExecutionStore
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);
            const runContext = createAgentRunContext({
                sessionId: 'session-1',
                hostRuntime: {
                    ids: {
                        runId: 'run-1',
                        turnId: 'turn-1',
                        modelStepId: 'step-1',
                        attemptId: 'attempt-a',
                    },
                },
            });

            await toolManager.executeTool('list_files', { path: '.' }, 'call-1', {
                runContext,
            });

            await expect(
                toolExecutionStore.get({
                    executionId: createToolExecutionId({
                        runId: 'run-1',
                        turnId: 'turn-1',
                        modelStepId: 'step-1',
                        toolCallId: 'call-1',
                    }),
                })
            ).resolves.toEqual(expect.objectContaining({ status: 'completed' }));
        });

        it('does not execute when a durable execution record is already running', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            const execute = vi.fn().mockResolvedValue('should not run');
            const toolExecutionStore = new InMemoryDextoStores().getStore('toolExecutions');
            const startedAt = new Date('2026-05-11T00:00:00.000Z');
            await toolExecutionStore.start({
                record: {
                    executionId: createToolExecutionId({
                        runId: 'run-1',
                        turnId: 'turn-1',
                        modelStepId: 'step-1',
                        toolCallId: 'call-1',
                    }),
                    identity: {
                        runId: 'run-1',
                        turnId: 'turn-1',
                        modelStepId: 'step-1',
                        toolCallId: 'call-1',
                    },
                    input: { path: 'snake/index.html' },
                    toolName: 'write_file',
                    status: 'running',
                    startedAt,
                    updatedAt: startedAt,
                },
            });
            const toolManager = new ToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger,
                createInMemorySessionToolPreferencesStore(mockLogger),
                toolExecutionStore
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);

            await expect(
                toolManager.executeTool('write_file', { path: 'snake/index.html' }, 'call-1', {
                    sessionId: 'session-1',
                    executionIdentity: {
                        runId: 'run-1',
                        turnId: 'turn-1',
                        modelStepId: 'step-1',
                        toolCallId: 'call-1',
                    },
                })
            ).rejects.toThrow('Tool execution already running');
            expect(execute).not.toHaveBeenCalled();
        });

        it("replays a failed durable execution record's error without running it", async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            const execute = vi.fn().mockResolvedValue('should not run');
            const toolExecutionStore = new InMemoryDextoStores().getStore('toolExecutions');
            const identity = {
                runId: 'run-1',
                turnId: 'turn-1',
                modelStepId: 'step-1',
                toolCallId: 'call-1',
            };
            const executionId = createToolExecutionId(identity);
            const startedAt = new Date('2026-05-11T00:00:00.000Z');
            await toolExecutionStore.start({
                record: {
                    executionId,
                    identity,
                    input: { path: 'snake/index.html' },
                    toolName: 'write_file',
                    status: 'running',
                    startedAt,
                    updatedAt: startedAt,
                },
            });
            // A host that finds the row left running by an interrupted try fails it with why.
            await toolExecutionStore.fail({
                executionId,
                error: 'Interrupted before its result was persisted. Its effects are unknown.',
                completedAt: startedAt,
            });
            const toolManager = new ToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger,
                createInMemorySessionToolPreferencesStore(mockLogger),
                toolExecutionStore
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);

            await expect(
                toolManager.executeTool('write_file', { path: 'snake/index.html' }, 'call-1', {
                    sessionId: 'session-1',
                    executionIdentity: identity,
                })
            ).rejects.toThrow(
                `Tool execution already failed: ${executionId}: Interrupted before its result was persisted. Its effects are unknown.`
            );
            expect(execute).not.toHaveBeenCalled();
        });

        it('throws the error of a record failed between its lookup and its start', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            const execute = vi.fn().mockResolvedValue('should not run');
            const toolExecutionStore = new InMemoryDextoStores().getStore('toolExecutions');
            const identity = {
                runId: 'run-1',
                turnId: 'turn-1',
                modelStepId: 'step-1',
                toolCallId: 'call-1',
            };
            const executionId = createToolExecutionId(identity);
            const startedAt = new Date('2026-05-11T00:00:00.000Z');
            const get = toolExecutionStore.get.bind(toolExecutionStore);
            // Another try fails the record right after this one looked and found none, so the
            // prepared path's start is the one that meets it.
            vi.spyOn(toolExecutionStore, 'get').mockImplementationOnce(async (query) => {
                const record = await get(query);
                await toolExecutionStore.start({
                    record: {
                        executionId,
                        identity,
                        input: { path: 'snake/index.html' },
                        toolName: 'write_file',
                        status: 'running',
                        startedAt,
                        updatedAt: startedAt,
                    },
                });
                await toolExecutionStore.fail({
                    executionId,
                    error: 'Interrupted before its result was persisted.',
                    completedAt: startedAt,
                });
                return record;
            });
            const toolManager = new ToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger,
                createInMemorySessionToolPreferencesStore(mockLogger),
                toolExecutionStore
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);

            await expect(
                toolManager.executeTool('write_file', { path: 'snake/index.html' }, 'call-1', {
                    sessionId: 'session-1',
                    executionIdentity: identity,
                })
            ).rejects.toThrow(
                `Tool execution already failed: ${executionId}: Interrupted before its result was persisted.`
            );
            expect(toolExecutionStore.get).toHaveBeenCalledTimes(1);
            expect(execute).not.toHaveBeenCalled();
        });

        it('says only that a record failed when its error is empty', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            const toolExecutionStore = new InMemoryDextoStores().getStore('toolExecutions');
            const identity = {
                runId: 'run-1',
                turnId: 'turn-1',
                modelStepId: 'step-1',
                toolCallId: 'call-1',
            };
            const executionId = createToolExecutionId(identity);
            const startedAt = new Date('2026-05-11T00:00:00.000Z');
            await toolExecutionStore.start({
                record: {
                    executionId,
                    identity,
                    input: { path: 'snake/index.html' },
                    toolName: 'write_file',
                    status: 'running',
                    startedAt,
                    updatedAt: startedAt,
                },
            });
            await toolExecutionStore.fail({ executionId, error: '', completedAt: startedAt });
            const toolManager = new ToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute: vi.fn(),
                    }),
                ],
                mockLogger,
                createInMemorySessionToolPreferencesStore(mockLogger),
                toolExecutionStore
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);

            const error = await toolManager
                .executeTool('write_file', { path: 'snake/index.html' }, 'call-1', {
                    sessionId: 'session-1',
                    executionIdentity: identity,
                })
                .catch((caught: unknown) => caught);

            expect(error).toBeInstanceOf(Error);
            expect(error instanceof Error ? error.message : '').toMatch(
                new RegExp(`Tool execution already failed: ${executionId}$`)
            );
        });

        it("re-enters a resumable tool's own running execution with the same input", async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            const execute = vi.fn().mockResolvedValue('resumed');
            const toolExecutionStore = new InMemoryDextoStores().getStore('toolExecutions');
            const identity = {
                runId: 'run-1',
                turnId: 'turn-1',
                modelStepId: 'step-1',
                toolCallId: 'call-1',
            };
            const startedAt = new Date('2026-05-11T00:00:00.000Z');
            await toolExecutionStore.start({
                record: {
                    executionId: createToolExecutionId(identity),
                    identity,
                    input: { code: 'async () => 1' },
                    toolName: 'code_execute',
                    status: 'running',
                    startedAt,
                    updatedAt: startedAt,
                },
            });
            const toolManager = new ToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'code_execute',
                        description: 'Run a script',
                        inputSchema: z.object({ code: z.string() }).strict(),
                        execute,
                        resumable: true,
                    }),
                ],
                mockLogger,
                createInMemorySessionToolPreferencesStore(mockLogger),
                toolExecutionStore
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);

            await expect(
                toolManager.executeTool('code_execute', { code: 'async () => 1' }, 'call-1', {
                    sessionId: 'session-1',
                    executionIdentity: identity,
                })
            ).resolves.toEqual(expect.objectContaining({ result: 'resumed' }));
            expect(execute).toHaveBeenCalledOnce();
            await expect(
                toolExecutionStore.get({ executionId: createToolExecutionId(identity) })
            ).resolves.toEqual(expect.objectContaining({ status: 'completed' }));

            await expect(
                toolManager.executeTool('code_execute', { code: 'async () => 2' }, 'call-1', {
                    sessionId: 'session-1',
                    executionIdentity: identity,
                })
            ).rejects.toThrow();
            expect(execute).toHaveBeenCalledOnce();
        });

        it('marks a durable execution failed when a pre-execution hook throws', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            const execute = vi.fn().mockResolvedValue('should not run');
            const toolExecutionStore = new InMemoryDextoStores().getStore('toolExecutions');
            const toolManager = new ToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger,
                createInMemorySessionToolPreferencesStore(mockLogger),
                toolExecutionStore
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);
            toolManager.setHookSupport(
                {
                    executeHooks: vi.fn().mockRejectedValue(new Error('hook blocked')),
                } as any,
                {} as any,
                {} as any
            );
            const executionIdentity = {
                runId: 'run-1',
                turnId: 'turn-1',
                modelStepId: 'step-1',
                toolCallId: 'call-1',
            };

            await expect(
                toolManager.executeTool('write_file', { path: 'snake/index.html' }, 'call-1', {
                    sessionId: 'session-1',
                    executionIdentity,
                })
            ).rejects.toThrow('hook blocked');
            expect(execute).not.toHaveBeenCalled();
            await expect(
                toolExecutionStore.get({ executionId: createToolExecutionId(executionIdentity) })
            ).resolves.toEqual(
                expect.objectContaining({
                    status: 'failed',
                    error: 'hook blocked',
                })
            );
        });

        it('marks a durable execution failed when manual approval is denied', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            mockApprovalManager.requestToolApproval = vi.fn().mockResolvedValue({
                approvalId: 'test-approval-id',
                status: ApprovalStatus.DENIED,
            });
            const execute = vi.fn().mockResolvedValue('should not run');
            const toolExecutionStore = new InMemoryDextoStores().getStore('toolExecutions');
            const toolManager = new ToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'write_file',
                        description: 'Write file',
                        inputSchema: z.object({ path: z.string() }).strict(),
                        execute,
                    }),
                ],
                mockLogger,
                createInMemorySessionToolPreferencesStore(mockLogger),
                toolExecutionStore
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);
            const executionIdentity = {
                runId: 'run-1',
                turnId: 'turn-1',
                modelStepId: 'step-1',
                toolCallId: 'call-1',
            };

            await expect(
                toolManager.executeTool('write_file', { path: 'snake/index.html' }, 'call-1', {
                    sessionId: 'session-1',
                    executionIdentity,
                })
            ).rejects.toThrow("Tool 'write_file' execution was denied by the user");
            expect(execute).not.toHaveBeenCalled();
            await expect(
                toolExecutionStore.get({ executionId: createToolExecutionId(executionIdentity) })
            ).resolves.toEqual(
                expect.objectContaining({
                    status: 'failed',
                    error: "Tool 'write_file' execution was denied by the user",
                })
            );
            expect(mockApprovalManager.recordApprovalResponseRecord).toHaveBeenCalledWith(
                expect.objectContaining({
                    approvalId: 'recorded-approval-id',
                    status: ApprovalStatus.DENIED,
                }),
                expect.objectContaining({
                    approvalId: 'recorded-approval-id',
                    metadata: expect.objectContaining({
                        toolName: 'write_file',
                        toolCallId: 'call-1',
                        args: { path: 'snake/index.html' },
                    }),
                })
            );
        });
    });

    describe('Approval Flow Logic', () => {
        it('should emit model-authored call activity metadata on llm:tool-call events', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});

            const tool = defineTool({
                id: 'typed',
                description: 'Typed tool',
                inputSchema: z
                    .object({
                        count: z.number().int(),
                    })
                    .strict(),
                execute: vi.fn().mockResolvedValue('ok'),
            });

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [tool],
                mockLogger
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);

            await toolManager.executeTool(
                'typed',
                {
                    count: 5,
                    __meta: {
                        callActivity: {
                            running: 'Reading the test file',
                            completed: 'Read the test file',
                        },
                    },
                },
                'call-1',
                { sessionId: 'session-1' }
            );

            expect(mockAgentEventBus.emit).toHaveBeenCalledWith(
                'llm:tool-call',
                expect.objectContaining({
                    toolName: 'typed',
                    args: { count: 5 },
                    meta: {
                        callActivity: {
                            running: 'Reading the test file',
                            completed: 'Read the test file',
                        },
                    },
                    callId: 'call-1',
                    sessionId: 'session-1',
                })
            );
        });

        it('should emit __meta as generic tool-call metadata while stripping it from args', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});

            const tool = defineTool({
                id: 'typed',
                description: 'Typed tool',
                inputSchema: z
                    .object({
                        count: z.number().int(),
                    })
                    .strict(),
                execute: vi.fn().mockResolvedValue('ok'),
            });

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [tool],
                mockLogger
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);

            const result = await toolManager.executeTool(
                'typed',
                {
                    count: 5,
                    __meta: {
                        callActivity: {
                            running: 'Reading the test file',
                            completed: 'Read the test file',
                        },
                        reactiveUi: {
                            type: 'open',
                            surface: 'browser',
                        },
                    },
                },
                'call-1',
                { sessionId: 'session-1' }
            );

            expect(mockAgentEventBus.emit).toHaveBeenCalledWith(
                'llm:tool-call',
                expect.objectContaining({
                    toolName: 'typed',
                    args: { count: 5 },
                    meta: {
                        callActivity: {
                            running: 'Reading the test file',
                            completed: 'Read the test file',
                        },
                        reactiveUi: {
                            type: 'open',
                            surface: 'browser',
                        },
                    },
                    callId: 'call-1',
                    sessionId: 'session-1',
                })
            );
            expect(result).toEqual(
                expect.objectContaining({
                    meta: {
                        callActivity: {
                            running: 'Reading the test file',
                            completed: 'Read the test file',
                        },
                        reactiveUi: {
                            type: 'open',
                            surface: 'browser',
                        },
                    },
                })
            );
        });

        it('should not promote args.description into llm:tool-call metadata', async () => {
            mockMcpManager.executeTool = vi.fn().mockResolvedValue('result');

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            await toolManager.executeTool(
                'mcp--file_read',
                { path: '/test', description: 'Read test file' },
                'call-1',
                { sessionId: 'session-1' }
            );

            expect(mockAgentEventBus.emit).toHaveBeenCalledWith(
                'llm:tool-call',
                expect.objectContaining({
                    toolName: 'mcp--file_read',
                    args: { path: '/test', description: 'Read test file' },
                    callId: 'call-1',
                    sessionId: 'session-1',
                })
            );
        });

        it('should validate local tool args before needsApproval and previews', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});

            const needsApprovalSpy = vi.fn().mockReturnValue(true);
            const previewSpy = vi.fn().mockResolvedValue(null);

            const tool = defineTool({
                id: 'typed',
                description: 'Typed tool',
                inputSchema: z
                    .object({
                        count: z.coerce.number().int().default(0),
                    })
                    .strict(),
                needsApproval: needsApprovalSpy,
                presentation: {
                    preview: previewSpy,
                },
                execute: vi.fn().mockResolvedValue('ok'),
            });

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [tool],
                mockLogger
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);

            await toolManager.executeTool('typed', { count: '5' }, 'call-1', {
                sessionId: 'session-1',
            });

            expect(needsApprovalSpy).toHaveBeenCalledWith(
                { count: 5 },
                expect.objectContaining({ sessionId: 'session-1' })
            );
            expect(previewSpy).toHaveBeenCalledWith(
                { count: 5 },
                expect.objectContaining({ toolCallId: 'call-1', sessionId: 'session-1' })
            );
            expect(mockApprovalManager.requestToolApproval).toHaveBeenCalledWith(
                expect.objectContaining({
                    toolName: 'typed',
                    toolCallId: 'call-1',
                    args: { count: 5 },
                    sessionId: 'session-1',
                })
            );
        });

        it('should reject positional sessionId and abortSignal arguments', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            const executeSpy = vi.fn().mockResolvedValue('ok');

            const tool = defineTool({
                id: 'typed',
                description: 'Typed tool',
                inputSchema: z
                    .object({
                        count: z.coerce.number().int().default(0),
                    })
                    .strict(),
                execute: executeSpy,
            });

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [tool],
                mockLogger
            );
            const controller = new AbortController();

            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);
            const executeToolWithRuntimeArgs = toolManager.executeTool.bind(
                toolManager
            ) as unknown as (...args: unknown[]) => Promise<unknown>;

            await expect(
                executeToolWithRuntimeArgs(
                    'typed',
                    { count: '5' },
                    'call-legacy',
                    'session-legacy',
                    controller.signal
                )
            ).rejects.toThrow('Tool execution invocation must be an object');
            expect(executeSpy).not.toHaveBeenCalled();
        });

        it('should propagate host runtime through explicit run context during tool execution', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            const executeSpy = vi.fn().mockResolvedValue('ok');

            const tool = defineTool({
                id: 'typed',
                description: 'Typed tool',
                inputSchema: z
                    .object({
                        count: z.coerce.number().int().default(0),
                    })
                    .strict(),
                execute: executeSpy,
            });

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [tool],
                mockLogger
            );
            const runContext = {
                sessionId: 'session-1',
                hostRuntime: {
                    ids: {
                        runId: 'run-1',
                        attemptId: 'attempt-1',
                    },
                },
                telemetryContext: {} as any,
            };

            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);

            await toolManager.executeTool('typed', { count: '5' }, 'call-1', {
                runContext,
            });

            expect(executeSpy).toHaveBeenCalledWith(
                { count: 5 },
                expect.objectContaining({
                    sessionId: 'session-1',
                    runContext,
                    hostRuntime: runContext.hostRuntime,
                })
            );
            expect(mockAgentEventBus.emit).toHaveBeenCalledWith(
                'llm:tool-call',
                expect.objectContaining({
                    sessionId: 'session-1',
                    hostRuntime: runContext.hostRuntime,
                })
            );
            expect(mockAgentEventBus.emit).toHaveBeenCalledWith(
                'tool:running',
                expect.objectContaining({
                    sessionId: 'session-1',
                    hostRuntime: runContext.hostRuntime,
                })
            );
            expect(mockApprovalManager.requestToolApproval).toHaveBeenCalledWith(
                expect.objectContaining({
                    sessionId: 'session-1',
                    hostRuntime: runContext.hostRuntime,
                })
            );
        });

        it('should request approval via ApprovalManager with correct parameters', async () => {
            mockMcpManager.executeTool = vi.fn().mockResolvedValue('result');

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            await toolManager.executeTool(
                'mcp--file_read',
                {
                    path: '/test',
                    __meta: {
                        callActivity: {
                            running: 'Reading the test file',
                            completed: 'Read the test file',
                        },
                    },
                },
                'call-123',
                { sessionId: 'session123' }
            );

            expect(mockApprovalManager.recordApprovalRequest).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: ApprovalType.TOOL_APPROVAL,
                    sessionId: 'session123',
                    metadata: expect.objectContaining({
                        toolName: 'mcp--file_read',
                        toolCallId: 'call-123',
                        args: { path: '/test' },
                        description: 'Reading the test file',
                        presentationSnapshot: expect.objectContaining({ version: 1 }),
                    }),
                }),
                {
                    runId: 'session123',
                    turnId: 'direct',
                    modelStepId: 'direct',
                    toolCallId: 'call-123',
                }
            );
            expect(mockApprovalManager.requestApprovalDecision).toHaveBeenCalledWith(
                expect.objectContaining({
                    approvalId: 'recorded-approval-id',
                    sessionId: 'session123',
                    metadata: expect.objectContaining({
                        toolName: 'mcp--file_read',
                        toolCallId: 'call-123',
                    }),
                }),
                undefined
            );
            expect(mockApprovalManager.recordApprovalResponseRecord).toHaveBeenCalledWith(
                expect.objectContaining({
                    approvalId: 'recorded-approval-id',
                    status: ApprovalStatus.APPROVED,
                }),
                expect.objectContaining({
                    approvalId: 'recorded-approval-id',
                    sessionId: 'session123',
                })
            );
            expect(mockApprovalManager.requestToolApproval).toHaveBeenCalledWith(
                expect.objectContaining({
                    toolName: 'mcp--file_read',
                    toolCallId: 'call-123',
                    args: { path: '/test' },
                    description: 'Reading the test file',
                    sessionId: 'session123',
                    presentationSnapshot: expect.objectContaining({ version: 1 }),
                })
            );
        });

        it('should include an opaque approval key when needsApproval returns a string', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});

            const tool = defineTool({
                id: 'keyed_tool',
                description: 'Tool with keyed approval',
                inputSchema: z.object({ value: z.string() }).strict(),
                needsApproval: (input) => `keyed:${input.value}`,
                execute: vi.fn().mockResolvedValue('ok'),
            });

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [tool],
                mockLogger
            );

            await toolManager.executeTool('keyed_tool', { value: 'alpha' }, 'call-1', {
                sessionId: 'session-1',
            });

            expect(mockApprovalManager.requestToolApproval).toHaveBeenCalledWith(
                expect.objectContaining({
                    toolName: 'keyed_tool',
                    approvalKey: 'keyed:alpha',
                    args: { value: 'alpha' },
                })
            );
            expect(mockApprovalManager.addApprovedKey).toHaveBeenCalledWith(
                'keyed:alpha',
                'once',
                'session-1'
            );
            expect(mockAllowedToolsProvider.allowTool).not.toHaveBeenCalled();
        });

        it('should skip approval when a needsApproval key is already session-approved', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            vi.mocked(mockApprovalManager.isApprovalKeySessionApproved).mockImplementation(
                (key: string) => key === 'keyed:alpha'
            );

            const tool = defineTool({
                id: 'keyed_tool',
                description: 'Tool with keyed approval',
                inputSchema: z.object({ value: z.string() }).strict(),
                needsApproval: (input) => `keyed:${input.value}`,
                execute: vi.fn().mockResolvedValue('ok'),
            });

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [tool],
                mockLogger
            );

            await toolManager.executeTool('keyed_tool', { value: 'alpha' }, 'call-1', {
                sessionId: 'session-1',
            });

            expect(mockApprovalManager.requestToolApproval).not.toHaveBeenCalled();
            expect(mockAllowedToolsProvider.isToolAllowed).toHaveBeenCalledWith(
                'keyed_tool',
                'session-1'
            );
        });

        it('should fail closed when a needsApproval key is whitespace-padded', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            vi.mocked(mockApprovalManager.isApprovalKeySessionApproved).mockImplementation(
                (key: string) => key === 'keyed:alpha'
            );

            const tool = defineTool({
                id: 'keyed_tool',
                description: 'Tool with keyed approval',
                inputSchema: z.object({ value: z.string() }).strict(),
                needsApproval: (input) => ` keyed:${input.value} `,
                execute: vi.fn().mockResolvedValue('ok'),
            });

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [tool],
                mockLogger
            );

            await toolManager.executeTool('keyed_tool', { value: 'alpha' }, 'call-1', {
                sessionId: 'session-1',
            });

            expect(mockApprovalManager.requestToolApproval).toHaveBeenCalledWith(
                expect.objectContaining({
                    toolName: 'keyed_tool',
                    args: { value: 'alpha' },
                })
            );
            expect(mockApprovalManager.requestToolApproval).toHaveBeenCalledWith(
                expect.not.objectContaining({
                    approvalKey: expect.any(String),
                })
            );
            expect(mockApprovalManager.addApprovedKey).not.toHaveBeenCalled();
        });

        it('should remember a needsApproval key without allowing the whole tool', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            (mockApprovalManager.requestToolApproval as any).mockResolvedValue({
                approvalId: 'test-approval-id',
                status: ApprovalStatus.APPROVED,
                data: { rememberChoice: true },
            });

            const tool = defineTool({
                id: 'keyed_tool',
                description: 'Tool with keyed approval',
                inputSchema: z.object({ value: z.string() }).strict(),
                needsApproval: (input) => `keyed:${input.value}`,
                execute: vi.fn().mockResolvedValue('ok'),
            });

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [tool],
                mockLogger
            );

            await toolManager.executeTool('keyed_tool', { value: 'alpha' }, 'call-1', {
                sessionId: 'session-1',
            });

            expect(mockApprovalManager.addApprovedKey).toHaveBeenCalledWith(
                'keyed:alpha',
                'session',
                'session-1'
            );
            expect(mockAllowedToolsProvider.allowTool).not.toHaveBeenCalled();
        });

        it('should fall back to args.description for approval description when call activity is missing', async () => {
            mockMcpManager.executeTool = vi.fn().mockResolvedValue('result');

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            await toolManager.executeTool(
                'mcp--file_read',
                { path: '/test', description: 'Read test file' },
                'call-123',
                { sessionId: 'session123' }
            );

            expect(mockApprovalManager.requestToolApproval).toHaveBeenCalledWith(
                expect.objectContaining({
                    toolName: 'mcp--file_read',
                    toolCallId: 'call-123',
                    args: { path: '/test', description: 'Read test file' },
                    description: 'Read test file',
                    sessionId: 'session123',
                    presentationSnapshot: expect.objectContaining({ version: 1 }),
                })
            );
        });

        it('should request approval without sessionId when not provided', async () => {
            mockMcpManager.executeTool = vi.fn().mockResolvedValue('result');

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            await toolManager.executeTool('mcp--file_read', { path: '/test' }, 'call-456');

            expect(mockApprovalManager.requestToolApproval).toHaveBeenCalledWith(
                expect.objectContaining({
                    toolName: 'mcp--file_read',
                    toolCallId: 'call-456',
                    args: { path: '/test' },
                    presentationSnapshot: expect.objectContaining({ version: 1 }),
                })
            );
        });

        it('should pass execution context through MCP execution', async () => {
            mockMcpManager.executeTool = vi.fn().mockResolvedValue('result');

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );
            const runContext = {
                sessionId: 'session-1',
                hostRuntime: {
                    ids: {
                        runId: 'run-1',
                        attemptId: 'attempt-1',
                    },
                },
                telemetryContext: {} as any,
            };
            const executionIdentity = {
                modelStepId: 'model-step-1',
                runId: 'run-1',
                toolCallId: 'call-789',
                turnId: 'turn-1',
            };

            await toolManager.executeTool('mcp--file_read', { path: '/test' }, 'call-789', {
                executionIdentity,
                runContext,
            });

            expect(mockMcpManager.executeTool).toHaveBeenCalledWith(
                'file_read',
                { path: '/test' },
                'session-1',
                runContext
            );
        });

        it('should throw execution denied error when approval denied', async () => {
            mockApprovalManager.requestToolApproval = vi.fn().mockResolvedValue({
                approvalId: 'test-approval-id',
                status: ApprovalStatus.DENIED,
            });

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const error = (await toolManager
                .executeTool('mcp--file_read', { path: '/test' }, 'test-call-id', {
                    sessionId: 'session123',
                })
                .catch((e) => e)) as DextoRuntimeError;
            expect(error).toBeInstanceOf(DextoRuntimeError);
            expect(error.code).toBe(ToolErrorCode.EXECUTION_DENIED);
            expect(error.scope).toBe(ErrorScope.TOOLS);
            expect(error.type).toBe(ErrorType.FORBIDDEN);

            expect(mockMcpManager.executeTool).not.toHaveBeenCalled();
        });

        it('should proceed with execution when approval granted', async () => {
            mockMcpManager.executeTool = vi.fn().mockResolvedValue('success');

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const result = await toolManager.executeTool(
                'mcp--file_read',
                { path: '/test' },
                'test-call-id'
            );

            expect(mockMcpManager.executeTool).toHaveBeenCalledWith(
                'file_read',
                { path: '/test' },
                undefined
            );
            expect(result).toEqual(
                expect.objectContaining({
                    result: 'success',
                    requireApproval: true,
                    approvalStatus: 'approved',
                })
            );
        });

        it('should skip confirmation for tools in allowed list', async () => {
            mockAllowedToolsProvider.isToolAllowed = vi.fn().mockResolvedValue(true);
            mockMcpManager.executeTool = vi.fn().mockResolvedValue('success');

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const result = await toolManager.executeTool(
                'mcp--file_read',
                { path: '/test' },
                'test-call-id'
            );

            expect(mockAllowedToolsProvider.isToolAllowed).toHaveBeenCalledWith(
                'mcp--file_read',
                undefined
            );
            expect(mockApprovalManager.requestToolApproval).not.toHaveBeenCalled();
            expect(result).toEqual(expect.objectContaining({ result: 'success' }));
        });

        it('should auto-approve when mode is auto-approve', async () => {
            mockMcpManager.executeTool = vi.fn().mockResolvedValue('success');

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const result = await toolManager.executeTool(
                'mcp--file_read',
                { path: '/test' },
                'test-call-id'
            );

            expect(mockApprovalManager.requestToolApproval).not.toHaveBeenCalled();
            expect(mockMcpManager.executeTool).toHaveBeenCalled();
            expect(result).toEqual(expect.objectContaining({ result: 'success' }));
        });
    });

    describe('Cache Management Logic', () => {
        it('describes local and MCP tools without losing canonical schemas or identity', async () => {
            mockMcpManager.getToolDescriptors = vi.fn().mockReturnValue([
                {
                    name: 'lookup',
                    description: 'Look up a record',
                    identity: {
                        type: 'mcp',
                        connectionId: 'connection-1',
                        toolName: 'lookup',
                    },
                    inputSchema: {
                        type: 'object',
                        properties: { id: { type: 'string' } },
                        required: ['id'],
                        additionalProperties: false,
                    },
                    outputSchema: {
                        type: 'object',
                        properties: { value: { type: 'string' } },
                        required: ['value'],
                    },
                    annotations: { readOnlyHint: true },
                },
            ]);
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'local_lookup',
                        description: 'Look up local state',
                        inputSchema: z.object({ id: z.string() }).strict(),
                        outputSchema: z.object({ value: z.string() }).strict(),
                        execute: vi.fn(),
                    }),
                ],
                mockLogger
            );

            const descriptors = await toolManager.getToolDescriptors();

            expect(descriptors).toEqual([
                expect.objectContaining({
                    approval: 'possible',
                    name: 'local_lookup',
                    description: 'Look up local state',
                    identity: { type: 'local', toolId: 'local_lookup' },
                    inputSchema: expect.objectContaining({
                        type: 'object',
                        required: ['id'],
                    }),
                    outputSchema: expect.objectContaining({
                        type: 'object',
                        required: ['value'],
                    }),
                }),
                {
                    approval: 'possible',
                    name: 'mcp--lookup',
                    description: 'Look up a record (via MCP servers)',
                    identity: {
                        type: 'mcp',
                        connectionId: 'connection-1',
                        toolName: 'lookup',
                    },
                    inputSchema: {
                        type: 'object',
                        properties: { id: { type: 'string' } },
                        required: ['id'],
                        additionalProperties: false,
                    },
                    outputSchema: {
                        type: 'object',
                        properties: { value: { type: 'string' } },
                        required: ['value'],
                    },
                    annotations: { readOnlyHint: true },
                },
            ]);
            expect(descriptors[0]?.inputSchema).not.toHaveProperty('properties.__meta');
        });

        it('marks descriptor approval capability conservatively for the current manager mode', async () => {
            mockMcpManager.getToolDescriptors = vi.fn().mockReturnValue([]);
            const tools = [
                defineTool({
                    id: 'always_allowed',
                    description: 'Always allowed',
                    inputSchema: z.object({}).strict(),
                    needsApproval: false,
                    execute: vi.fn(),
                }),
                defineTool({
                    id: 'argument_dependent',
                    description: 'Depends on arguments',
                    inputSchema: z.object({ mutate: z.boolean() }).strict(),
                    needsApproval: ({ mutate }) => mutate,
                    execute: vi.fn(),
                }),
                defineTool({
                    id: 'manual_default',
                    description: 'Uses the manager default',
                    inputSchema: z.object({}).strict(),
                    execute: vi.fn(),
                }),
                defineTool({
                    id: 'always_ask',
                    description: 'Asks afresh for every call',
                    inputSchema: z.object({}).strict(),
                    needsApproval: { kind: 'always-ask' },
                    execute: vi.fn(),
                }),
            ];
            const manual = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                tools,
                mockLogger
            );
            const automatic = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                tools,
                mockLogger
            );

            await expect(manual.getToolDescriptors()).resolves.toEqual([
                expect.objectContaining({ approval: 'never', name: 'always_allowed' }),
                expect.objectContaining({ approval: 'possible', name: 'argument_dependent' }),
                expect.objectContaining({ approval: 'possible', name: 'manual_default' }),
                expect.objectContaining({ approval: 'possible', name: 'always_ask' }),
            ]);
            // A per-call decision may ask afresh, which auto-approve mode cannot settle.
            await expect(automatic.getToolDescriptors()).resolves.toEqual([
                expect.objectContaining({ approval: 'never', name: 'always_allowed' }),
                expect.objectContaining({ approval: 'possible', name: 'argument_dependent' }),
                expect.objectContaining({ approval: 'never', name: 'manual_default' }),
                expect.objectContaining({ approval: 'possible', name: 'always_ask' }),
            ]);
        });

        it('uses dynamic tool descriptions when provided', async () => {
            const getDescription = vi.fn().mockReturnValue('Dynamic description');
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    {
                        id: 'dynamic_tool',
                        description: 'Static description',
                        getDescription,
                        inputSchema: z.object({}).strict(),
                        execute: vi.fn(),
                    },
                ] as any,
                mockLogger
            );

            toolManager.setToolExecutionContextFactory((baseContext) => ({
                ...baseContext,
                agent: {} as any,
                services: {} as any,
            }));

            const tools = await toolManager.getAllTools();

            expect(tools['dynamic_tool']?.description).toBe('Dynamic description');
            expect(getDescription).toHaveBeenCalledTimes(1);
        });

        it('exports discriminated-union local tool schemas with a provider-safe object root', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    defineTool({
                        id: 'multi_action',
                        description: 'Multi-action tool',
                        inputSchema: z.discriminatedUnion('action', [
                            z.object({ action: z.literal('list') }),
                            z.object({ action: z.literal('open'), id: z.string() }),
                        ]),
                        execute: vi.fn(),
                    }),
                ],
                mockLogger
            );

            const tools = await toolManager.getAllTools();

            expect(tools['multi_action']?.parameters).toEqual(
                expect.objectContaining({
                    additionalProperties: true,
                    properties: expect.objectContaining({
                        __meta: expect.any(Object),
                        action: { enum: ['list', 'open'] },
                        id: { type: 'string' },
                    }),
                    required: ['action'],
                    type: 'object',
                })
            );
            expect(tools['multi_action']?.parameters).not.toHaveProperty('oneOf');
        });

        it('normalizes non-object MCP tool parameters to a provider-safe object root', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({
                legacy: {
                    name: 'legacy',
                    description: 'Legacy MCP tool',
                    parameters: {
                        oneOf: [
                            {
                                type: 'object',
                                properties: { action: { const: 'open' } },
                                required: ['action'],
                            },
                            {
                                type: 'object',
                                properties: {
                                    action: { const: 'list' },
                                    limit: { type: 'number' },
                                },
                                required: ['action'],
                            },
                        ],
                    },
                },
            });

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const tools = await toolManager.getAllTools();

            expect(tools['mcp--legacy']?.parameters).toEqual(
                expect.objectContaining({
                    additionalProperties: true,
                    properties: expect.objectContaining({
                        __meta: expect.any(Object),
                        action: { enum: ['open', 'list'] },
                        limit: { type: 'number' },
                    }),
                    required: ['action'],
                    type: 'object',
                })
            );
            expect(tools['mcp--legacy']?.parameters).not.toHaveProperty('oneOf');
        });

        it('falls back when MCP tool parameters cannot be flattened to an object schema', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({
                legacy: {
                    name: 'legacy',
                    description: 'Legacy MCP tool',
                    parameters: {
                        type: 'string',
                    },
                },
            });

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const tools = await toolManager.getAllTools();

            expect(tools['mcp--legacy']?.parameters).toEqual({
                additionalProperties: true,
                type: 'object',
            });
        });

        it('should cache tool discovery results', async () => {
            const tools = {
                test_tool: { name: 'test_tool', description: 'Test', parameters: {} },
            };
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue(tools);

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            // First call
            await toolManager.getAllTools();
            // Second call should use cache
            await toolManager.getAllTools();

            expect(mockMcpManager.getAllTools).toHaveBeenCalledTimes(1);
        });

        it('refreshes dynamic local tool descriptions even when the tool cache is warm', async () => {
            const getDescription = vi
                .fn()
                .mockResolvedValueOnce('Workspace agents: review-agent')
                .mockResolvedValueOnce('Workspace agents: explore-agent');
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    {
                        id: 'spawn_agent',
                        description: 'Static description',
                        getDescription,
                        inputSchema: z.object({}).strict(),
                        execute: vi.fn(),
                    },
                ] as any,
                mockLogger
            );

            toolManager.setToolExecutionContextFactory((baseContext) => ({
                ...baseContext,
                agent: {} as any,
                services: {} as any,
            }));

            const firstDescription = (await toolManager.getAllTools())['spawn_agent']?.description;
            const secondDescription = (await toolManager.getAllTools())['spawn_agent']?.description;

            expect(firstDescription).toBe('Workspace agents: review-agent');
            expect(secondDescription).toBe('Workspace agents: explore-agent');
            expect(mockMcpManager.getAllTools).toHaveBeenCalledTimes(1);
            expect(getDescription).toHaveBeenCalledTimes(2);
        });

        it('falls back to the static description when a dynamic description becomes blank', async () => {
            const getDescription = vi
                .fn()
                .mockResolvedValueOnce('Workspace agents: review-agent')
                .mockResolvedValueOnce('   ');
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [
                    {
                        id: 'spawn_agent',
                        description: 'Static description',
                        getDescription,
                        inputSchema: z.object({}).strict(),
                        execute: vi.fn(),
                    },
                ] as any,
                mockLogger
            );

            toolManager.setToolExecutionContextFactory((baseContext) => ({
                ...baseContext,
                agent: {} as any,
                services: {} as any,
            }));

            const firstDescription = (await toolManager.getAllTools())['spawn_agent']?.description;
            const secondDescription = (await toolManager.getAllTools())['spawn_agent']?.description;

            expect(firstDescription).toBe('Workspace agents: review-agent');
            expect(secondDescription).toBe('Static description');
        });

        it('should invalidate cache on refresh', async () => {
            const tools = {
                test_tool: { name: 'test_tool', description: 'Test', parameters: {} },
            };
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue(tools);

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            // First call
            await toolManager.getAllTools();

            // Refresh should invalidate cache
            await toolManager.refresh();

            // Second call should fetch again
            await toolManager.getAllTools();

            expect(mockMcpManager.getAllTools).toHaveBeenCalledTimes(2);
        });

        it('invalidates cache when the workspace changes', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});
            let workspaceChangedListener:
                | ((payload: {
                      workspace: {
                          id: string;
                          path: string;
                          createdAt: number;
                          lastActiveAt: number;
                      } | null;
                  }) => void)
                | undefined;
            mockAgentEventBus.on = vi.fn((eventName, listener) => {
                if (eventName === 'workspace:changed') {
                    workspaceChangedListener = listener as typeof workspaceChangedListener;
                }
                return mockAgentEventBus;
            }) as any;

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            await toolManager.setWorkspaceManager({
                getWorkspace: vi.fn().mockResolvedValue({
                    id: 'workspace-1',
                    path: '/tmp/workspace-one',
                    createdAt: 1,
                    lastActiveAt: 1,
                }),
            } as any);

            await toolManager.getAllTools();

            expect(workspaceChangedListener).toBeTypeOf('function');

            workspaceChangedListener?.({
                workspace: {
                    id: 'workspace-2',
                    path: '/tmp/workspace-two',
                    createdAt: 2,
                    lastActiveAt: 2,
                },
            });

            await toolManager.getAllTools();

            expect(mockMcpManager.getAllTools).toHaveBeenCalledTimes(2);
        });
    });

    describe('Tool Statistics Logic', () => {
        it('should calculate statistics correctly', async () => {
            const mcpTools = {
                tool1: { name: 'tool1', description: 'Tool 1', parameters: {} },
                tool2: { name: 'tool2', description: 'Tool 2', parameters: {} },
            };

            mockMcpManager.getAllTools = vi.fn().mockResolvedValue(mcpTools);

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const stats = await toolManager.getToolStats();

            expect(stats).toEqual({
                total: 2,
                mcp: 2,
                local: 0,
            });
        });

        it('should handle empty tool sets', async () => {
            mockMcpManager.getAllTools = vi.fn().mockResolvedValue({});

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const stats = await toolManager.getToolStats();

            expect(stats).toEqual({
                total: 0,
                mcp: 0,
                local: 0,
            });
        });

        it('should handle MCP errors gracefully in statistics', async () => {
            mockMcpManager.getAllTools = vi.fn().mockRejectedValue(new Error('MCP failed'));

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const stats = await toolManager.getToolStats();

            expect(stats).toEqual({
                total: 0,
                mcp: 0,
                local: 0,
            });
        });
    });

    describe('Tool Existence Checking Logic', () => {
        it('should check MCP tool existence correctly', async () => {
            mockMcpManager.getToolClient = vi.fn().mockReturnValue({});

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const exists = await toolManager.hasTool('mcp--file_read');

            expect(mockMcpManager.getToolClient).toHaveBeenCalledWith('file_read');
            expect(exists).toBe(true);
        });

        it('should return false for non-existent MCP tools', async () => {
            mockMcpManager.getToolClient = vi.fn().mockReturnValue(undefined);

            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const exists = await toolManager.hasTool('mcp--nonexistent');

            expect(exists).toBe(false);
        });

        it('should return false for tools without proper prefix', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const exists = await toolManager.hasTool('invalid_tool');

            expect(exists).toBe(false);
        });
    });

    describe('Error Propagation Logic', () => {
        it('should propagate MCP tool execution errors', async () => {
            const executionError = new Error('Tool execution failed');
            mockMcpManager.executeTool = vi.fn().mockRejectedValue(executionError);
            const toolExecutionStore = new InMemoryDextoStores().getStore('toolExecutions');

            const toolManager = new ToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger,
                createInMemorySessionToolPreferencesStore(mockLogger),
                toolExecutionStore
            );
            const executionIdentity = {
                runId: 'run-1',
                turnId: 'turn-1',
                modelStepId: 'step-1',
                toolCallId: 'test-call-id',
            };

            await expect(
                toolManager.executeTool('mcp--file_read', { path: '/test' }, 'test-call-id', {
                    sessionId: 'session-1',
                    executionIdentity,
                })
            ).rejects.toThrow('Tool execution failed');
            await expect(
                toolExecutionStore.get({ executionId: createToolExecutionId(executionIdentity) })
            ).resolves.toEqual(
                expect.objectContaining({
                    status: 'failed',
                    error: 'Tool execution failed',
                })
            );
        });

        it('should propagate approval manager errors', async () => {
            const approvalError = new Error('Approval request failed');
            mockApprovalManager.requestToolApproval = vi.fn().mockRejectedValue(approvalError);
            const toolExecutionStore = new InMemoryDextoStores().getStore('toolExecutions');

            const toolManager = new ToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger,
                createInMemorySessionToolPreferencesStore(mockLogger),
                toolExecutionStore
            );
            const executionIdentity = {
                runId: 'run-1',
                turnId: 'turn-1',
                modelStepId: 'step-1',
                toolCallId: 'test-call-id',
            };

            await expect(
                toolManager.executeTool('mcp--file_read', { path: '/test' }, 'test-call-id', {
                    sessionId: 'session-1',
                    executionIdentity,
                })
            ).rejects.toThrow('Approval request failed');
            await expect(
                toolExecutionStore.get({ executionId: createToolExecutionId(executionIdentity) })
            ).resolves.toEqual(
                expect.objectContaining({
                    status: 'failed',
                    error: 'Approval request failed',
                })
            );
        });
    });

    describe('Tool Policies (Allow Lists)', () => {
        beforeEach(() => {
            mockMcpManager.executeTool = vi.fn().mockResolvedValue('success');
            mockAllowedToolsProvider.isToolAllowed = vi.fn().mockResolvedValue(false);
        });

        it('allows tools in alwaysAllow without approval', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: ['mcp--filesystem--read_file'] },
                [],
                mockLogger
            );

            const result = await toolManager.executeTool(
                'mcp--filesystem--read_file',
                { path: '/test' },
                'test-call-id'
            );

            expect(result).toEqual(expect.objectContaining({ result: 'success' }));
            expect(mockApprovalManager.requestToolApproval).not.toHaveBeenCalled();
            expect(mockMcpManager.executeTool).toHaveBeenCalledWith(
                'filesystem--read_file',
                { path: '/test' },
                undefined
            );
        });

        it('checks dynamic allowed tools after the static allow list', async () => {
            mockAllowedToolsProvider.isToolAllowed = vi.fn().mockResolvedValue(true);
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const result = await toolManager.executeTool(
                'mcp--filesystem--read_file',
                { path: '/test' },
                'test-call-id'
            );

            expect(result).toEqual(expect.objectContaining({ result: 'success' }));
            expect(mockAllowedToolsProvider.isToolAllowed).toHaveBeenCalledWith(
                'mcp--filesystem--read_file',
                undefined
            );
            expect(mockApprovalManager.requestToolApproval).not.toHaveBeenCalled();
        });

        it('falls back to approval mode when no allow policy matches', async () => {
            mockApprovalManager.requestToolApproval = vi.fn().mockResolvedValue({
                approvalId: 'test-approval',
                status: 'approved',
                data: {},
            });
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: ['ask_user'] },
                [],
                mockLogger
            );

            const result = await toolManager.executeTool(
                'mcp--filesystem--read_file',
                { path: '/test' },
                'test-call-id'
            );

            expect(result).toEqual(
                expect.objectContaining({
                    result: 'success',
                    requireApproval: true,
                    approvalStatus: 'approved',
                })
            );
            expect(mockApprovalManager.requestToolApproval).toHaveBeenCalled();
        });

        it('auto-approve mode still executes tools when no allow policy matches', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'full-access',
                mockAgentEventBus,
                { alwaysAllow: [] },
                [],
                mockLogger
            );

            const result = await toolManager.executeTool(
                'mcp--filesystem--write_file',
                { path: '/test' },
                'test-call-id'
            );

            expect(result).toEqual(expect.objectContaining({ result: 'success' }));
            expect(mockApprovalManager.requestToolApproval).not.toHaveBeenCalled();
            expect(mockMcpManager.executeTool).toHaveBeenCalled();
        });

        it('applies allow policies to local tools', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: ['ask_user'] },
                [
                    {
                        id: 'ask_user',
                        description: 'Ask user',
                        inputSchema: z.object({}).strict(),
                        execute: vi.fn().mockResolvedValue('ok'),
                    },
                ] as any,
                mockLogger
            );
            toolManager.setToolExecutionContextFactory((baseContext) => baseContext);

            const result = await toolManager.executeTool('ask_user', {}, 'test-call-id');

            expect(result).toEqual(expect.objectContaining({ result: 'ok' }));
            expect(mockApprovalManager.requestToolApproval).not.toHaveBeenCalled();
        });

        it('matches exact and qualified MCP tool names in allow policies', async () => {
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: ['mcp--read_file', 'mcp--list_directory'] },
                [],
                mockLogger
            );

            await toolManager.executeTool('mcp--read_file', { path: '/test' }, 'call-1');
            expect(mockMcpManager.executeTool).toHaveBeenLastCalledWith(
                'read_file',
                { path: '/test' },
                undefined
            );

            await toolManager.executeTool(
                'mcp--filesystem--read_file',
                { path: '/test' },
                'call-2'
            );
            expect(mockMcpManager.executeTool).toHaveBeenLastCalledWith(
                'filesystem--read_file',
                { path: '/test' },
                undefined
            );

            await toolManager.executeTool('mcp--server2--list_directory', {}, 'call-3');
            expect(mockMcpManager.executeTool).toHaveBeenLastCalledWith(
                'server2--list_directory',
                {},
                undefined
            );
            expect(mockApprovalManager.requestToolApproval).not.toHaveBeenCalled();
        });

        it('does not match unrelated tools with similar names', async () => {
            mockApprovalManager.requestToolApproval = vi.fn().mockResolvedValue({
                approvalId: 'test-approval',
                status: 'approved',
                data: {},
            });
            const toolManager = createToolManager(
                mockMcpManager,
                mockApprovalManager,
                mockAllowedToolsProvider,
                'asks-you',
                mockAgentEventBus,
                { alwaysAllow: ['mcp--read_file'] },
                [],
                mockLogger
            );

            const result = await toolManager.executeTool(
                'mcp--read_file_metadata',
                {},
                'test-call-id'
            );

            expect(result).toEqual(
                expect.objectContaining({
                    result: 'success',
                    requireApproval: true,
                    approvalStatus: 'approved',
                })
            );
            expect(mockApprovalManager.requestToolApproval).toHaveBeenCalled();
        });
    });

    describe('Session Auto-Approve Tools (Skill allowed-tools)', () => {
        describe('Basic CRUD Operations', () => {
            it('should set and get session auto-approve tools', () => {
                const toolManager = createToolManager(
                    mockMcpManager,
                    mockApprovalManager,
                    mockAllowedToolsProvider,
                    'asks-you',
                    mockAgentEventBus,
                    { alwaysAllow: [] },
                    [],
                    mockLogger
                );

                const sessionId = 'test-session-123';
                const tools = ['bash_exec', 'mcp--read_file'];

                toolManager.setSessionAutoApproveTools(sessionId, tools);

                expect(toolManager.hasSessionAutoApproveTools(sessionId)).toBe(true);
                expect(toolManager.getSessionAutoApproveTools(sessionId)).toEqual(tools);
            });

            it('should normalize local tool aliases when setting auto-approve tools', () => {
                const toolManager = createToolManager(
                    mockMcpManager,
                    mockApprovalManager,
                    mockAllowedToolsProvider,
                    'asks-you',
                    mockAgentEventBus,
                    { alwaysAllow: [] },
                    [
                        {
                            id: 'bash_exec',
                            aliases: ['bash'],
                            description: 'Test bash tool',
                            inputSchema: z.object({}).strict(),
                            execute: () => null,
                        },
                    ],
                    mockLogger
                );

                const sessionId = 'test-session-123';
                toolManager.setSessionAutoApproveTools(sessionId, ['BASH']);

                expect(toolManager.getSessionAutoApproveTools(sessionId)).toEqual(['bash_exec']);
            });

            it('should return false/undefined for non-existent sessions', () => {
                const toolManager = createToolManager(
                    mockMcpManager,
                    mockApprovalManager,
                    mockAllowedToolsProvider,
                    'asks-you',
                    mockAgentEventBus,
                    { alwaysAllow: [] },
                    [],
                    mockLogger
                );

                expect(toolManager.hasSessionAutoApproveTools('non-existent')).toBe(false);
                expect(toolManager.getSessionAutoApproveTools('non-existent')).toBeUndefined();
            });

            it('should clear session auto-approve tools', () => {
                const toolManager = createToolManager(
                    mockMcpManager,
                    mockApprovalManager,
                    mockAllowedToolsProvider,
                    'asks-you',
                    mockAgentEventBus,
                    { alwaysAllow: [] },
                    [],
                    mockLogger
                );

                const sessionId = 'test-session-123';
                toolManager.setSessionAutoApproveTools(sessionId, ['bash_exec']);

                expect(toolManager.hasSessionAutoApproveTools(sessionId)).toBe(true);

                toolManager.clearSessionAutoApproveTools(sessionId);

                expect(toolManager.hasSessionAutoApproveTools(sessionId)).toBe(false);
                expect(toolManager.getSessionAutoApproveTools(sessionId)).toBeUndefined();
            });

            it('should handle multiple sessions independently', () => {
                const toolManager = createToolManager(
                    mockMcpManager,
                    mockApprovalManager,
                    mockAllowedToolsProvider,
                    'asks-you',
                    mockAgentEventBus,
                    { alwaysAllow: [] },
                    [],
                    mockLogger
                );

                const session1 = 'session-1';
                const session2 = 'session-2';

                toolManager.setSessionAutoApproveTools(session1, ['bash_exec']);
                toolManager.setSessionAutoApproveTools(session2, [
                    'mcp--read_file',
                    'mcp--write_file',
                ]);

                expect(toolManager.getSessionAutoApproveTools(session1)).toEqual(['bash_exec']);
                expect(toolManager.getSessionAutoApproveTools(session2)).toEqual([
                    'mcp--read_file',
                    'mcp--write_file',
                ]);

                // Clearing one session should not affect the other
                toolManager.clearSessionAutoApproveTools(session1);

                expect(toolManager.hasSessionAutoApproveTools(session1)).toBe(false);
                expect(toolManager.hasSessionAutoApproveTools(session2)).toBe(true);
            });

            it('should overwrite existing tools when setting again', () => {
                const toolManager = createToolManager(
                    mockMcpManager,
                    mockApprovalManager,
                    mockAllowedToolsProvider,
                    'asks-you',
                    mockAgentEventBus,
                    { alwaysAllow: [] },
                    [],
                    mockLogger
                );

                const sessionId = 'test-session';
                toolManager.setSessionAutoApproveTools(sessionId, ['tool1']);
                toolManager.setSessionAutoApproveTools(sessionId, ['tool2', 'tool3']);

                expect(toolManager.getSessionAutoApproveTools(sessionId)).toEqual([
                    'tool2',
                    'tool3',
                ]);
            });

            it('should clear auto-approvals when setting empty array', () => {
                const toolManager = createToolManager(
                    mockMcpManager,
                    mockApprovalManager,
                    mockAllowedToolsProvider,
                    'asks-you',
                    mockAgentEventBus,
                    { alwaysAllow: [] },
                    [],
                    mockLogger
                );

                const sessionId = 'test-session';

                // First set some tools
                toolManager.setSessionAutoApproveTools(sessionId, ['bash_exec']);
                expect(toolManager.hasSessionAutoApproveTools(sessionId)).toBe(true);

                // Setting empty array should clear auto-approvals
                toolManager.setSessionAutoApproveTools(sessionId, []);

                expect(toolManager.hasSessionAutoApproveTools(sessionId)).toBe(false);
                expect(toolManager.getSessionAutoApproveTools(sessionId)).toBeUndefined();
            });

            it('should not keep an empty user auto-approve key when restored state has no tools', async () => {
                const emptyPreferencesStore = {
                    load: vi.fn().mockResolvedValue({
                        userAutoApproveTools: [],
                        disabledTools: [],
                    } satisfies SessionToolPreferences),
                    save: vi.fn().mockResolvedValue(undefined),
                    delete: vi.fn().mockResolvedValue(undefined),
                };
                const toolManager = new ToolManager(
                    mockMcpManager,
                    mockApprovalManager,
                    mockAllowedToolsProvider,
                    'asks-you',
                    mockAgentEventBus,
                    { alwaysAllow: [] },
                    [],
                    mockLogger,
                    emptyPreferencesStore as unknown as ConstructorParameters<
                        typeof ToolManager
                    >[8],
                    new InMemoryDextoStores().getStore('toolExecutions')
                );

                await toolManager.restoreSessionState('restored-session');

                expect(toolManager.hasSessionUserAutoApproveTools('restored-session')).toBe(false);
                expect(
                    toolManager.getSessionUserAutoApproveTools('restored-session')
                ).toBeUndefined();
            });

            it('should serialize deleteSessionState with in-flight preference persistence', async () => {
                const sessionId = 'locked-delete-session';
                const saveStarted = createDeferred<void>();
                const releaseSave = createDeferred<void>();
                const persistedPreferences = new Map<string, SessionToolPreferences>();
                const emptyPreferences: SessionToolPreferences = {
                    userAutoApproveTools: [],
                    disabledTools: [],
                };
                const controlledStore = {
                    load: vi.fn().mockImplementation(async (requestedSessionId: string) => {
                        return structuredClone(
                            persistedPreferences.get(requestedSessionId) ?? emptyPreferences
                        );
                    }),
                    save: vi
                        .fn()
                        .mockImplementation(
                            async (
                                requestedSessionId: string,
                                preferences: SessionToolPreferences
                            ) => {
                                saveStarted.resolve();
                                await releaseSave.promise;
                                persistedPreferences.set(
                                    requestedSessionId,
                                    structuredClone(preferences)
                                );
                            }
                        ),
                    delete: vi.fn().mockImplementation(async (requestedSessionId: string) => {
                        persistedPreferences.delete(requestedSessionId);
                    }),
                };
                const toolManager = new ToolManager(
                    mockMcpManager,
                    mockApprovalManager,
                    mockAllowedToolsProvider,
                    'asks-you',
                    mockAgentEventBus,
                    { alwaysAllow: [] },
                    [],
                    mockLogger,
                    controlledStore as unknown as ConstructorParameters<typeof ToolManager>[8],
                    new InMemoryDextoStores().getStore('toolExecutions')
                );

                const setDisabledPromise = toolManager.setSessionDisabledTools(sessionId, [
                    'bash_exec',
                ]);
                await saveStarted.promise;

                let deleteFinished = false;
                const deletePromise = toolManager.deleteSessionState(sessionId).then(() => {
                    deleteFinished = true;
                });

                await Promise.resolve();
                expect(deleteFinished).toBe(false);

                releaseSave.resolve();
                await setDisabledPromise;
                await deletePromise;

                expect(
                    persistedPreferences.get(sessionId) ?? {
                        userAutoApproveTools: [],
                        disabledTools: [],
                    }
                ).toEqual(emptyPreferences);
                expect(toolManager.getDisabledTools(sessionId)).toEqual([]);
            });

            it('should merge tools when adding to session auto-approve list', () => {
                const toolManager = createToolManager(
                    mockMcpManager,
                    mockApprovalManager,
                    mockAllowedToolsProvider,
                    'asks-you',
                    mockAgentEventBus,
                    { alwaysAllow: [] },
                    [],
                    mockLogger
                );

                const sessionId = 'test-session';
                toolManager.setSessionAutoApproveTools(sessionId, ['tool1']);
                toolManager.addSessionAutoApproveTools(sessionId, ['tool2', 'tool1']);

                expect(toolManager.getSessionAutoApproveTools(sessionId)).toEqual([
                    'tool1',
                    'tool2',
                ]);
            });

            it('should normalize aliases and ignore duplicates when adding auto-approve tools', () => {
                const toolManager = createToolManager(
                    mockMcpManager,
                    mockApprovalManager,
                    mockAllowedToolsProvider,
                    'asks-you',
                    mockAgentEventBus,
                    { alwaysAllow: [] },
                    [
                        {
                            id: 'bash_exec',
                            aliases: ['bash'],
                            description: 'Test bash tool',
                            inputSchema: z.object({}).strict(),
                            execute: () => null,
                        },
                    ],
                    mockLogger
                );

                const sessionId = 'test-session';
                toolManager.setSessionAutoApproveTools(sessionId, ['bash_exec']);
                toolManager.addSessionAutoApproveTools(sessionId, ['BASH', 'bash_exec']);

                expect(toolManager.getSessionAutoApproveTools(sessionId)).toEqual(['bash_exec']);
            });
        });

        describe('Auto-Approve Precedence', () => {
            it('should auto-approve tools in session auto-approve list', async () => {
                (mockMcpManager.getAllTools as ReturnType<typeof vi.fn>).mockResolvedValue({
                    test_tool: {
                        name: 'test_tool',
                        description: 'A test tool',
                        inputSchema: {},
                    },
                });
                (mockMcpManager.executeTool as ReturnType<typeof vi.fn>).mockResolvedValue(
                    'success'
                );

                const toolManager = createToolManager(
                    mockMcpManager,
                    mockApprovalManager,
                    mockAllowedToolsProvider,
                    'asks-you', // Manual mode - normally requires approval
                    mockAgentEventBus,
                    { alwaysAllow: [] },
                    [],
                    mockLogger
                );

                const sessionId = 'test-session';
                toolManager.setSessionAutoApproveTools(sessionId, ['mcp--test_tool']);

                // Execute tool with sessionId
                await toolManager.executeTool('mcp--test_tool', {}, 'call-1', { sessionId });

                // Should NOT have requested approval (auto-approved by session config)
                expect(mockApprovalManager.requestToolApproval).not.toHaveBeenCalled();
                expect(mockMcpManager.executeTool).toHaveBeenCalledWith('test_tool', {}, sessionId);
            });

            it('should still require approval for tools NOT in session auto-approve list', async () => {
                (mockMcpManager.getAllTools as ReturnType<typeof vi.fn>).mockResolvedValue({
                    allowed_tool: {
                        name: 'allowed_tool',
                        description: 'Allowed tool',
                        inputSchema: {},
                    },
                    other_tool: {
                        name: 'other_tool',
                        description: 'Other tool',
                        inputSchema: {},
                    },
                });
                (mockMcpManager.executeTool as ReturnType<typeof vi.fn>).mockResolvedValue(
                    'success'
                );

                const toolManager = createToolManager(
                    mockMcpManager,
                    mockApprovalManager,
                    mockAllowedToolsProvider,
                    'asks-you',
                    mockAgentEventBus,
                    { alwaysAllow: [] },
                    [],
                    mockLogger
                );

                const sessionId = 'test-session';
                toolManager.setSessionAutoApproveTools(sessionId, ['mcp--allowed_tool']);

                // Execute a tool NOT in the auto-approve list
                await toolManager.executeTool('mcp--other_tool', {}, 'call-1', { sessionId });

                // Should have requested approval
                expect(mockApprovalManager.requestToolApproval).toHaveBeenCalled();
            });

            it('should not auto-approve if sessionId does not match', async () => {
                (mockMcpManager.getAllTools as ReturnType<typeof vi.fn>).mockResolvedValue({
                    test_tool: {
                        name: 'test_tool',
                        description: 'A test tool',
                        inputSchema: {},
                    },
                });
                (mockMcpManager.executeTool as ReturnType<typeof vi.fn>).mockResolvedValue(
                    'success'
                );

                const toolManager = createToolManager(
                    mockMcpManager,
                    mockApprovalManager,
                    mockAllowedToolsProvider,
                    'asks-you',
                    mockAgentEventBus,
                    { alwaysAllow: [] },
                    [],
                    mockLogger
                );

                // Set auto-approve for session-1
                toolManager.setSessionAutoApproveTools('session-1', ['mcp--test_tool']);

                // Execute with different session
                await toolManager.executeTool('mcp--test_tool', {}, 'call-1', {
                    sessionId: 'session-2',
                });

                // Should have requested approval (different session)
                expect(mockApprovalManager.requestToolApproval).toHaveBeenCalled();
            });

            it('should not auto-approve when no sessionId provided', async () => {
                (mockMcpManager.getAllTools as ReturnType<typeof vi.fn>).mockResolvedValue({
                    test_tool: {
                        name: 'test_tool',
                        description: 'A test tool',
                        inputSchema: {},
                    },
                });
                (mockMcpManager.executeTool as ReturnType<typeof vi.fn>).mockResolvedValue(
                    'success'
                );

                const toolManager = createToolManager(
                    mockMcpManager,
                    mockApprovalManager,
                    mockAllowedToolsProvider,
                    'asks-you',
                    mockAgentEventBus,
                    { alwaysAllow: [] },
                    [],
                    mockLogger
                );

                toolManager.setSessionAutoApproveTools('session-1', ['mcp--test_tool']);

                // Execute without sessionId
                await toolManager.executeTool('mcp--test_tool', {}, 'call-1');

                // Should have requested approval (no sessionId means no session auto-approve)
                expect(mockApprovalManager.requestToolApproval).toHaveBeenCalled();
            });
        });
    });
});
