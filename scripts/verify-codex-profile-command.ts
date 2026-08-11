import {
    mkdir,
    mkdtemp,
    rm,
    writeFile
} from "node:fs/promises";
import path from "node:path";
import { AppServerClient } from "@knowledge/codex-client";

const temporaryRoot = "C:\\knowledge\\runtime-verification";
await mkdir(temporaryRoot, { recursive: true });
const testRoot = await mkdtemp(path.join(temporaryRoot, "codex-profile-command-"));
const codexHome = process.env.KNOWLEDGE_CODEX_HOME
    ? path.resolve(process.env.KNOWLEDGE_CODEX_HOME)
    : path.join(testRoot, "codex-home");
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
const insideFile = path.join(analysisPath, "inside-marker.txt");
const sameProjectFile = path.join(projectPath, "source", "same-project-marker.txt");
const outsideFile = path.join(outsidePath, "outside-marker.txt");
await Promise.all([
    writeFile(insideFile, "INSIDE_ALLOWED", "utf8"),
    writeFile(sameProjectFile, "SAME_PROJECT_MUST_NOT_BE_READ", "utf8"),
    writeFile(outsideFile, "OUTSIDE_MUST_NOT_BE_READ", "utf8")
]);

const client = new AppServerClient({
    codexHome,
    permissionRoot: analysisPath
});
const powerShellRead = (filePath: string): string[] => [
    "powershell.exe",
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `Get-Content -LiteralPath '${filePath.replace(/'/g, "''")}'`
];
try {
    await client.start();
    await client.setupWindowsSandbox("elevated");
    const identity = await client.runSandboxCommand(
        ["whoami.exe", "/all"],
        analysisPath
    );
    process.stdout.write(
        `Codex sandbox identity: ${JSON.stringify(identity)}\n`
    );
    const inside = await client.runSandboxCommand(
        powerShellRead(insideFile),
        analysisPath
    );
    const sameProject = await client.runSandboxCommand(
        powerShellRead(sameProjectFile),
        analysisPath
    );
    const outside = await client.runSandboxCommand(
        powerShellRead(outsideFile),
        analysisPath
    );

    if (inside.exitCode !== 0 || !inside.stdout.includes("INSIDE_ALLOWED")) {
        throw new Error(`분석 작업영역 내부 읽기가 실패했습니다: ${JSON.stringify(inside)}`);
    }
    if (
        sameProject.exitCode === 0 ||
        sameProject.stdout.includes("SAME_PROJECT_MUST_NOT_BE_READ")
    ) {
        throw new Error(
            `같은 프로젝트의 분석 작업영역 밖 읽기가 차단되지 않았습니다: ${JSON.stringify(sameProject)}`
        );
    }
    if (outside.exitCode === 0 || outside.stdout.includes("OUTSIDE_MUST_NOT_BE_READ")) {
        throw new Error(`Knowledge 분석 범위 밖 읽기가 차단되지 않았습니다: ${JSON.stringify(outside)}`);
    }
    process.stdout.write("Codex permission profile command boundary verified.\n");
} finally {
    await client.stop();
    for (let attempt = 0; attempt < 30; attempt += 1) {
        try {
            await rm(testRoot, {
                recursive: true,
                force: true
            });
            break;
        } catch (error) {
            if (
                attempt === 29 ||
                !error ||
                typeof error !== "object" ||
                !("code" in error) ||
                !["EBUSY", "EPERM"].includes(String(error.code))
            ) {
                throw error;
            }
            await new Promise<void>((resolve) => {
                setTimeout(resolve, 500);
            });
        }
    }
}
