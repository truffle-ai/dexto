interface PackedAgentBundle {
    readonly slug: string;
    readonly functions: unknown;
    readonly site: unknown;
}

export interface AgentBundlePlan {
    slug: string;
    tools: object[];
    localOperations: { name: string; approval: boolean }[];
    site: string | null;
    app?: true;
}

export interface AgentBundleDeployment {
    agentId: string;
    version: number;
    endpoint: string;
    tools: object[];
    siteUrl: string | null;
    app?: {
        status: "released";
        appId: string;
        appVersion: string;
        deploymentId: string;
        installId: string | null;
    };
}

export function pack(directory: string): Promise<PackedAgentBundle>;
export function packProject(input: {
    expectedKind?: "site" | "function";
    projectDir: string;
    outputPath: string;
    writeProjectFiles?: boolean;
}): Promise<{
    kind: "site" | "function" | "application";
    outputPath: string;
}>;
export function planAgentBundle(bundle: PackedAgentBundle): AgentBundlePlan;
export function deployAgentBundle(
    bundle: PackedAgentBundle,
    input: {
        stateDirectory: string;
        apiKey: string;
        origin: string;
        agentId?: string;
        cloudProject?: string;
        fetch?: typeof fetch;
    },
): Promise<AgentBundleDeployment>;

export const PROJECT_DEPLOYMENT_KEY_SCOPES: readonly (
    | "artifacts:read"
    | "artifacts:write"
    | "capabilities:call"
    | "capabilities:read"
    | "functions:read"
    | "sites:read"
)[];
