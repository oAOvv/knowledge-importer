import { EventEmitter } from "node:events";
import path from "node:path";
import readline from "node:readline";
import type {
    BrowserLoginStart,
    CodexAccountState,
    CodexRateLimits,
    DeviceLoginStart
} from "@knowledge/shared";
import {
    KNOWLEDGE_PERMISSION_PROFILE,
    resolveCodexLaunch,
    spawnCodexAppServer,
    type CodexLaunch,
    type CodexLaunchSummary
} from "./codex-runtime";

interface RpcError {
    code: number;
    message: string;
    data?: unknown;
}

interface RpcMessage {
    id?: number;
    method?: string;
    params?: Record<string, unknown>;
    result?: unknown;
    error?: RpcError;
}

interface PendingRequest {
    resolve(value: unknown): void;
    reject(reason: Error): void;
    timer: NodeJS.Timeout;
}

interface ThreadStartResult {
    activePermissionProfile?: {
        id: string;
    } | null;
    cwd: string;
    runtimeWorkspaceRoots?: string[];
    thread: {
        id: string;
    };
}

interface TurnStartResult {
    turn: {
        id: string;
    };
}

export interface AnalysisInput {
    prompt: string;
    cwd: string;
    localImagePaths?: string[];
    timeoutMs?: number;
    signal?: AbortSignal;
}

export interface AnalysisResult {
    threadId: string;
    turnId: string;
    markdown: string;
}

export interface SandboxCommandResult {
    exitCode: number;
    stdout: string;
    stderr: string;
}

export interface AppServerClientOptions {
    codexPath?: string;
    codexHome?: string;
    permissionRoot?: string;
    requestTimeoutMs?: number;
    clientVersion?: string;
}

export class AppServerClient extends EventEmitter {
    private readonly options: Required<Pick<AppServerClientOptions, "requestTimeoutMs" | "clientVersion">> & AppServerClientOptions;
    private child: ReturnType<typeof spawnCodexAppServer>["process"] | undefined;
    private lineReader?: readline.Interface;
    private nextRequestId = 1;
    private readonly pending = new Map<number, PendingRequest>();
    private readonly completedLogins = new Map<
        string,
        Record<string, unknown>
    >();
    private started = false;
    private launch?: CodexLaunch;

    public constructor(options: AppServerClientOptions = {}) {
        super();
        this.options = {
            ...options,
            requestTimeoutMs: options.requestTimeoutMs ?? 30_000,
            clientVersion: options.clientVersion ?? "0.1.0"
        };
    }

    public get launchInfo(): CodexLaunchSummary {
        const launch = this.launch ?? resolveCodexLaunch(
            this.options.codexPath,
            this.options.codexHome
        );
        return {
            command: launch.command,
            args: launch.args,
            source: launch.source
        };
    }

    public async start(): Promise<void> {
        if (this.started) {
            return;
        }

        const spawned = spawnCodexAppServer(
            this.options.codexPath,
            this.options.codexHome
        );
        this.child = spawned.process;
        this.launch = spawned.launch;
        this.attachProcessHandlers();

        try {
            await this.request("initialize", {
                clientInfo: {
                    name: "knowledge_importer",
                    title: "Knowledge Importer",
                    version: this.options.clientVersion
                },
                capabilities: {
                    experimentalApi: true
                }
            });
            this.notify("initialized", {});
            this.started = true;
        } catch (error) {
            await this.stop();
            throw error;
        }
    }

    public async stop(): Promise<void> {
        if (!this.child) {
            return;
        }

        const child = this.child;
        const exited = new Promise<void>((resolve) => {
            if (child.exitCode !== null || child.signalCode !== null) {
                resolve();
                return;
            }
            child.once("exit", () => resolve());
        });
        this.lineReader?.close();
        child.kill();
        this.rejectAll(new Error("Codex App Server 연결을 종료했습니다."));
        await Promise.race([
            exited,
            new Promise<void>((resolve) => {
                setTimeout(resolve, 5_000);
            })
        ]);
        this.child = undefined;
        this.started = false;
        this.completedLogins.clear();
    }

    public async getAccount(): Promise<CodexAccountState> {
        const response = await this.request("account/read", {
            refreshToken: false
        }) as {
            account?: {
                type?: string;
                email?: string;
                planType?: string;
            } | null;
            requiresOpenaiAuth?: boolean;
        };

        if (response.account?.type === "chatgpt") {
            return {
                account: {
                    type: "chatgpt",
                    ...(response.account.email ? { email: response.account.email } : {}),
                    ...(response.account.planType ? { planType: response.account.planType } : {})
                },
                requiresOpenaiAuth: response.requiresOpenaiAuth ?? true,
                authMode: "chatgpt",
                planType: response.account.planType ?? null
            };
        }

        return {
            account: null,
            requiresOpenaiAuth: response.requiresOpenaiAuth ?? true,
            authMode: null,
            planType: null
        };
    }

    public async startBrowserLogin(): Promise<BrowserLoginStart> {
        const result = await this.request("account/login/start", {
            type: "chatgpt",
            useHostedLoginSuccessPage: true,
            appBrand: "chatgpt"
        }) as BrowserLoginStart;

        if (result.type !== "chatgpt" || !result.loginId || !result.authUrl) {
            throw new Error("ChatGPT 브라우저 로그인 응답이 올바르지 않습니다.");
        }

        return result;
    }

    public async startDeviceLogin(): Promise<DeviceLoginStart> {
        const result = await this.request("account/login/start", {
            type: "chatgptDeviceCode"
        }) as DeviceLoginStart;

        if (
            result.type !== "chatgptDeviceCode" ||
            !result.loginId ||
            !result.verificationUrl ||
            !result.userCode
        ) {
            throw new Error("ChatGPT 디바이스 코드 로그인 응답이 올바르지 않습니다.");
        }

        return result;
    }

    public async waitForLogin(loginId: string, timeoutMs = 5 * 60_000): Promise<void> {
        const params = this.completedLogins.get(loginId) ?? (
            await this.waitForNotification(
                "account/login/completed",
                (notification) => notification.loginId === loginId,
                timeoutMs
            )
        );
        this.completedLogins.delete(loginId);
        if (params.success !== true) {
            throw new Error(
                typeof params.error === "string"
                    ? params.error
                    : "ChatGPT 로그인이 완료되지 않았습니다."
            );
        }
    }

    public async cancelLogin(loginId: string): Promise<void> {
        await this.request("account/login/cancel", { loginId });
    }

    public async logout(): Promise<void> {
        await this.request("account/logout", {});
    }

    public async getRateLimits(): Promise<CodexRateLimits | null> {
        const response = await this.request("account/rateLimits/read", {}) as {
            rateLimits?: CodexRateLimits | null;
        };

        return response.rateLimits ?? null;
    }

    public async listPermissionProfiles(cwd: string): Promise<unknown> {
        return this.request("permissionProfile/list", {
            cwd,
            limit: 100
        });
    }

    public async runSandboxCommand(
        command: string[],
        cwd: string
    ): Promise<SandboxCommandResult> {
        if (command.length === 0) {
            throw new Error("실행할 샌드박스 검증 명령이 없습니다.");
        }
        return this.request("command/exec", {
            command,
            cwd,
            permissionProfile: KNOWLEDGE_PERMISSION_PROFILE,
            timeoutMs: 10_000
        }) as Promise<SandboxCommandResult>;
    }

    public async setupWindowsSandbox(
        mode: "elevated" | "unelevated"
    ): Promise<void> {
        if (process.platform !== "win32") {
            return;
        }
        const completion = this.waitForNotification(
            "windowsSandbox/setupCompleted",
            (params) => params.mode === mode,
            2 * 60_000
        );
        void completion.catch(() => undefined);
        const result = await this.request("windowsSandbox/setupStart", {
            mode
        }) as {
            started?: boolean;
        };
        if (!result.started) {
            throw new Error(`Windows Codex 샌드박스 설정을 시작하지 못했습니다: ${mode}`);
        }
        const params = await completion;
        if (params.success !== true) {
            throw new Error(
                typeof params.error === "string"
                    ? params.error
                    : `Windows Codex 샌드박스 설정 실패: ${mode}`
            );
        }
    }

    public async runAnalysis(input: AnalysisInput): Promise<AnalysisResult> {
        if (input.signal?.aborted) {
            throw new Error("사용자가 Codex 분석을 취소했습니다.");
        }
        const runtimeWorkingDirectory = path.resolve(input.cwd);
        if (
            this.options.permissionRoot &&
            !this.isPathInside(
                this.options.permissionRoot,
                runtimeWorkingDirectory
            )
        ) {
            throw new Error(
                "Codex 분석 작업 디렉터리가 허용된 임시 분석 작업영역 안에 있지 않습니다."
            );
        }
        if (input.signal?.aborted) {
            throw new Error("사용자가 Codex 분석을 취소했습니다.");
        }
        const threadResult = await this.request("thread/start", {
            cwd: runtimeWorkingDirectory,
            approvalPolicy: "never",
            config: {
                agents: {
                    enabled: false
                },
                web_search: "disabled"
            },
            environments: [],
            permissions: KNOWLEDGE_PERMISSION_PROFILE,
            serviceName: "knowledge_importer"
        }) as ThreadStartResult;
        this.assertThreadPermissionBoundary(
            threadResult,
            runtimeWorkingDirectory
        );
        const threadId = threadResult.thread.id;
        if (input.signal?.aborted) {
            throw new Error("사용자가 Codex 분석을 취소했습니다.");
        }
        const completedAgentMessages: string[] = [];
        let activeTurnId: string | undefined;
        let cancelCompletion: ((error: Error) => void) | undefined;
        let abortListener: (() => void) | undefined;

        const completion = new Promise<AnalysisResult>((resolve, reject) => {
            const timeout = setTimeout(() => {
                if (activeTurnId) {
                    void this.request("turn/interrupt", {
                        threadId,
                        turnId: activeTurnId
                    }).catch(() => undefined);
                }
                cleanup();
                reject(new Error("Codex 분석 시간이 초과되었습니다."));
            }, input.timeoutMs ?? 10 * 60_000);

            const onNotification = (message: RpcMessage) => {
                const params = message.params ?? {};
                const messageThreadId = typeof params.threadId === "string" ? params.threadId : undefined;
                const messageTurnId = typeof params.turnId === "string"
                    ? params.turnId
                    : this.readNestedString(params, ["turn", "id"]);

                if (messageThreadId && messageThreadId !== threadId) {
                    return;
                }

                if (
                    message.method === "item/completed" &&
                    (!activeTurnId || !messageTurnId || messageTurnId === activeTurnId)
                ) {
                    const item = params.item;
                    if (item && typeof item === "object") {
                        const typedItem = item as Record<string, unknown>;
                        if (
                            typedItem.type === "agentMessage" &&
                            typeof typedItem.text === "string" &&
                            typedItem.text.trim()
                        ) {
                            completedAgentMessages.push(typedItem.text.trim());
                        }
                    }
                }

                if (
                    message.method === "turn/completed" &&
                    (!activeTurnId || !messageTurnId || messageTurnId === activeTurnId)
                ) {
                    const turn = params.turn;
                    const typedTurn = turn && typeof turn === "object"
                        ? turn as Record<string, unknown>
                        : {};
                    const status = typedTurn.status;

                    cleanup();
                    if (status !== "completed") {
                        const error = typedTurn.error;
                        reject(new Error(`Codex 분석 실패: ${JSON.stringify(error ?? status)}`));
                        return;
                    }

                    const markdown = completedAgentMessages.at(-1)?.trim() ?? "";
                    if (!markdown) {
                        reject(new Error("Codex가 빈 Markdown을 반환했습니다."));
                        return;
                    }

                    resolve({
                        threadId,
                        turnId: activeTurnId ?? messageTurnId ?? "",
                        markdown
                    });
                }
            };

            const onProcessExit = (detail: unknown) => {
                cleanup();
                reject(new Error(`Codex App Server가 분석 중 종료되었습니다: ${JSON.stringify(detail)}`));
            };

            const onProcessError = (error: Error) => {
                cleanup();
                reject(error);
            };

            const cleanup = () => {
                clearTimeout(timeout);
                this.off("notification", onNotification);
                this.off("process-exit", onProcessExit);
                this.off("process-error", onProcessError);
                if (abortListener) {
                    input.signal?.removeEventListener("abort", abortListener);
                }
            };

            cancelCompletion = (error: Error) => {
                cleanup();
                reject(error);
            };
            this.on("notification", onNotification);
            this.once("process-exit", onProcessExit);
            this.once("process-error", onProcessError);
        });
        void completion.catch(() => undefined);
        abortListener = () => {
            if (activeTurnId) {
                void this.request("turn/interrupt", {
                    threadId,
                    turnId: activeTurnId
                }).catch(() => undefined);
            }
            cancelCompletion?.(new Error("사용자가 Codex 분석을 취소했습니다."));
        };
        input.signal?.addEventListener("abort", abortListener, {
            once: true
        });
        if (input.signal?.aborted) {
            abortListener();
        }

        const turnInput = [
            {
                type: "text",
                text: input.prompt
            },
            ...(input.localImagePaths ?? []).map((imagePath) => ({
                type: "localImage",
                path: imagePath
            }))
        ];

        let turnResult: TurnStartResult;
        try {
            turnResult = await this.request("turn/start", {
                threadId,
                input: turnInput,
                cwd: runtimeWorkingDirectory,
                approvalPolicy: "never",
                environments: [],
                permissions: KNOWLEDGE_PERMISSION_PROFILE
            }) as TurnStartResult;
        } catch (error) {
            const normalizedError = error instanceof Error ? error : new Error(String(error));
            cancelCompletion?.(normalizedError);
            await completion.catch(() => undefined);
            throw normalizedError;
        }
        activeTurnId = turnResult.turn.id;
        if (input.signal?.aborted) {
            void this.request("turn/interrupt", {
                threadId,
                turnId: activeTurnId
            }).catch(() => undefined);
        }

        return completion;
    }

    private assertThreadPermissionBoundary(
        result: ThreadStartResult,
        expectedRoot: string
    ): void {
        if (
            result.activePermissionProfile?.id !==
            KNOWLEDGE_PERMISSION_PROFILE
        ) {
            throw new Error(
                "Codex가 요청한 읽기 전용 permission profile을 적용하지 않았습니다."
            );
        }
        if (!this.pathsEqual(result.cwd, expectedRoot)) {
            throw new Error(
                "Codex가 요청한 분석 작업 디렉터리를 적용하지 않았습니다."
            );
        }
        if ((result.runtimeWorkspaceRoots?.length ?? 0) !== 0) {
            throw new Error(
                "Codex가 로컬 실행 환경 없이 시작되지 않았습니다: " +
                JSON.stringify(result.runtimeWorkspaceRoots ?? null)
            );
        }
    }

    private pathsEqual(left: string, right: string): boolean {
        const normalizedLeft = path.resolve(left);
        const normalizedRight = path.resolve(right);
        if (process.platform === "win32") {
            return normalizedLeft.localeCompare(
                normalizedRight,
                "en-US",
                { sensitivity: "accent" }
            ) === 0;
        }
        return normalizedLeft === normalizedRight;
    }

    private isPathInside(root: string, candidate: string): boolean {
        const resolvedRoot = path.resolve(root);
        const resolvedCandidate = path.resolve(candidate);
        if (this.pathsEqual(resolvedRoot, resolvedCandidate)) {
            return true;
        }
        const relative = path.relative(resolvedRoot, resolvedCandidate);
        return (
            relative !== ".." &&
            !relative.startsWith(`..${path.sep}`) &&
            !path.isAbsolute(relative)
        );
    }

    private attachProcessHandlers(): void {
        if (!this.child) {
            throw new Error("Codex App Server 프로세스가 없습니다.");
        }

        this.lineReader = readline.createInterface({
            input: this.child.stdout
        });
        this.lineReader.on("line", (line) => {
            this.handleLine(line);
        });
        this.child.stderr.on("data", (chunk: Buffer) => {
            this.emit("stderr", chunk.toString("utf8"));
        });
        this.child.once("error", (error) => {
            this.rejectAll(new Error(`Codex App Server 실행 실패: ${error.message}`));
            this.emit("process-error", error);
        });
        this.child.once("exit", (code, signal) => {
            const error = new Error(
                `Codex App Server가 종료되었습니다. code=${String(code)} signal=${String(signal)}`
            );
            this.rejectAll(error);
            this.emit("process-exit", { code, signal });
            this.started = false;
        });
    }

    private handleLine(line: string): void {
        if (!line.trim()) {
            return;
        }

        let message: RpcMessage;
        try {
            message = JSON.parse(line) as RpcMessage;
        } catch {
            this.emit("protocol-error", new Error(`JSONL 파싱 실패: ${line}`));
            return;
        }

        if (typeof message.id === "number") {
            const pending = this.pending.get(message.id);
            if (!pending) {
                return;
            }

            clearTimeout(pending.timer);
            this.pending.delete(message.id);

            if (message.error) {
                pending.reject(new Error(
                    `Codex App Server 오류 ${message.error.code}: ${message.error.message}`
                ));
            } else {
                pending.resolve(message.result);
            }
            return;
        }

        if (message.method) {
            if (
                message.method === "account/login/completed" &&
                typeof message.params?.loginId === "string"
            ) {
                this.completedLogins.set(
                    message.params.loginId,
                    message.params
                );
                while (this.completedLogins.size > 20) {
                    const oldest = this.completedLogins.keys().next().value;
                    if (typeof oldest !== "string") {
                        break;
                    }
                    this.completedLogins.delete(oldest);
                }
            }
            this.emit("notification", message);
            this.emit(message.method, message.params ?? {});
        }
    }

    private request(method: string, params: Record<string, unknown>): Promise<unknown> {
        if (!this.child?.stdin.writable) {
            throw new Error("Codex App Server에 연결되지 않았습니다.");
        }

        const id = this.nextRequestId++;
        const promise = new Promise<unknown>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`Codex App Server 요청 시간이 초과되었습니다: ${method}`));
            }, this.options.requestTimeoutMs);

            this.pending.set(id, {
                resolve,
                reject,
                timer
            });
        });

        this.child.stdin.write(`${JSON.stringify({ method, id, params })}\n`);
        return promise;
    }

    private notify(method: string, params: Record<string, unknown>): void {
        if (!this.child?.stdin.writable) {
            throw new Error("Codex App Server에 연결되지 않았습니다.");
        }

        this.child.stdin.write(`${JSON.stringify({ method, params })}\n`);
    }

    private waitForNotification(
        method: string,
        predicate: (params: Record<string, unknown>) => boolean,
        timeoutMs: number
    ): Promise<Record<string, unknown>> {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                cleanup();
                reject(new Error(`Codex 알림 대기 시간이 초과되었습니다: ${method}`));
            }, timeoutMs);

            const listener = (params: Record<string, unknown>) => {
                if (!predicate(params)) {
                    return;
                }
                cleanup();
                resolve(params);
            };

            const cleanup = () => {
                clearTimeout(timer);
                this.off(method, listener);
            };

            this.on(method, listener);
        });
    }

    private rejectAll(error: Error): void {
        for (const pending of this.pending.values()) {
            clearTimeout(pending.timer);
            pending.reject(error);
        }
        this.pending.clear();
    }

    private readNestedString(
        value: Record<string, unknown>,
        keys: string[]
    ): string | undefined {
        let current: unknown = value;
        for (const key of keys) {
            if (!current || typeof current !== "object") {
                return undefined;
            }
            current = (current as Record<string, unknown>)[key];
        }

        return typeof current === "string" ? current : undefined;
    }
}
