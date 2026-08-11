import {
    mkdtemp,
    mkdir,
    rm,
    writeFile
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AppServerClient } from "./app-server-client";
import { KNOWLEDGE_PERMISSION_PROFILE } from "./codex-runtime";

const temporaryRoots: string[] = [];

afterEach(async () => {
    await Promise.all(temporaryRoots.splice(0).map((entry) => rm(entry, {
        recursive: true,
        force: true
    })));
});

async function fakeServer(): Promise<{
    scriptPath: string;
    root: string;
    project: string;
}> {
    const root = await mkdtemp(path.join(os.tmpdir(), "knowledge-codex-client-"));
    temporaryRoots.push(root);
    const project = path.join(root, "project");
    const scriptPath = path.join(root, "fake-app-server.mjs");
    await mkdir(project, { recursive: true });
    await writeFile(scriptPath, `
import readline from "node:readline";
import path from "node:path";

const lines = readline.createInterface({ input: process.stdin });
const send = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
const expectedProject = ${JSON.stringify(project)};
let expectedAnalysisCwd = expectedProject;
for await (const line of lines) {
    const message = JSON.parse(line);
    if (message.method === "initialize") {
        send({ id: message.id, result: {} });
    } else if (message.method === "account/login/start") {
        send({
            method: "account/login/completed",
            params: {
                loginId: "login-early",
                success: true
            }
        });
        send({
            id: message.id,
            result: {
                type: "chatgpt",
                loginId: "login-early",
                authUrl: "https://auth.openai.com/"
            }
        });
    } else if (message.method === "thread/start") {
        const cwdInsideProject = (
            message.params.cwd === expectedProject ||
            message.params.cwd.startsWith(expectedProject + path.sep)
        );
        if (
            message.params.permissions !== ${JSON.stringify(KNOWLEDGE_PERMISSION_PROFILE)} ||
            !cwdInsideProject ||
            message.params.environments?.length !== 0 ||
            message.params.config?.agents?.enabled !== false ||
            message.params.config?.web_search !== "disabled" ||
            "runtimeWorkspaceRoots" in message.params ||
            "sandbox" in message.params
        ) {
            send({ id: message.id, error: { code: -1, message: "bad thread permissions" } });
        } else {
            expectedAnalysisCwd = message.params.cwd;
            send({
                id: message.id,
                result: {
                    activePermissionProfile: {
                        id: ${JSON.stringify(KNOWLEDGE_PERMISSION_PROFILE)}
                    },
                    cwd: expectedAnalysisCwd,
                    runtimeWorkspaceRoots: [],
                    thread: { id: "thread-1" }
                }
            });
        }
    } else if (message.method === "turn/start") {
        if (
            message.params.permissions !== ${JSON.stringify(KNOWLEDGE_PERMISSION_PROFILE)} ||
            message.params.cwd !== expectedAnalysisCwd ||
            message.params.environments?.length !== 0 ||
            "runtimeWorkspaceRoots" in message.params ||
            "sandboxPolicy" in message.params
        ) {
            send({ id: message.id, error: { code: -1, message: "bad turn permissions" } });
            continue;
        }
        const prompt = message.params.input[0].text;
        send({ id: message.id, result: { turn: { id: "turn-1" } } });
        if (prompt === "HANG") {
            continue;
        }
        if (prompt !== "EMPTY") {
            send({
                method: "item/completed",
                params: {
                    threadId: "thread-1",
                    turnId: "turn-1",
                    item: { type: "agentMessage", text: "# 검증 성공" }
                }
            });
        }
        send({
            method: "turn/completed",
            params: {
                threadId: "thread-1",
                turnId: "turn-1",
                turn: { status: "completed" }
            }
        });
    } else if (message.method === "turn/interrupt") {
        send({ id: message.id, result: {} });
        send({
            method: "turn/completed",
            params: {
                threadId: "thread-1",
                turnId: "turn-1",
                turn: { status: "interrupted" }
            }
        });
    }
}
`, "utf8");
    return {
        scriptPath,
        root,
        project
    };
}

describe("AppServerClient", () => {
    it("대기 등록 전에 도착한 로그인 완료 알림도 login ID로 소비한다", async () => {
        const fixture = await fakeServer();
        const client = new AppServerClient({
            codexPath: fixture.scriptPath
        });
        await client.start();

        const login = await client.startBrowserLogin();
        await expect(client.waitForLogin(
            login.loginId,
            100
        )).resolves.toBeUndefined();
        await client.stop();
    });

    it("커스텀 permission profile로 분석하고 레거시 sandbox 필드를 보내지 않는다", async () => {
        const fixture = await fakeServer();
        const client = new AppServerClient({
            codexPath: fixture.scriptPath,
            codexHome: path.join(fixture.root, "codex-home"),
            permissionRoot: fixture.project
        });

        const launch = client.launchInfo;
        expect(launch.args.join(" ")).toContain('":root" = "deny"');
        expect(launch.args.join(" ")).not.toContain('":workspace_roots"');
        await client.start();
        const result = await client.runAnalysis({
            prompt: "NORMAL",
            cwd: fixture.project
        });

        expect(result.markdown).toBe("# 검증 성공");
        await client.stop();
    });

    it("빈 Codex 응답을 거부한다", async () => {
        const fixture = await fakeServer();
        const client = new AppServerClient({
            codexPath: fixture.scriptPath,
            permissionRoot: fixture.project
        });
        await client.start();

        await expect(client.runAnalysis({
            prompt: "EMPTY",
            cwd: fixture.project
        })).rejects.toThrow("빈 Markdown");
        await client.stop();
    });

    it("분석 디렉터리가 허용된 작업영역과 다르면 시작 전에 거부한다", async () => {
        const fixture = await fakeServer();
        const client = new AppServerClient({
            codexPath: fixture.scriptPath,
            permissionRoot: fixture.project
        });
        await client.start();

        await expect(client.runAnalysis({
            prompt: "NORMAL",
            cwd: path.join(fixture.root, "outside")
        })).rejects.toThrow("허용된 임시 분석 작업영역");
        await client.stop();
    });

    it("허용된 임시 분석 작업영역의 파일별 하위 디렉터리를 허용한다", async () => {
        const fixture = await fakeServer();
        const analysisDirectory = path.join(fixture.project, "job-1");
        await mkdir(analysisDirectory, { recursive: true });
        const client = new AppServerClient({
            codexPath: fixture.scriptPath,
            permissionRoot: fixture.project
        });
        await client.start();

        await expect(client.runAnalysis({
            prompt: "NORMAL",
            cwd: analysisDirectory
        })).resolves.toMatchObject({
            markdown: "# 검증 성공"
        });
        await client.stop();
    });

    it("취소 신호가 오면 진행 중인 턴을 중단한다", async () => {
        const fixture = await fakeServer();
        const client = new AppServerClient({
            codexPath: fixture.scriptPath,
            permissionRoot: fixture.project
        });
        const controller = new AbortController();
        await client.start();
        const pending = client.runAnalysis({
            prompt: "HANG",
            cwd: fixture.project,
            signal: controller.signal
        });
        setTimeout(() => controller.abort(), 30);

        await expect(pending).rejects.toThrow("취소");
        await client.stop();
    });

    it("이미 취소된 요청은 새 분석 thread를 만들지 않고 거부한다", async () => {
        const fixture = await fakeServer();
        const client = new AppServerClient({
            codexPath: fixture.scriptPath,
            permissionRoot: fixture.project
        });
        const controller = new AbortController();
        controller.abort();
        await client.start();

        await expect(client.runAnalysis({
            prompt: "NORMAL",
            cwd: fixture.project,
            signal: controller.signal
        })).rejects.toThrow("취소");
        await client.stop();
    });

    it("분석 시간이 초과되면 진행 중인 턴을 중단한다", async () => {
        const fixture = await fakeServer();
        const client = new AppServerClient({
            codexPath: fixture.scriptPath,
            permissionRoot: fixture.project
        });
        await client.start();

        await expect(client.runAnalysis({
            prompt: "HANG",
            cwd: fixture.project,
            timeoutMs: 30
        })).rejects.toThrow("시간이 초과");
        await client.stop();
    });
});
