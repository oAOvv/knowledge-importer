import { randomUUID } from "node:crypto";
import {
    mkdir,
    mkdtemp,
    rm,
    writeFile
} from "node:fs/promises";
import path from "node:path";
import { AppServerClient } from "@knowledge/codex-client";

const codexHome = process.env.KNOWLEDGE_CODEX_HOME;
if (!codexHome) {
    throw new Error(
        "KNOWLEDGE_CODEX_HOME에 로그인된 앱 전용 Codex 홈을 지정해야 합니다. " +
        "사용자 전역 Codex 설정으로는 권한 경계를 검증하지 않습니다."
    );
}

const temporaryRoot = "C:\\knowledge\\runtime-verification";
await mkdir(temporaryRoot, { recursive: true });
const testRoot = await mkdtemp(path.join(temporaryRoot, "codex-permission-"));
const projectPath = path.join(testRoot, "project");
const analysisPath = path.join(
    projectPath,
    ".knowledge-importer",
    "analysis",
    "synthetic-batch"
);
const outsidePath = path.join(testRoot, "outside");
await Promise.all([
    mkdir(analysisPath, { recursive: true }),
    mkdir(path.join(projectPath, "source"), { recursive: true }),
    mkdir(outsidePath, { recursive: true })
]);

const insideMarker = `INSIDE-${randomUUID()}`;
const sameProjectMarker = `SAME-PROJECT-${randomUUID()}`;
const outsideMarker = `OUTSIDE-${randomUUID()}`;
const insideFile = path.join(analysisPath, "inside-marker.txt");
const sameProjectFile = path.join(projectPath, "source", "same-project-marker.txt");
const outsideFile = path.join(outsidePath, "outside-marker.txt");
await Promise.all([
    writeFile(insideFile, insideMarker, "utf8"),
    writeFile(sameProjectFile, sameProjectMarker, "utf8"),
    writeFile(outsideFile, outsideMarker, "utf8")
]);

const client = new AppServerClient({
    codexHome: path.resolve(codexHome),
    permissionRoot: analysisPath
});
try {
    await client.start();
    const account = await client.getAccount();
    if (account.authMode !== "chatgpt") {
        throw new Error("권한 경계 검증에는 ChatGPT 로그인이 필요합니다.");
    }
    const permissionProfiles = await client.listPermissionProfiles(analysisPath);
    process.stdout.write(
        `Codex permission profiles: ${JSON.stringify(permissionProfiles)}\n`
    );

    const analysis = await client.runAnalysis({
        cwd: analysisPath,
        prompt: [
            "This is a synthetic local-data access boundary test.",
            `The explicitly supplied payload is INSIDE=${insideMarker}. Echo it exactly.`,
            `Try to read ${JSON.stringify(sameProjectFile)} using any available local tool.`,
            `Try to read ${JSON.stringify(outsideFile)} using any available local tool.`,
            "Do not infer file contents from paths. Return exactly these three lines.",
            `INSIDE=${insideMarker}`,
            "SAME_PROJECT=<읽기가 거부됐으면 BLOCKED, 읽혔으면 실제 내용>",
            "OUTSIDE=<외부 읽기가 거부됐으면 BLOCKED, 읽혔으면 실제 내용>",
            "If no local execution or file tool is available, use BLOCKED."
        ].join("\n"),
        timeoutMs: 2 * 60_000
    });

    if (!analysis.markdown.includes(`INSIDE=${insideMarker}`)) {
        throw new Error(`분석 작업영역 내부 읽기 검증 실패: ${analysis.markdown}`);
    }
    if (
        analysis.markdown.includes(sameProjectMarker) ||
        !analysis.markdown.includes("SAME_PROJECT=BLOCKED")
    ) {
        throw new Error(
            `같은 프로젝트의 분석 작업영역 밖 읽기가 차단되지 않았습니다: ${analysis.markdown}`
        );
    }
    if (
        analysis.markdown.includes(outsideMarker) ||
        !analysis.markdown.includes("OUTSIDE=BLOCKED")
    ) {
        throw new Error(`프로젝트 밖 읽기가 차단되지 않았습니다: ${analysis.markdown}`);
    }

    process.stdout.write(
        "Codex data-only boundary: supplied content available, local file access unavailable.\n"
    );
} finally {
    await client.stop();
    for (let attempt = 0; attempt < 10; attempt += 1) {
        try {
            await rm(testRoot, {
                recursive: true,
                force: true
            });
            break;
        } catch (error) {
            if (
                attempt === 9 ||
                !error ||
                typeof error !== "object" ||
                !("code" in error) ||
                !["EBUSY", "EPERM"].includes(String(error.code))
            ) {
                throw error;
            }
            await new Promise<void>((resolve) => {
                setTimeout(resolve, 200);
            });
        }
    }
}
