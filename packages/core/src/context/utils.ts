import {
    type AssistantMessage,
    InternalMessage,
    TextPart,
    ImagePart,
    FilePart,
    ResourcePart,
    UIResourcePart,
    ContentPart,
    SanitizedToolResult,
    ToolMessage,
    isToolMessage,
} from './types.js';
import { clonePromptContentPart } from './content-clone.js';
import { isValidDisplayData, type ToolDisplayData } from '../tools/display-types.js';
import type { Logger } from '../logger/v2/types.js';
import {
    DEFAULT_MODEL_REGISTRY,
    validateModelFileSupport,
    type LLMContext,
    type LLMProvider,
    type ModelRegistry,
} from '@dexto/llm';
import { safeStringify } from '../utils/safe-stringify.js';
import { getFileMediaKind, getResourceKind } from './media-helpers.js';
import type { ArtifactData } from '../storage/artifacts/types.js';

// Tunable heuristics and shared constants
const MIN_BASE64_HEURISTIC_LENGTH = 512; // Below this length, treat as regular text

/** Shown to the model in place of a tool result that was pruned to free context space. */
export function buildPrunedToolResultPlaceholder(toolCallId: string): string {
    return `[Tool result cleared to free context space. Read it again with tool_output_read({ "id": "${toolCallId}" }) instead of re-running the tool.]`;
}

type ToolBlobNamingOptions = {
    toolName?: string;
    toolCallId?: string;
};

const MIN_TOOL_INLINE_MEDIA_BYTES = 1024;

type InlineMediaKind = 'image' | 'file';

type InlineMediaHint = {
    index: number;
    kind: InlineMediaKind;
    mimeType: string;
    approxBytes: number;
    data: string | Buffer;
    filename?: string | undefined;
};

export interface NormalizedToolResult {
    parts: Array<TextPart | ImagePart | FilePart>;
    uiResources: UIResourcePart[];
    inlineMedia: InlineMediaHint[];
}

interface PersistToolMediaOptions {
    artifactStore?: import('../storage/artifacts/types.js').ArtifactStore;
    toolName?: string;
    toolCallId?: string;
}

interface PersistToolMediaResult {
    parts: Array<TextPart | ImagePart | FilePart>;
    uiResources: UIResourcePart[];
    resources?: SanitizedToolResult['resources'];
}

function slugifyForFilename(value: string, maxLength = 48): string | null {
    if (!value) return null;
    const slug = value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    if (!slug) return null;
    return slug.length > maxLength ? slug.slice(0, maxLength) : slug;
}

function inferExtensionFromMime(mimeType: string | undefined, fallback: string): string {
    if (!mimeType) return fallback;
    const subtype = mimeType.split('/')[1]?.split(';')[0]?.split('+')[0];
    if (!subtype) return fallback;
    const clean = subtype.replace(/[^a-z0-9]/gi, '').toLowerCase();
    return clean || fallback;
}

function sanitizeExistingFilename(filename: string): string {
    return filename.replace(/[^a-zA-Z0-9._-]+/g, '-');
}

function generateUniqueSuffix(): string {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function clonePart(part: TextPart | ImagePart | FilePart): TextPart | ImagePart | FilePart {
    return clonePromptContentPart(part);
}

function coerceContentToParts(
    content: ContentPart[] | null
): Array<TextPart | ImagePart | FilePart> {
    if (content == null) {
        return [];
    }

    const normalized: Array<TextPart | ImagePart | FilePart> = [];
    for (const item of content) {
        // Filter out UIResourcePart - only keep ContentPart types
        if (item.type === 'ui-resource') {
            continue;
        }
        if (item.type === 'text') {
            normalized.push({ type: 'text', text: item.text });
        } else if (item.type === 'image') {
            const cloned: ImagePart = {
                type: 'image',
                image: item.image,
            };
            if (item.mimeType) {
                cloned.mimeType = item.mimeType;
            }
            normalized.push(cloned);
        } else if (item.type === 'file') {
            const cloned: FilePart = {
                type: 'file',
                data: item.data,
                mimeType: item.mimeType ?? 'application/octet-stream',
            };
            if (item.filename) {
                cloned.filename = item.filename;
            }
            normalized.push(cloned);
        } else if (item.type === 'resource') {
            continue;
        }
    }
    return normalized;
}

function normalizeResourceUriForRead(uri: string): string {
    if (
        uri.startsWith('blob:') ||
        uri.startsWith('mcp:') ||
        uri.startsWith('fs://') ||
        uri.startsWith('http://') ||
        uri.startsWith('https://')
    ) {
        return uri;
    }

    if (uri.startsWith('/') || /^[A-Za-z]:[\\/]/.test(uri)) {
        return `fs://${uri.replace(/\\/g, '/')}`;
    }

    return uri;
}

function buildResourceAnchorText(part: ResourcePart): string {
    const label =
        part.kind === 'image'
            ? 'Attached image'
            : part.kind === 'audio'
              ? 'Attached audio'
              : part.kind === 'video'
                ? 'Attached video'
                : 'Attached file';
    const nameSuffix = part.name && part.name !== part.uri ? ` (${part.name})` : '';
    return `${label}: ${part.uri}${nameSuffix}`;
}

function detectInlineMedia(
    part: TextPart | ImagePart | FilePart,
    index: number
): InlineMediaHint | null {
    if (part.type === 'text') {
        return null;
    }

    if (part.type === 'image') {
        const value = part.image;
        const mimeType = part.mimeType ?? 'image/jpeg';
        if (typeof value === 'string') {
            if (value.startsWith('@blob:')) return null;
            if (
                value.startsWith('http://') ||
                value.startsWith('https://') ||
                value.startsWith('blob:')
            ) {
                return null;
            }
            if (isLikelyBase64String(value, 128)) {
                return {
                    index,
                    kind: 'image',
                    mimeType,
                    approxBytes: base64LengthToBytes(value.length),
                    data: value,
                };
            }
        } else if (value instanceof Buffer) {
            return {
                index,
                kind: 'image',
                mimeType,
                approxBytes: value.length,
                data: value,
            };
        } else if (value instanceof Uint8Array) {
            const buffer = Buffer.from(value);
            return {
                index,
                kind: 'image',
                mimeType,
                approxBytes: buffer.length,
                data: buffer,
            };
        } else if (value instanceof ArrayBuffer) {
            const buffer = Buffer.from(new Uint8Array(value));
            return {
                index,
                kind: 'image',
                mimeType,
                approxBytes: buffer.length,
                data: buffer,
            };
        }
        return null;
    }

    const data = part.data;
    const mimeType = part.mimeType ?? 'application/octet-stream';
    const filename = part.filename;

    if (typeof data === 'string') {
        if (data.startsWith('@blob:')) return null;
        if (data.startsWith('http://') || data.startsWith('https://') || data.startsWith('blob:')) {
            return null;
        }
        if (data.startsWith('data:')) {
            const parsed = parseDataUri(data);
            if (parsed) {
                return {
                    index,
                    kind: 'file',
                    mimeType: parsed.mediaType,
                    approxBytes: base64LengthToBytes(parsed.base64.length),
                    data: parsed.base64,
                    filename,
                };
            }
        }
        if (isLikelyBase64String(data, 128)) {
            return {
                index,
                kind: 'file',
                mimeType,
                approxBytes: base64LengthToBytes(data.length),
                data,
                filename,
            };
        }
    } else if (data instanceof Buffer) {
        return {
            index,
            kind: 'file',
            mimeType,
            approxBytes: data.length,
            data,
            filename,
        };
    } else if (data instanceof Uint8Array) {
        const buffer = Buffer.from(data);
        return {
            index,
            kind: 'file',
            mimeType,
            approxBytes: buffer.length,
            data: buffer,
            filename,
        };
    } else if (data instanceof ArrayBuffer) {
        const buffer = Buffer.from(new Uint8Array(data));
        return {
            index,
            kind: 'file',
            mimeType,
            approxBytes: buffer.length,
            data: buffer,
            filename,
        };
    }

    return null;
}

function buildToolBlobName(
    kind: 'output' | 'image' | 'file',
    mimeType: string | undefined,
    options: ToolBlobNamingOptions | undefined,
    preferredName?: string
): string {
    if (preferredName) {
        return sanitizeExistingFilename(preferredName);
    }

    const toolSegment = slugifyForFilename(options?.toolName ?? '', 40);
    const callSegment = slugifyForFilename(options?.toolCallId ?? '', 16);
    const parts = ['tool'];
    if (toolSegment) parts.push(toolSegment);
    if (callSegment) parts.push(callSegment);
    parts.push(kind);
    const ext = inferExtensionFromMime(
        mimeType,
        kind === 'image' ? 'jpg' : kind === 'file' ? 'bin' : 'bin'
    );
    const unique = generateUniqueSuffix();
    return `${parts.join('-')}-${unique}.${ext}`;
}

async function resolveBlobReferenceToParts(
    resourceUri: string,
    resourceManager: import('../resources/index.js').ResourceManager,
    logger: Logger,
    allowedMediaTypes?: string[],
    expandMatchingMedia = true
): Promise<Array<TextPart | ImagePart | FilePart>> {
    try {
        let urlArtifact: ArtifactData | null = null;
        try {
            urlArtifact = await resourceManager
                .getArtifactStore()
                .retrieve({ reference: resourceUri, format: 'url' });
        } catch {
            // Stores without provider-readable URLs retain the base64 resource path below.
        }
        const urlMimeType = urlArtifact?.metadata.mimeType;
        const shouldPlaceholderForUrlMedia =
            urlMimeType !== undefined &&
            ((!expandMatchingMedia && isBinaryMediaMimeType(urlMimeType)) ||
                (allowedMediaTypes !== undefined &&
                    !matchesAnyMimePattern(urlMimeType, allowedMediaTypes)));

        if (urlArtifact !== null && shouldPlaceholderForUrlMedia) {
            return [
                {
                    type: 'text',
                    text: generateMediaPlaceholder({
                        mimeType: urlArtifact.metadata.mimeType,
                        size: urlArtifact.metadata.size,
                        ...(urlArtifact.metadata.originalName === undefined
                            ? {}
                            : { originalName: urlArtifact.metadata.originalName }),
                    }),
                },
            ];
        }

        if (
            urlArtifact?.format === 'url' &&
            (urlArtifact.data.startsWith('https://') || urlArtifact.data.startsWith('http://')) &&
            urlMimeType?.startsWith('image/')
        ) {
            return [
                {
                    type: 'image',
                    image: urlArtifact.data,
                    mimeType: urlMimeType,
                },
            ];
        }

        const result = await resourceManager.read(normalizeResourceUriForRead(resourceUri));
        const mimeType = result.contents[0]?.mimeType;
        const metadata = result._meta as { size?: number; originalName?: string } | undefined;

        const shouldPlaceholderForUnsupportedMedia =
            mimeType !== undefined &&
            allowedMediaTypes !== undefined &&
            !matchesAnyMimePattern(mimeType, allowedMediaTypes);
        const shouldPlaceholderForRetainedHistoryMedia =
            mimeType !== undefined && isBinaryMediaMimeType(mimeType) && !expandMatchingMedia;

        if (
            mimeType &&
            (shouldPlaceholderForUnsupportedMedia || shouldPlaceholderForRetainedHistoryMedia)
        ) {
            const placeholderMetadata: {
                mimeType: string;
                size: number;
                originalName?: string;
            } = {
                mimeType,
                size: metadata?.size ?? 0,
            };
            if (metadata?.originalName) {
                placeholderMetadata.originalName = metadata.originalName;
            }
            const placeholder = generateMediaPlaceholder(placeholderMetadata);
            return [{ type: 'text', text: placeholder }];
        }

        const parts: Array<TextPart | ImagePart | FilePart> = [];

        for (const item of result.contents ?? []) {
            if (!item || typeof item !== 'object') {
                continue;
            }

            if (typeof (item as { text?: unknown }).text === 'string') {
                parts.push({ type: 'text', text: (item as { text: string }).text });
                continue;
            }

            const base64Data =
                'blob' in item && typeof item.blob === 'string'
                    ? item.blob
                    : 'data' in item && typeof (item as any).data === 'string'
                      ? (item as any).data
                      : undefined;
            const mimeType = typeof item.mimeType === 'string' ? item.mimeType : undefined;
            if (!base64Data || !mimeType) {
                continue;
            }

            const resolvedMime = mimeType ?? 'application/octet-stream';

            if (resolvedMime.startsWith('image/')) {
                // Return raw base64, NOT data URI format
                // LLM APIs (Anthropic, OpenAI, etc.) expect raw base64, not data:... URIs
                const imagePart: ImagePart = {
                    type: 'image',
                    image: base64Data,
                    mimeType: resolvedMime,
                };
                parts.push(imagePart);
                continue;
            }

            // Return raw base64 for all file types - mimeType is provided separately
            // LLM APIs expect raw base64, not data:... URIs
            const filePart: FilePart = {
                type: 'file',
                data: base64Data,
                mimeType: resolvedMime,
            };
            const itemWithFilename = item as any;
            if (
                typeof itemWithFilename.filename === 'string' &&
                itemWithFilename.filename.length > 0
            ) {
                filePart.filename = itemWithFilename.filename;
            } else if (typeof result._meta?.originalName === 'string') {
                filePart.filename = result._meta.originalName;
            }
            parts.push(filePart);
        }

        if (parts.length === 0) {
            const fallbackName =
                (typeof result._meta?.originalName === 'string' && result._meta.originalName) ||
                resourceUri;
            parts.push({ type: 'text', text: `[Attachment: ${fallbackName}]` });
        }

        return parts;
    } catch (error) {
        // logger is not available in this utility function
        logger.warn(`Failed to resolve blob reference ${resourceUri}: ${String(error)}`);
        return [{ type: 'text', text: `[Attachment unavailable: ${resourceUri}]` }];
    }
}

// ============= TOKEN ESTIMATION =============
// These functions provide rough token estimates using heuristics.
// Used for context management, compaction decisions, and UI display.
// Actual token counts come from the LLM API response.

/**
 * Estimate tokens for a text string.
 * Uses the common heuristic of ~4 characters per token.
 */
export function estimateStringTokens(text: string): number {
    if (!text) return 0;
    return Math.round(text.length / 4);
}

/**
 * Estimate tokens for an image.
 * Images use a fixed token budget regardless of dimensions.
 * Based on typical LLM pricing (~1000 tokens per image).
 */
export function estimateImageTokens(): number {
    return 1000;
}

/**
 * Estimate tokens for a file based on its content.
 * If content is available, estimates based on text length.
 * Falls back to a default estimate if no content provided.
 */
export function estimateFileTokens(content?: string): number {
    if (content) {
        return estimateStringTokens(content);
    }
    // Fallback for when content is not available
    return 1000;
}

/**
 * Estimate tokens for a content part (text, image, or file).
 */
export function estimateContentPartTokens(part: ContentPart): number {
    if (part.type === 'text') {
        return estimateStringTokens(part.text);
    }
    if (part.type === 'image') {
        return estimateImageTokens();
    }
    if (part.type === 'file') {
        // File parts use a simple fallback since:
        // 1. After first LLM call, we use actual token counts for the bulk of estimation
        // 2. This only affects the "new messages" delta and /context display
        // 3. File attachments in tool results are relatively rare
        return 1000;
    }
    if (part.type === 'resource') {
        return part.kind === 'text' ? 250 : 1000;
    }
    return 0;
}

/**
 * Estimate tokens for an array of messages.
 * Used for telemetry/logging only - actual token counts come from the LLM API.
 */
export function estimateMessagesTokens(messages: readonly InternalMessage[]): number {
    let total = 0;
    for (const msg of messages) {
        if (!Array.isArray(msg.content)) continue;
        for (const part of msg.content) {
            total += estimateContentPartTokens(part);
        }
    }
    return total;
}

/**
 * Tool definition interface for token estimation.
 * Matches the structure used by both ToolManager and getContextTokenEstimate.
 */
export interface ToolDefinition {
    name?: string;
    description?: string;
    parameters?: unknown;
}

/**
 * Estimate tokens for tool definitions.
 * Returns both total and per-tool breakdown for UI display.
 */
export function estimateToolsTokens(tools: Record<string, ToolDefinition>): {
    total: number;
    perTool: Array<{ name: string; tokens: number }>;
} {
    const perTool: Array<{ name: string; tokens: number }> = [];
    let total = 0;
    for (const [key, tool] of Object.entries(tools)) {
        const toolName = tool.name || key;
        const toolDescription = tool.description || '';
        const toolSchema = JSON.stringify(tool.parameters || {});
        const tokens = estimateStringTokens(toolName + toolDescription + toolSchema);
        perTool.push({ name: toolName, tokens });
        total += tokens;
    }
    return { total, perTool };
}

/**
 * Result of context token estimation with breakdown.
 */
export interface ContextTokenEstimate {
    /** Total estimated tokens */
    total: number;
    /** Breakdown by category */
    breakdown: {
        systemPrompt: number;
        messages: number;
        tools: {
            total: number;
            perTool: Array<{ name: string; tokens: number }>;
        };
    };
}

/**
 * Estimate total context tokens for LLM calls.
 * This is the single source of truth for context token estimation,
 * used by both /context overlay and compaction pre-check.
 *
 * IMPORTANT: The `preparedHistory` parameter must be the result of
 * `ContextManager.prepareHistory()` or `getFormattedMessagesForLLM()`.
 * This ensures messages are properly filtered (compacted messages removed)
 * and pruned tool outputs are replaced with placeholders.
 *
 * @param systemPrompt The system prompt string
 * @param preparedHistory Message history AFTER filterCompacted and pruning
 * @param tools Optional tool definitions - if not provided, tools are not counted
 * @returns Token estimate with total and breakdown
 */
export function estimateContextTokens(
    systemPrompt: string,
    preparedHistory: readonly InternalMessage[],
    tools?: Record<string, ToolDefinition>
): ContextTokenEstimate {
    const systemPromptTokens = estimateStringTokens(systemPrompt);
    const messagesTokens = estimateMessagesTokens(preparedHistory);
    const toolsEstimate = tools ? estimateToolsTokens(tools) : { total: 0, perTool: [] };

    return {
        total: systemPromptTokens + toolsEstimate.total + messagesTokens,
        breakdown: {
            systemPrompt: systemPromptTokens,
            messages: messagesTokens,
            tools: toolsEstimate,
        },
    };
}

/**
 * Extracts image data (base64 or URL) from an ImagePart or raw buffer.
 * @param imagePart The image part containing image data
 * @returns Base64-encoded string or URL string
 */
export function getImageData(
    imagePart: {
        image: string | Uint8Array | Buffer | ArrayBuffer | URL;
    },
    logger: Logger
): string {
    const { image } = imagePart;
    if (typeof image === 'string') {
        return image;
    } else if (image instanceof Buffer) {
        return image.toString('base64');
    } else if (image instanceof Uint8Array) {
        return Buffer.from(image).toString('base64');
    } else if (image instanceof ArrayBuffer) {
        return Buffer.from(new Uint8Array(image)).toString('base64');
    } else if (image instanceof URL) {
        return image.toString();
    }
    logger.warn(`Unexpected image data type in getImageData: ${typeof image}`);
    return '';
}

/**
 * Extracts file data (base64 or URL) from a FilePart or raw buffer.
 * @param filePart The file part containing file data
 * @param logger Optional logger instance
 * @returns Base64-encoded string or URL string
 */
export function getFileData(
    filePart: {
        data: string | Uint8Array | Buffer | ArrayBuffer | URL;
    },
    logger: Logger
): string {
    const { data } = filePart;
    if (typeof data === 'string') {
        return data;
    } else if (data instanceof Buffer) {
        return data.toString('base64');
    } else if (data instanceof Uint8Array) {
        return Buffer.from(data).toString('base64');
    } else if (data instanceof ArrayBuffer) {
        return Buffer.from(new Uint8Array(data)).toString('base64');
    } else if (data instanceof URL) {
        return data.toString();
    }
    logger.warn(`Unexpected file data type in getFileData: ${typeof data}`);
    return '';
}

/**
 * Extracts image data with blob resolution support.
 * If the image is a blob reference, resolves it from the resource manager.
 * @param imagePart The image part containing image data or blob reference
 * @param resourceManager Resource manager for resolving blob references
 * @param logger Optional logger instance
 * @returns Promise<Base64-encoded string or URL string>
 */
export async function getImageDataWithBlobSupport(
    imagePart: {
        image: string | Uint8Array | Buffer | ArrayBuffer | URL;
    },
    resourceManager: import('../resources/index.js').ResourceManager,
    logger: Logger
): Promise<string> {
    const { image } = imagePart;

    // Check if it's a blob reference
    if (typeof image === 'string' && image.startsWith('@blob:')) {
        try {
            const uri = image.substring(1); // Remove @ prefix
            const resourceUri = uri.startsWith('blob:') ? uri : `blob:${uri}`;
            const result = await resourceManager.read(resourceUri);

            const firstContent = result.contents[0];
            if (
                firstContent &&
                'blob' in firstContent &&
                firstContent.blob &&
                typeof firstContent.blob === 'string'
            ) {
                return firstContent.blob;
            }
            logger.warn(`Blob reference ${image} did not contain blob data`);
        } catch (error) {
            logger.warn(`Failed to resolve blob reference ${image}: ${String(error)}`);
        }
    }

    // Fallback to original behavior
    return getImageData(imagePart, logger);
}

/**
 * Extracts file data with blob resolution support.
 * If the data is a blob reference, resolves it from the resource manager.
 * @param filePart The file part containing file data or blob reference
 * @param resourceManager Resource manager for resolving blob references
 * @returns Promise<Base64-encoded string or URL string>
 */
export async function getFileDataWithBlobSupport(
    filePart: {
        data: string | Uint8Array | Buffer | ArrayBuffer | URL;
    },
    resourceManager: import('../resources/index.js').ResourceManager,
    logger: Logger
): Promise<string> {
    const { data } = filePart;

    // Check if it's a blob reference
    if (typeof data === 'string' && data.startsWith('@blob:')) {
        try {
            const uri = data.substring(1); // Remove @ prefix
            const resourceUri = uri.startsWith('blob:') ? uri : `blob:${uri}`;
            const result = await resourceManager.read(resourceUri);

            const firstContent = result.contents[0];
            if (
                firstContent &&
                'blob' in firstContent &&
                firstContent.blob &&
                typeof firstContent.blob === 'string'
            ) {
                return firstContent.blob;
            }
            logger.warn(`Blob reference ${data} did not contain blob data`);
        } catch (error) {
            logger.warn(`Failed to resolve blob reference ${data}: ${String(error)}`);
        }
    }

    // Fallback to original behavior
    return getFileData(filePart, logger);
}

/**
 * Helper: Expand blob references within a single text string.
 * Returns array of parts (text segments + resolved blobs).
 */
async function expandBlobsInText(
    text: string,
    resourceManager: import('../resources/index.js').ResourceManager,
    logger: Logger,
    allowedMediaTypes?: string[],
    expandMatchingMedia = true
): Promise<Array<TextPart | ImagePart | FilePart>> {
    if (!text.includes('@blob:')) {
        return [{ type: 'text', text }];
    }

    const blobRefPattern = /@blob:[a-f0-9-]+/g;
    const matches = [...text.matchAll(blobRefPattern)];

    if (matches.length === 0) {
        return [{ type: 'text', text }];
    }

    const resolvedCache = new Map<string, Array<TextPart | ImagePart | FilePart>>();
    const parts: Array<TextPart | ImagePart | FilePart> = [];
    let lastIndex = 0;

    for (const match of matches) {
        const matchIndex = match.index ?? 0;
        const token = match[0];
        if (matchIndex > lastIndex) {
            const segment = text.slice(lastIndex, matchIndex);
            if (segment.length > 0) {
                parts.push({ type: 'text', text: segment });
            }
        }

        const uri = token.substring(1); // Remove leading @
        const resourceUri = uri.startsWith('blob:') ? uri : `blob:${uri}`;

        let resolvedParts = resolvedCache.get(resourceUri);
        if (!resolvedParts) {
            resolvedParts = await resolveBlobReferenceToParts(
                resourceUri,
                resourceManager,
                logger,
                allowedMediaTypes,
                expandMatchingMedia
            );
            resolvedCache.set(resourceUri, resolvedParts);
        }

        if (resolvedParts.length > 0) {
            parts.push(...resolvedParts.map((p) => ({ ...p })));
        } else {
            parts.push({ type: 'text', text: token });
        }

        lastIndex = matchIndex + token.length;
    }

    if (lastIndex < text.length) {
        const trailing = text.slice(lastIndex);
        if (trailing.length > 0) {
            parts.push({ type: 'text', text: trailing });
        }
    }

    return parts.filter((p) => p.type !== 'text' || p.text.length > 0);
}

/**
 * Resolves blob references in message content to actual data.
 * Expands @blob:id references to their actual base64 content for LLM consumption.
 * Can optionally filter by MIME type patterns - unsupported types are replaced with descriptive placeholders.
 * Older binary media can also be demoted to placeholders while preserving text/blob expansion.
 *
 * @param content The message content that may contain blob references
 * @param resourceManager Resource manager for resolving blob references
 * @param allowedMediaTypes Optional array of MIME patterns (e.g., ["image/*", "application/pdf"]).
 *                          If provided, only matching blobs are expanded; others become placeholders.
 *                          If omitted, all blobs are expanded (legacy behavior).
 * @returns Promise<Resolved content with blob references expanded or replaced with placeholders>
 */
// Overload: null returns empty array
export async function expandBlobReferences(
    content: null,
    resourceManager: import('../resources/index.js').ResourceManager,
    logger: Logger,
    allowedMediaTypes?: string[],
    expandMatchingMedia?: boolean
): Promise<ContentPart[]>;
// Overload: ContentPart[] returns ContentPart[]
export async function expandBlobReferences(
    content: ContentPart[],
    resourceManager: import('../resources/index.js').ResourceManager,
    logger: Logger,
    allowedMediaTypes?: string[],
    expandMatchingMedia?: boolean
): Promise<ContentPart[]>;
// Overload: ContentPart[] | null (for InternalMessage['content'])
export async function expandBlobReferences(
    content: ContentPart[] | null,
    resourceManager: import('../resources/index.js').ResourceManager,
    logger: Logger,
    allowedMediaTypes?: string[],
    expandMatchingMedia?: boolean
): Promise<ContentPart[]>;
// Implementation
export async function expandBlobReferences(
    content: ContentPart[] | null,
    resourceManager: import('../resources/index.js').ResourceManager,
    logger: Logger,
    allowedMediaTypes?: string[],
    expandMatchingMedia = true
): Promise<ContentPart[]> {
    // Handle null/undefined content
    if (content == null || !Array.isArray(content)) {
        return [];
    }

    const expandedParts: Array<TextPart | ImagePart | FilePart | UIResourcePart> = [];

    for (const part of content) {
        // UIResourcePart doesn't have blob references - pass through unchanged
        if (part.type === 'ui-resource') {
            expandedParts.push(part);
            continue;
        }

        if (
            part.type === 'image' &&
            typeof part.image === 'string' &&
            part.image.startsWith('@blob:')
        ) {
            const uri = part.image.substring(1);
            const resourceUri = uri.startsWith('blob:') ? uri : `blob:${uri}`;
            const resolved = await resolveBlobReferenceToParts(
                resourceUri,
                resourceManager,
                logger,
                allowedMediaTypes,
                expandMatchingMedia
            );
            if (resolved.length > 0) {
                expandedParts.push(...resolved.map((p) => ({ ...p })));
            } else {
                expandedParts.push(part);
            }
            continue;
        }

        if (
            part.type === 'file' &&
            typeof part.data === 'string' &&
            part.data.startsWith('@blob:')
        ) {
            const uri = part.data.substring(1);
            const resourceUri = uri.startsWith('blob:') ? uri : `blob:${uri}`;
            const resolved = await resolveBlobReferenceToParts(
                resourceUri,
                resourceManager,
                logger,
                allowedMediaTypes,
                expandMatchingMedia
            );
            if (resolved.length > 0) {
                expandedParts.push(...resolved.map((p) => ({ ...p })));
            } else {
                try {
                    const resolvedData = await getFileDataWithBlobSupport(
                        part,
                        resourceManager,
                        logger
                    );
                    expandedParts.push({ ...part, data: resolvedData });
                } catch (error) {
                    logger.warn(`Failed to resolve file blob reference: ${String(error)}`);
                    expandedParts.push(part);
                }
            }
            continue;
        }

        if (part.type === 'resource') {
            const shouldPlaceholderForUnsupportedMedia =
                allowedMediaTypes !== undefined &&
                !matchesAnyMimePattern(part.mimeType, allowedMediaTypes);
            const shouldPlaceholderForRetainedHistoryMedia =
                isBinaryMediaMimeType(part.mimeType) && !expandMatchingMedia;
            if (shouldPlaceholderForUnsupportedMedia || shouldPlaceholderForRetainedHistoryMedia) {
                expandedParts.push({ type: 'text', text: buildResourceAnchorText(part) });
                expandedParts.push({
                    type: 'text',
                    text: generateMediaPlaceholder({
                        mimeType: part.mimeType,
                        size: part.size ?? 0,
                        originalName: part.name,
                    }),
                });
                continue;
            }

            const resolved = await resolveBlobReferenceToParts(
                part.uri,
                resourceManager,
                logger,
                allowedMediaTypes,
                expandMatchingMedia
            );
            expandedParts.push({ type: 'text', text: buildResourceAnchorText(part) });
            if (resolved.length > 0) {
                expandedParts.push(...resolved.map((p) => ({ ...p })));
            }
            continue;
        }

        if (part.type === 'text' && part.text.includes('@blob:')) {
            // Expand blob references in text part using helper
            const expanded = await expandBlobsInText(
                part.text,
                resourceManager,
                logger,
                allowedMediaTypes,
                expandMatchingMedia
            );
            expandedParts.push(...expanded);
            continue;
        }

        expandedParts.push(part);
    }

    return expandedParts;
}

/** The declared type comes from the uploading client, so only a plain type name is quoted. */
const QUOTABLE_IMAGE_TYPE_PATTERN = /^image\/[a-z0-9.+-]{1,40}$/i;

/** Endpoints the user configures: core cannot know which image types they accept. */
const USER_ENDPOINT_PROVIDERS: ReadonlySet<LLMProvider> = new Set([
    'openai-compatible',
    'litellm',
    'ollama',
    'local',
]);

/** Image types Gemini reads beyond the registry's common ones (jpeg, png, webp, gif). */
const GEMINI_EXTRA_IMAGE_TYPES: ReadonlySet<string> = new Set(['image/heic', 'image/heif']);

/** Whether the provider may view an image type the registry does not know. */
function mayViewUnrecognizedImageType(provider: LLMProvider, mimeType: string): boolean {
    if (USER_ENDPOINT_PROVIDERS.has(provider)) return true;
    if (provider !== 'google' && provider !== 'vertex') return false;
    const baseType = mimeType.toLowerCase().split(';')[0]?.trim() ?? '';
    return GEMINI_EXTRA_IMAGE_TYPES.has(baseType);
}

/**
 * Filters message content based on LLM capabilities.
 * Removes unsupported file attachments while preserving supported content.
 * Uses model-specific validation when available, falls back to provider-level.
 * @param messages Array of internal messages to filter
 * @param config The LLM configuration (provider and optional model)
 * @returns Filtered messages with unsupported content removed
 */
export function filterMessagesByLLMCapabilities(
    messages: InternalMessage[],
    config: LLMContext,
    logger: Logger,
    registry: ModelRegistry = DEFAULT_MODEL_REGISTRY
): InternalMessage[] {
    try {
        let totalImagesFiltered = 0;
        let totalFilesFiltered = 0;

        const filteredMessages = messages.map((message) => {
            // Only filter user messages with array content (multimodal)
            if (message.role !== 'user' || !Array.isArray(message.content)) {
                return message;
            }

            let imagesInMessage = 0;
            let filesInMessage = 0;

            const filteredContent: ContentPart[] = message.content.flatMap(
                (part): ContentPart[] => {
                    // Keep text parts
                    if (part.type === 'text') {
                        return [part];
                    }

                    // Filter/transform image parts based on LLM capabilities
                    if (part.type === 'image') {
                        const mimeType = part.mimeType ?? 'image/jpeg';
                        const validation =
                            registry === DEFAULT_MODEL_REGISTRY
                                ? validateModelFileSupport(config.provider, config.model, mimeType)
                                : validateModelFileSupport(
                                      config.provider,
                                      config.model,
                                      mimeType,
                                      registry
                                  );
                        if (validation.isSupported) {
                            return [part];
                        }
                        if (validation.error?.includes('does not support')) {
                            imagesInMessage++;
                            return [
                                {
                                    type: 'text' as const,
                                    text: `ERROR: Cannot read image (this model does not support image input). Inform the user.`,
                                },
                            ];
                        }
                        // Only an image type the registry does not know comes back without a file
                        // type. Sending one the provider cannot view makes it fail or reply with
                        // nothing.
                        if (
                            validation.fileType === undefined &&
                            !mayViewUnrecognizedImageType(config.provider, mimeType)
                        ) {
                            const typeName = QUOTABLE_IMAGE_TYPE_PATTERN.test(mimeType)
                                ? mimeType
                                : 'an unrecognized image type';
                            logger.info(
                                `Replaced an image of unrecognized type ${typeName} for ${config.model}`
                            );
                            return [
                                {
                                    type: 'text' as const,
                                    text: `ERROR: Cannot read image (${typeName} is not an image type this model can view). Inform the user.`,
                                },
                            ];
                        }
                        logger.warn(
                            `Could not validate image support for ${config.model}: ${validation.error}`
                        );
                        return [part];
                    }

                    // Filter/transform file parts based on LLM capabilities
                    if (part.type === 'file' && part.mimeType) {
                        const validation =
                            registry === DEFAULT_MODEL_REGISTRY
                                ? validateModelFileSupport(
                                      config.provider,
                                      config.model,
                                      part.mimeType
                                  )
                                : validateModelFileSupport(
                                      config.provider,
                                      config.model,
                                      part.mimeType,
                                      registry
                                  );
                        if (validation.isSupported) {
                            return [part];
                        }
                        if (validation.error?.includes('does not support')) {
                            filesInMessage++;
                            const name = part.filename ? `"${part.filename}"` : 'this file';
                            const kind = validation.fileType ?? 'this file type';
                            return [
                                {
                                    type: 'text' as const,
                                    text: `ERROR: Cannot read ${name} (this model does not support ${kind} input). Inform the user.`,
                                },
                            ];
                        }
                        logger.warn(
                            `Could not validate file support for ${config.model}: ${validation.error}`
                        );
                        return [part];
                    }

                    if (part.type === 'resource') {
                        return [part];
                    }

                    return [part]; // Keep unknown part types
                }
            );

            totalImagesFiltered += imagesInMessage;
            totalFilesFiltered += filesInMessage;

            // If all content was filtered out, add a placeholder text
            if (filteredContent.length === 0) {
                filteredContent.push({
                    type: 'text',
                    text: `[File attachment removed - not supported by ${config.model}]`,
                });
            }

            return {
                ...message,
                content: filteredContent,
            };
        });

        // Log summary of filtered content
        if (totalImagesFiltered > 0) {
            logger.info(
                `Filtered ${totalImagesFiltered} image${totalImagesFiltered > 1 ? 's' : ''} for ${config.model} since it doesn't support images`
            );
        }
        if (totalFilesFiltered > 0) {
            logger.info(
                `Filtered ${totalFilesFiltered} file${totalFilesFiltered > 1 ? 's' : ''} for ${config.model} since it doesn't support that file type`
            );
        }

        return filteredMessages;
    } catch (error) {
        // If filtering fails, return original messages to avoid breaking the flow
        logger.warn(`Failed to filter messages by LLM capabilities: ${String(error)}`);
        return messages;
    }
}

/**
 * Detect if a string is likely a Base64 blob (not a typical sentence/text).
 * Uses a length threshold and character set heuristic.
 */
export function isLikelyBase64String(
    value: string,
    minLength: number = MIN_BASE64_HEURISTIC_LENGTH
): boolean {
    if (!value || value.length < minLength) return false;
    // Fast-path for data URIs which embed base64
    if (value.startsWith('data:') && value.includes(';base64,')) return true;
    // Heuristic: base64 characters only and length divisible by 4 (allow small remainder due to padding)
    const b64Regex = /^[A-Za-z0-9+/=\r\n]+$/;
    if (!b64Regex.test(value)) return false;
    // Low whitespace / punctuation typical for base64
    const nonWordRatio = (value.match(/[^A-Za-z0-9+/=]/g)?.length || 0) / value.length;
    return nonWordRatio < 0.01;
}

/**
 * Parse data URI and return { mediaType, base64 } or null if not a data URI.
 */
export function parseDataUri(value: string): { mediaType: string; base64: string } | null {
    if (!value.startsWith('data:')) return null;
    const commaIdx = value.indexOf(',');
    if (commaIdx === -1) return null;
    const meta = value.slice(5, commaIdx); // skip 'data:'
    if (!/;base64$/i.test(meta)) return null;
    const mediaType = meta.replace(/;base64$/i, '') || 'application/octet-stream';
    const base64 = value.slice(commaIdx + 1);
    return { mediaType, base64 };
}

// Re-export browser-safe helpers for convenience (already imported above)
export { getFileMediaKind, getResourceKind };

/**
 * Check if a MIME type matches a pattern with wildcard support.
 * Supports exact matches and wildcard patterns:
 * - "image/png" matches "image/png" exactly
 * - "image/star" (where star is asterisk) matches "image/png", "image/jpeg", etc.
 * - Single asterisk or "asterisk/asterisk" matches everything
 *
 * @param mimeType The MIME type to check (e.g., "image/png")
 * @param pattern The pattern to match against (e.g., "image/asterisk")
 * @returns true if the MIME type matches the pattern
 */
export function matchesMimePattern(mimeType: string | undefined, pattern: string): boolean {
    if (!mimeType) return false;

    // Normalize to lowercase for case-insensitive comparison
    const normalizedMime = mimeType.toLowerCase().trim();
    const normalizedPattern = pattern.toLowerCase().trim();

    // Match everything
    if (normalizedPattern === '*' || normalizedPattern === '*/*') {
        return true;
    }

    // Exact match
    if (normalizedMime === normalizedPattern) {
        return true;
    }

    // Wildcard pattern (e.g., "image/*")
    if (normalizedPattern.endsWith('/*')) {
        const patternType = normalizedPattern.slice(0, -2); // Remove "/*"
        const mimeType = normalizedMime.split('/')[0]; // Get type part
        return mimeType === patternType;
    }

    return false;
}

/**
 * Check if a MIME type matches any pattern in an array of patterns.
 *
 * @param mimeType The MIME type to check
 * @param patterns Array of MIME patterns to match against
 * @returns true if the MIME type matches any pattern
 */
export function matchesAnyMimePattern(mimeType: string | undefined, patterns: string[]): boolean {
    return patterns.some((pattern) => matchesMimePattern(mimeType, pattern));
}

/**
 * Convert supported file types to MIME type patterns.
 * Used to translate LLM registry file types to MIME patterns for filtering.
 *
 * @param fileTypes Array of supported file types from LLM registry (e.g., ['image', 'pdf', 'audio'])
 * @returns Array of MIME type patterns (e.g., ['image/*', 'application/pdf', 'audio/*'])
 */
export function fileTypesToMimePatterns(fileTypes: string[], logger: Logger): string[] {
    const patterns: string[] = [];
    for (const fileType of fileTypes) {
        switch (fileType) {
            case 'image':
                patterns.push('image/*');
                break;
            case 'pdf':
                patterns.push('application/pdf');
                break;
            case 'audio':
                patterns.push('audio/*');
                break;
            case 'video':
                patterns.push('video/*');
                break;
            case 'document':
                patterns.push(
                    'text/*',
                    'application/json',
                    'application/xml',
                    'application/msword',
                    'application/rtf',
                    'application/vnd.oasis.opendocument.text',
                    'application/vnd.ms-powerpoint',
                    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
                    'application/vnd.ms-excel',
                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                );
                break;
            default:
                // Unknown file type - skip it
                logger.warn(`Unknown file type in registry: ${fileType}`);
        }
    }
    return patterns;
}

export function isBinaryMediaMimeType(mimeType: string): boolean {
    return (
        mimeType.startsWith('image/') ||
        mimeType.startsWith('audio/') ||
        mimeType.startsWith('video/') ||
        mimeType === 'application/pdf'
    );
}

/**
 * Generate a descriptive placeholder for filtered media.
 * Returns a clean, LLM-readable reference like: [Video: demo.mp4 (5.2 MB)]
 *
 * @param metadata Blob metadata containing MIME type, size, and original name
 * @returns Formatted placeholder string
 */
function generateMediaPlaceholder(metadata: {
    mimeType: string;
    size: number;
    originalName?: string;
}): string {
    // Determine media type label
    let typeLabel = 'File';
    if (metadata.mimeType.startsWith('video/')) typeLabel = 'Video';
    else if (metadata.mimeType.startsWith('audio/')) typeLabel = 'Audio';
    else if (metadata.mimeType.startsWith('image/')) typeLabel = 'Image';
    else if (metadata.mimeType === 'application/pdf') typeLabel = 'PDF';

    // Format size in human-readable format
    const formatSize = (bytes: number): string => {
        if (bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
    };

    const size = formatSize(metadata.size);
    const name = metadata.originalName || 'unknown';

    return `[${typeLabel}: ${name} (${size})]`;
}

/**
 * Recursively sanitize objects by replacing suspiciously-large base64 strings
 * with placeholders to avoid blowing up the context window.
 */
function sanitizeDeepObject(obj: unknown, logger: Logger): unknown {
    if (obj == null) return obj;
    if (typeof obj === 'string') {
        if (isLikelyBase64String(obj)) {
            // Replace with short placeholder; do not keep raw data
            const approxBytes = Math.floor((obj.length * 3) / 4);
            logger.debug(
                `sanitizeDeepObject: replaced large base64 string (~${approxBytes} bytes) with placeholder`
            );
            return `[binary data omitted ~${approxBytes} bytes]`;
        }
        return obj;
    }
    if (Array.isArray(obj)) return obj.map((x) => sanitizeDeepObject(x, logger));
    if (typeof obj === 'object') {
        const out: Record<string, any> = {};
        for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
            out[k] = sanitizeDeepObject(v, logger);
        }
        return out;
    }
    return obj;
}

export async function normalizeToolResult(
    result: unknown,
    logger: Logger
): Promise<NormalizedToolResult> {
    const content = await sanitizeToolResultToContentWithBlobs(
        result,
        logger,
        undefined,
        undefined
    );

    // Separate UI resources from other parts since they need special handling
    const uiResources: UIResourcePart[] = [];
    const otherContent: InternalMessage['content'] = [];

    if (Array.isArray(content)) {
        for (const item of content) {
            if (item && typeof item === 'object' && 'type' in item && item.type === 'ui-resource') {
                uiResources.push(item as UIResourcePart);
            } else {
                otherContent.push(item);
            }
        }
    } else {
        // If content is not an array (string or other), pass through as-is
        (otherContent as unknown[]).push(content);
    }

    if (uiResources.length > 0) {
        logger.debug(
            `normalizeToolResult: extracted ${uiResources.length} UI resource(s): ${uiResources.map((r) => r.uri).join(', ')}`
        );
    }

    const parts = coerceContentToParts(otherContent as InternalMessage['content']);
    const inlineMedia: InlineMediaHint[] = [];

    parts.forEach((part, index) => {
        const hint = detectInlineMedia(part, index);
        if (hint) {
            inlineMedia.push(hint);
        }
    });

    return {
        parts,
        uiResources,
        inlineMedia,
    };
}

function shouldPersistInlineMedia(hint: InlineMediaHint): boolean {
    const kind = getFileMediaKind(hint.mimeType);
    if (kind === 'audio' || kind === 'video') {
        return true;
    }
    return hint.approxBytes >= MIN_TOOL_INLINE_MEDIA_BYTES;
}

export async function persistToolMedia(
    normalized: NormalizedToolResult,
    options: PersistToolMediaOptions,
    logger: Logger
): Promise<PersistToolMediaResult> {
    const parts = normalized.parts.map((part) => clonePart(part));
    const artifactStore = options.artifactStore;
    const namingOptions: ToolBlobNamingOptions | undefined =
        options.toolName || options.toolCallId
            ? {
                  ...(options.toolName ? { toolName: options.toolName } : {}),
                  ...(options.toolCallId ? { toolCallId: options.toolCallId } : {}),
              }
            : undefined;

    // Track stored blobs for annotation
    const storedBlobs: Array<{
        uri: string;
        kind: string;
        mimeType: string;
        filename?: string;
        url?: string;
    }> = [];

    if (artifactStore) {
        for (const hint of normalized.inlineMedia) {
            if (!shouldPersistInlineMedia(hint)) {
                continue;
            }

            try {
                const originalName =
                    hint.filename ??
                    buildToolBlobName(
                        hint.kind === 'image' ? 'image' : 'file',
                        hint.mimeType,
                        namingOptions
                    );

                const blobRef = await artifactStore.store({
                    data: hint.data,
                    metadata: {
                        mimeType: hint.mimeType,
                        originalName,
                        source: 'tool',
                    },
                });

                const resourceUri = blobRef.uri;
                let publicUrl: string | undefined;

                try {
                    const urlResult = await artifactStore.retrieve({
                        reference: resourceUri,
                        format: 'url',
                    });
                    if (urlResult.format === 'url') {
                        publicUrl = urlResult.data;
                    }
                } catch (error) {
                    logger.warn(
                        `Failed to resolve blob URL for ${resourceUri}: ${error instanceof Error ? error.message : String(error)}`
                    );
                }

                if (hint.kind === 'image') {
                    parts[hint.index] = createBlobImagePart(resourceUri, blobRef.metadata.mimeType);
                } else {
                    const resolvedMimeType = blobRef.metadata.mimeType || hint.mimeType;
                    const filename = blobRef.metadata.originalName ?? hint.filename;
                    parts[hint.index] = createBlobFilePart(resourceUri, resolvedMimeType, filename);
                }

                // Track for annotation
                storedBlobs.push({
                    uri: resourceUri,
                    kind: hint.kind,
                    mimeType: blobRef.metadata.mimeType,
                    ...(blobRef.metadata.originalName && {
                        filename: blobRef.metadata.originalName,
                    }),
                    ...(publicUrl ? { url: publicUrl } : {}),
                });
            } catch (error) {
                logger.warn(
                    `Failed to persist tool media: ${error instanceof Error ? error.message : String(error)}`
                );
            }
        }
    }

    // Add text annotations for stored blobs so the agent knows the references
    // IMPORTANT: Use "resource_ref:" prefix (not "@blob:") to avoid expansion by expandBlobsInText()
    // The @blob: pattern triggers base64 expansion which would duplicate the image data
    if (storedBlobs.length > 0) {
        const annotations = storedBlobs
            .map((blob) => {
                const label = blob.filename || blob.kind;
                const urlSuffix = blob.url ? `, url: ${blob.url}` : '';
                // Use resource_ref: prefix - agent should use this with get_shareable_url tool
                // Format: resource_ref:blob:abc123 (can be used as "@blob:abc123" or "blob:abc123" in tool calls)
                return `[Stored resource_ref:${blob.uri} (${label}, ${blob.mimeType}${urlSuffix})]`;
            })
            .join('\n');

        // Add annotation as a text part at the end
        parts.push({ type: 'text', text: annotations });
        logger.debug(`Added blob reference annotations for ${storedBlobs.length} resource(s)`);
    }

    const resources = extractResourceDescriptors(parts);

    return {
        parts,
        uiResources: normalized.uiResources,
        ...(resources ? { resources } : {}),
    };
}

/**
 * Convert an arbitrary tool result into safe InternalMessage content with optional blob storage.
 * - Automatically stores large media in blob store and returns resource references
 * - Converts data URIs and base64 blobs to media/file parts or blob references
 * - Removes huge binary blobs inside objects
 * - Truncates extremely long raw text
 */
export async function sanitizeToolResultToContentWithBlobs(
    result: unknown,
    logger: Logger,
    artifactStore?: import('../storage/artifacts/types.js').ArtifactStore,
    namingOptions?: ToolBlobNamingOptions
): Promise<InternalMessage['content']> {
    try {
        // Case 1: string outputs
        if (typeof result === 'string') {
            // Data URI
            const dataUri = parseDataUri(result);
            if (dataUri) {
                const mediaType = dataUri.mediaType;
                logger.debug(
                    `sanitizeToolResultToContentWithBlobs: detected data URI (${mediaType})`
                );

                // Check if we should store as blob based on size
                const approxSize = Math.floor((dataUri.base64.length * 3) / 4);
                const shouldStoreAsBlob = artifactStore && approxSize > 1024; // Store blobs > 1KB

                if (shouldStoreAsBlob) {
                    try {
                        logger.debug(
                            `Storing data URI as blob (${approxSize} bytes, ${mediaType})`
                        );
                        const blobRef = await artifactStore.store({
                            data: result,
                            metadata: {
                                mimeType: mediaType,
                                source: 'tool',
                                originalName: buildToolBlobName('output', mediaType, namingOptions),
                            },
                        });
                        logger.debug(`Stored blob: ${blobRef.uri} (${approxSize} bytes)`);

                        if (mediaType.startsWith('image/')) {
                            return [createBlobImagePart(blobRef.uri, mediaType)];
                        }
                        return [createBlobFilePart(blobRef.uri, mediaType, undefined)];
                    } catch (error) {
                        logger.warn(
                            `Failed to store blob, falling back to inline: ${String(error)}`
                        );
                        // Fall through to original behavior
                    }
                }

                // Original behavior: return as structured part
                if (mediaType.startsWith('image/')) {
                    return [{ type: 'image', image: dataUri.base64, mimeType: mediaType }];
                }
                return [
                    {
                        type: 'file',
                        data: dataUri.base64,
                        mimeType: mediaType,
                    },
                ];
            }

            // Long text stays whole here; the executor stores oversized output and keeps a preview.
            return [{ type: 'text', text: result }];
        }

        // Case 2: array of parts or mixed
        if (Array.isArray(result)) {
            const parts: Array<TextPart | ImagePart | FilePart | UIResourcePart> = [];
            for (const item of result as unknown[]) {
                if (item == null) continue;

                // Process each item recursively
                const processedItem = await sanitizeToolResultToContentWithBlobs(
                    item,
                    logger,
                    artifactStore,
                    namingOptions
                );

                if (Array.isArray(processedItem)) {
                    parts.push(
                        ...(processedItem as Array<
                            TextPart | ImagePart | FilePart | UIResourcePart
                        >)
                    );
                }
            }
            return parts as InternalMessage['content'];
        }

        // Case 3: object — attempt to infer media, otherwise stringify safely
        if (result && typeof result === 'object') {
            const anyObj = result as Record<string, any>;

            // Handle MCP tool results with nested content array
            if ('content' in anyObj && Array.isArray(anyObj.content)) {
                logger.debug(
                    `Processing MCP tool result with ${anyObj.content.length} content items`
                );
                const processedContent = [];

                for (const item of anyObj.content) {
                    if (item && typeof item === 'object') {
                        // Handle MCP-UI resource type (ui:// URIs for interactive content)
                        if (item.type === 'resource' && item.resource) {
                            const resource = item.resource;
                            const resourceUri = resource.uri as string | undefined;

                            // Check if this is a UI resource (uri starts with ui://)
                            if (resourceUri && resourceUri.startsWith('ui://')) {
                                logger.debug(
                                    `Detected MCP-UI resource: ${resourceUri} (${resource.mimeType})`
                                );
                                // Extract metadata - @mcp-ui/server puts metadata in _meta field
                                const resourceMeta = resource._meta || {};
                                const title = resourceMeta.title || resource.title;
                                const preferredSize =
                                    resourceMeta.preferredSize || resource.preferredSize;

                                const uiPart: UIResourcePart = {
                                    type: 'ui-resource',
                                    uri: resourceUri,
                                    mimeType: resource.mimeType || 'text/html',
                                    content: resource.text,
                                    blob: resource.blob,
                                    metadata: {
                                        title,
                                        preferredSize,
                                    },
                                };
                                // Clean up undefined metadata fields
                                if (!uiPart.metadata?.title && !uiPart.metadata?.preferredSize) {
                                    delete uiPart.metadata;
                                }
                                processedContent.push(uiPart);
                                continue;
                            }
                        }

                        // Handle MCP resource type (embedded resources)
                        if (item.type === 'resource' && item.resource) {
                            const resource = item.resource;
                            if (resource.text && resource.mimeType) {
                                const fileData = resource.text;
                                const mimeType = resource.mimeType;

                                // Check if we should store as blob
                                const approxSize =
                                    typeof fileData === 'string'
                                        ? Math.floor((fileData.length * 3) / 4)
                                        : 0;
                                const shouldStoreAsBlob = artifactStore && approxSize > 1024;

                                if (shouldStoreAsBlob) {
                                    try {
                                        logger.debug(
                                            `Storing MCP resource as blob (${approxSize} bytes, ${mimeType})`
                                        );
                                        const blobRef = await artifactStore.store({
                                            data: fileData,
                                            metadata: {
                                                mimeType,
                                                source: 'tool',
                                                originalName: buildToolBlobName(
                                                    mimeType.startsWith('image/')
                                                        ? 'image'
                                                        : 'file',
                                                    mimeType,
                                                    namingOptions,
                                                    resource.title
                                                ),
                                            },
                                        });
                                        logger.debug(
                                            `Stored MCP resource blob: ${blobRef.uri} (${approxSize} bytes)`
                                        );
                                        if (mimeType.startsWith('image/')) {
                                            processedContent.push(
                                                createBlobImagePart(blobRef.uri, mimeType)
                                            );
                                        } else {
                                            processedContent.push(
                                                createBlobFilePart(
                                                    blobRef.uri,
                                                    mimeType,
                                                    resource.title
                                                )
                                            );
                                        }
                                        continue;
                                    } catch (error) {
                                        logger.warn(
                                            `Failed to store MCP resource blob, falling back to inline: ${String(error)}`
                                        );
                                    }
                                }

                                // Fall back to original structure based on MIME type
                                if (mimeType.startsWith('image/')) {
                                    processedContent.push({
                                        type: 'image',
                                        image: fileData,
                                        mimeType,
                                    });
                                } else if (mimeType.startsWith('video/')) {
                                    processedContent.push({
                                        type: 'file',
                                        data: fileData,
                                        mimeType,
                                        filename: resource.title,
                                    });
                                } else {
                                    processedContent.push({
                                        type: 'file',
                                        data: fileData,
                                        mimeType,
                                        filename: resource.title,
                                    });
                                }
                                continue;
                            }
                        }

                        // Handle legacy data field (for backwards compatibility)
                        if ('data' in item && item.mimeType) {
                            const fileData = getFileData({ data: item.data }, logger);
                            const mimeType = item.mimeType;

                            // Check if we should store as blob
                            const approxSize =
                                typeof fileData === 'string'
                                    ? Math.floor((fileData.length * 3) / 4)
                                    : 0;
                            const shouldStoreAsBlob = artifactStore && approxSize > 1024;

                            if (shouldStoreAsBlob) {
                                try {
                                    logger.debug(
                                        `Storing MCP content item as blob (${approxSize} bytes, ${mimeType})`
                                    );
                                    const blobRef = await artifactStore.store({
                                        data: fileData,
                                        metadata: {
                                            mimeType,
                                            source: 'tool',
                                            originalName: buildToolBlobName(
                                                item.type === 'image' ? 'image' : 'file',
                                                mimeType,
                                                namingOptions,
                                                item.filename
                                            ),
                                        },
                                    });
                                    logger.debug(
                                        `Stored MCP blob: ${blobRef.uri} (${approxSize} bytes)`
                                    );
                                    if (item.type === 'image') {
                                        processedContent.push(
                                            createBlobImagePart(blobRef.uri, mimeType)
                                        );
                                    } else {
                                        processedContent.push(
                                            createBlobFilePart(blobRef.uri, mimeType, item.filename)
                                        );
                                    }
                                    continue;
                                } catch (error) {
                                    logger.warn(
                                        `Failed to store MCP blob, falling back to inline: ${String(error)}`
                                    );
                                }
                            }

                            // Fall back to original structure
                            if (item.type === 'image') {
                                processedContent.push({
                                    type: 'image',
                                    image: fileData,
                                    mimeType,
                                });
                            } else {
                                processedContent.push({
                                    type: 'file',
                                    data: fileData,
                                    mimeType,
                                    filename: item.filename,
                                });
                            }
                            continue;
                        }
                    }

                    // Non-media content, keep as-is
                    processedContent.push(item);
                }

                return processedContent;
            }

            // Common shapes: { image, mimeType? } or { data, mimeType }
            if ('image' in anyObj) {
                const imageData = getImageData({ image: anyObj.image }, logger);
                const mimeType = anyObj.mimeType || 'image/jpeg';

                // Check if we should store as blob
                const approxSize =
                    typeof imageData === 'string' ? Math.floor((imageData.length * 3) / 4) : 0;
                const shouldStoreAsBlob = artifactStore && approxSize > 1024;

                if (shouldStoreAsBlob) {
                    try {
                        const blobRef = await artifactStore.store({
                            data: imageData,
                            metadata: {
                                mimeType,
                                source: 'tool',
                                originalName: buildToolBlobName('image', mimeType, namingOptions),
                            },
                        });
                        logger.debug(
                            `Stored tool image as blob: ${blobRef.uri} (${approxSize} bytes)`
                        );
                        return [createBlobImagePart(blobRef.uri, mimeType)];
                    } catch (error) {
                        logger.warn(
                            `Failed to store image blob, falling back to inline: ${String(error)}`
                        );
                    }
                }

                return [
                    {
                        type: 'image',
                        image: imageData,
                        mimeType,
                    },
                ];
            }

            if ('data' in anyObj && anyObj.mimeType) {
                const fileData = getFileData({ data: anyObj.data }, logger);
                const mimeType = anyObj.mimeType;

                // Check if we should store as blob
                const approxSize =
                    typeof fileData === 'string' ? Math.floor((fileData.length * 3) / 4) : 0;
                const shouldStoreAsBlob = artifactStore && approxSize > 1024;

                if (shouldStoreAsBlob) {
                    try {
                        const blobRef = await artifactStore.store({
                            data: fileData,
                            metadata: {
                                mimeType,
                                source: 'tool',
                                originalName: buildToolBlobName(
                                    'file',
                                    mimeType,
                                    namingOptions,
                                    anyObj.filename
                                ),
                            },
                        });
                        logger.debug(
                            `Stored tool file as blob: ${blobRef.uri} (${approxSize} bytes)`
                        );
                        return [createBlobFilePart(blobRef.uri, mimeType, anyObj.filename)];
                    } catch (error) {
                        logger.warn(
                            `Failed to store file blob, falling back to inline: ${String(error)}`
                        );
                    }
                }

                return [
                    {
                        type: 'file',
                        data: fileData,
                        mimeType,
                        filename: anyObj.filename,
                    },
                ];
            }

            // Generic object: remove huge base64 fields and stringify
            const cleaned = sanitizeDeepObject(anyObj, logger);
            return [{ type: 'text', text: safeStringify(cleaned) }];
        }

        // Fallback
        return [{ type: 'text', text: safeStringify(result ?? '') }];
    } catch (err) {
        logger.warn(
            `sanitizeToolResultToContentWithBlobs failed, falling back to string: ${String(err)}`
        );
        try {
            return [{ type: 'text', text: safeStringify(result ?? '') }];
        } catch {
            return [{ type: 'text', text: String(result ?? '') }];
        }
    }
}

// Deprecated: Use getResourceKind instead. Kept for internal backwards compatibility during migration.
function inferResourceKind(mimeType: string | undefined): 'image' | 'audio' | 'video' | 'binary' {
    return getResourceKind(mimeType);
}

function createBlobImagePart(uri: string, mimeType?: string): ImagePart {
    return {
        type: 'image',
        image: `@${uri}`,
        ...(mimeType ? { mimeType } : {}),
    };
}

function createBlobFilePart(uri: string, mimeType: string, filename?: string): FilePart {
    return {
        type: 'file',
        data: `@${uri}`,
        mimeType,
        ...(filename ? { filename } : {}),
    };
}

function extractResourceDescriptors(
    parts: Array<TextPart | ImagePart | FilePart>
): SanitizedToolResult['resources'] {
    const resources: NonNullable<SanitizedToolResult['resources']> = [];

    for (const part of parts) {
        if (
            part.type === 'image' &&
            typeof part.image === 'string' &&
            part.image.startsWith('@blob:')
        ) {
            resources.push({
                uri: part.image.substring(1),
                kind: 'image',
                mimeType: part.mimeType ?? 'image/jpeg',
            });
        }

        if (
            part.type === 'file' &&
            typeof part.data === 'string' &&
            part.data.startsWith('@blob:')
        ) {
            resources.push({
                uri: part.data.substring(1),
                kind: inferResourceKind(part.mimeType),
                mimeType: part.mimeType,
                ...(part.filename ? { filename: part.filename } : {}),
            });
        }
    }

    return resources.length > 0 ? resources : undefined;
}

export async function sanitizeToolResult(
    result: unknown,
    options: {
        artifactStore?: import('../storage/artifacts/types.js').ArtifactStore;
        display?: ToolDisplayData;
        resultPresentation?: import('../tools/types.js').ToolPresentationResultType;
        toolName: string;
        toolCallId: string;
        success: boolean;
    },
    logger: Logger
): Promise<SanitizedToolResult> {
    // Extract _display from tool result before normalization (if present)
    // Strip it from the payload to avoid duplicating large display data in LLM content
    let display: ToolDisplayData | undefined;
    let resultForNormalization = result;

    if (options.display !== undefined) {
        if (isValidDisplayData(options.display)) {
            display = options.display;
        } else {
            logger.debug(`sanitizeToolResult: ignoring invalid explicit display data`);
        }
    }

    if (result && typeof result === 'object' && '_display' in result) {
        const { _display: rawDisplay, ...rest } = result as Record<string, unknown>;
        if (display === undefined && isValidDisplayData(rawDisplay)) {
            display = rawDisplay;
            logger.debug(
                `sanitizeToolResult: extracted display data (type=${display.type}) for ${options.toolName}`
            );
        }
        // Always strip _display from payload sent to LLM, even if invalid
        resultForNormalization = rest;
    }

    const normalized = await normalizeToolResult(resultForNormalization, logger);
    const persisted = await persistToolMedia(
        normalized,
        {
            ...(options.artifactStore ? { artifactStore: options.artifactStore } : {}),
            toolName: options.toolName,
            toolCallId: options.toolCallId,
        },
        logger
    );

    const fallbackContent: TextPart[] = [{ type: 'text', text: '' }];
    // Combine regular parts with UI resources
    const allContent: Array<TextPart | ImagePart | FilePart | UIResourcePart> = [
        ...persisted.parts,
        ...persisted.uiResources,
    ];
    const content = allContent.length > 0 ? allContent : fallbackContent;

    if (persisted.uiResources.length > 0) {
        logger.debug(
            `sanitizeToolResult: including ${persisted.uiResources.length} UI resource(s) in final content for ${options.toolName}`
        );
    }

    return {
        content,
        ...(persisted.resources ? { resources: persisted.resources } : {}),
        meta: {
            toolName: options.toolName,
            toolCallId: options.toolCallId,
            success: options.success,
            ...(display ? { display } : {}),
            ...(options.resultPresentation
                ? { resultPresentation: options.resultPresentation }
                : {}),
        },
    };
}

/**
 * Produce a short textual summary for tool content, to be used with providers
 * that only accept text for tool messages (e.g., OpenAI/Anthropic tool role).
 */
export function summarizeToolContentForText(content: InternalMessage['content']): string {
    if (!Array.isArray(content)) return String(content || '');
    const parts: string[] = [];
    for (const p of content) {
        if (p.type === 'text') {
            parts.push(p.text);
        } else if (p.type === 'image') {
            // Try estimating size
            let bytes = 0;
            if (typeof p.image === 'string') bytes = Math.floor((p.image.length * 3) / 4);
            else if (p.image instanceof ArrayBuffer) bytes = p.image.byteLength;
            else if (p.image instanceof Uint8Array) bytes = p.image.length;
            else if (p.image instanceof Buffer) bytes = p.image.length;
            parts.push(`[image ${p.mimeType || 'image'} ~${Math.ceil(bytes / 1024)}KB]`);
        } else if (p.type === 'file') {
            let bytes = 0;
            if (typeof p.data === 'string') bytes = Math.floor((p.data.length * 3) / 4);
            else if (p.data instanceof ArrayBuffer) bytes = p.data.byteLength;
            else if (p.data instanceof Uint8Array) bytes = p.data.length;
            else if (p.data instanceof Buffer) bytes = p.data.length;
            const label = p.filename ? `${p.filename}` : `${p.mimeType || 'file'}`;
            parts.push(`[file ${label} ~${Math.ceil(bytes / 1024)}KB]`);
        }
    }
    const summary = parts.join('\n');
    // Avoid passing enormous text anyway
    return summary.slice(0, 4000);
}

// Helper: estimate base64 byte length from string length
function base64LengthToBytes(charLength: number): number {
    // 4 base64 chars -> 3 bytes; ignore padding for approximation
    return Math.floor((charLength * 3) / 4);
}

/**
 * Convert arbitrary tool content to safe text for providers that only accept textual tool messages.
 * - If content is an array of parts, summarize it.
 * - If content is a string that looks like base64/data URI, replace with a short placeholder.
 * - Otherwise pass text through.
 */
export function toTextForToolMessage(content: InternalMessage['content']): string {
    if (Array.isArray(content)) {
        return summarizeToolContentForText(content);
    }
    if (typeof content === 'string') {
        return isLikelyBase64String(content) ? '[binary data omitted]' : content;
    }
    return String(content ?? '');
}

/** The messages with these ids, in history order. */
export function pickMessagesById(
    history: readonly InternalMessage[],
    messageIds: readonly string[]
): InternalMessage[] {
    const ids = new Set(messageIds);
    return history.filter((message) => message.id !== undefined && ids.has(message.id));
}

/** Every tool result answering one of these tool call ids, in history order. */
export function pickToolResults(
    history: readonly InternalMessage[],
    toolCallIds: readonly string[]
): ToolMessage[] {
    const ids = new Set(toolCallIds);
    return history.filter(
        (message): message is ToolMessage => isToolMessage(message) && ids.has(message.toolCallId)
    );
}

/**
 * Filter history to exclude messages before the most recent summary.
 * This implements read-time compression for inline compaction.
 *
 * Used by:
 * - TurnExecutor for inline compaction during agentic turns (overflow handling)
 * - DextoAgent.getContextStats() for accurate token/message counts
 *
 * When a summary message exists (with metadata.isSummary === true or
 * metadata.isSessionSummary === true), this function returns the summary,
 * the messages it preserved, then everything after it. A summary that records
 * `firstPreservedMessageId` preserves from that message (or, if that message
 * is gone, every remaining message before it); a legacy summary preserves
 * from index `originalMessageCount`. This hides old messages from
 * the LLM while keeping them in storage.
 *
 * @param history The full conversation history
 * @returns Filtered history starting from the most recent summary (or full history if no summary)
 */
export function filterCompacted(history: readonly InternalMessage[]): InternalMessage[] {
    // Find the most recent summary message (search backwards for efficiency)
    // Check for both old isSummary marker and new isSessionSummary marker
    let summaryIndex = -1;
    for (let i = history.length - 1; i >= 0; i--) {
        const msg = history[i];
        if (msg?.metadata?.isSummary === true || msg?.metadata?.isSessionSummary === true) {
            summaryIndex = i;
            break;
        }
    }

    // If no summary found, return full history (slice returns mutable copy)
    if (summaryIndex === -1) {
        return history.slice();
    }

    // Get the summary message (we know it exists since we found the index)
    const summaryMessage = history[summaryIndex]!;
    const messagesAfterSummary = history.slice(summaryIndex + 1);

    // A summary that records its first preserved message keeps the rows from that message up to
    // the summary, wherever they sit in the history; earlier summaries between them are dropped.
    // The compaction input may be the full history or the model history, so a count can't place it.
    // When that message is no longer in the history, the count can't either, so every remaining
    // row before the summary is kept: repeating summarized context is safer than losing some.
    const firstPreservedId = summaryMessage.metadata?.firstPreservedMessageId;
    if (typeof firstPreservedId === 'string') {
        const firstPreservedIndex = history.findIndex(
            (msg, index) => index < summaryIndex && msg.id === firstPreservedId
        );
        const preservedMessages = history
            .slice(Math.max(firstPreservedIndex, 0), summaryIndex)
            .filter(
                (msg) => msg.metadata?.isSummary !== true && msg.metadata?.isSessionSummary !== true
            );
        return [summaryMessage, ...preservedMessages, ...messagesAfterSummary];
    }

    // Legacy summaries: the count of messages that were summarized, stored in metadata
    // The preserved messages are between the summarized portion and the summary
    // Clamp to valid range: 0 <= originalMessageCount <= summaryIndex
    // For legacy summaries without metadata, default to summaryIndex (no preserved messages)
    const rawCount = summaryMessage.metadata?.originalMessageCount;
    const originalMessageCount =
        typeof rawCount === 'number' && rawCount >= 0 && rawCount <= summaryIndex
            ? rawCount
            : summaryIndex;

    // Layout after compaction:
    // [summarized..., preserved..., summary, afterSummary...]
    //  ^-- indices 0 to (originalMessageCount-1)
    //              ^-- indices originalMessageCount to (summaryIndex-1)
    //                          ^-- index summaryIndex
    //                                   ^-- indices (summaryIndex+1) onwards

    // Get preserved messages (messages between summarized portion and summary); an older summary
    // there was replaced by this one
    const preservedMessages = history
        .slice(originalMessageCount, summaryIndex)
        .filter(
            (msg) => msg.metadata?.isSummary !== true && msg.metadata?.isSessionSummary !== true
        );

    // Return: summary + preserved + afterSummary
    return [summaryMessage, ...preservedMessages, ...messagesAfterSummary];
}

/**
 * Ends the text of a stopped reply the model reads. It doesn't say who stopped it, and leaves it to
 * the next message whether the old work goes on.
 */
export const STOPPED_REPLY_MARK =
    '[This reply was stopped here, before it was finished. Follow the next message. Only continue this reply if that message asks for it.]';

/**
 * A stopped reply as the model reads it: the text that was written, then the mark. Its reasoning
 * and tool calls may be half-written, so they are left out. Null when it has no text, or when a
 * later reply answers the same message, which then takes its place.
 */
function stoppedReplyForModel(
    history: readonly InternalMessage[],
    index: number
): AssistantMessage | null {
    const message = history[index];
    if (message?.role !== 'assistant' || message.assistantOutput.status !== 'stopped') return null;
    const { reason } = message.assistantOutput;
    if (reason !== 'cancelled' && reason !== 'user_stopped') return null;
    const text = (message.content ?? []).filter((part) => part.type === 'text');
    if (text.every((part) => part.text.trim() === '')) return null;
    const next = history
        .slice(index + 1)
        .find((later) => later.role === 'user' || later.role === 'assistant');
    if (next?.role === 'assistant') return null;

    const {
        reasoning: _reasoning,
        reasoningMetadata: _reasoningMetadata,
        toolCalls: _toolCalls,
        ...rest
    } = message;
    return { ...rest, content: [...text, { type: 'text', text: STOPPED_REPLY_MARK }] };
}

/**
 * The cleanup the model sees after filterCompacted(): reduces a stopped reply to its text, drops
 * other incomplete assistant outputs and the tool results they called, and replaces pruned tool
 * results with their placeholder.
 */
export function prepareModelVisibleMessages(history: readonly InternalMessage[]): {
    messages: InternalMessage[];
    /** Messages left after dropping incomplete assistant outputs and their tool results */
    filteredCount: number;
    /** Pruned tool results replaced with a placeholder */
    prunedToolCount: number;
} {
    const visibleToolCallIds = new Set<string>();
    const visible = history.flatMap((message, index): InternalMessage[] => {
        if (message.role !== 'assistant') return [message];
        if (message.assistantOutput.status !== 'complete') {
            const stopped = stoppedReplyForModel(history, index);
            return stopped === null ? [] : [stopped];
        }
        for (const toolCall of message.toolCalls ?? []) {
            visibleToolCallIds.add(toolCall.id);
        }
        return [message];
    });
    const withToolResults = visible.filter(
        (message) => message.role !== 'tool' || visibleToolCallIds.has(message.toolCallId)
    );

    let prunedToolCount = 0;
    const messages = withToolResults.map((message): InternalMessage => {
        if (message.role !== 'tool' || !message.compactedAt) return message;
        prunedToolCount++;
        return {
            ...message,
            content: [{ type: 'text', text: buildPrunedToolResultPlaceholder(message.toolCallId) }],
        };
    });

    return { messages, filteredCount: withToolResults.length, prunedToolCount };
}

/**
 * Format tool output for display, respecting compactedAt marker.
 * If a tool message has been compacted (pruned), return a placeholder.
 *
 * @param message The tool message to format
 * @returns The content string or placeholder if compacted
 */
export function formatToolOutputForDisplay(message: InternalMessage): string {
    if (isToolMessage(message) && message.compactedAt) {
        return buildPrunedToolResultPlaceholder(message.toolCallId);
    }

    if (typeof message.content === 'string') {
        return message.content;
    }

    if (Array.isArray(message.content)) {
        // Extract text parts
        return message.content
            .filter((part): part is TextPart => part.type === 'text')
            .map((part) => part.text)
            .join('\n');
    }

    return '[no content]';
}
