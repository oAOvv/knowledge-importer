import { spawn } from "node:child_process";
import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { AppServerClient } from "@knowledge/codex-client";
import { atomicWriteUtf8, hashFile, hashText } from "@knowledge/core";
import {
    createMarkdownDocument,
    stripOuterCodeFence,
    validateMarkdownDocument
} from "@knowledge/markdown";

const args = new Set(process.argv.slice(2));
const client = new AppServerClient();

function accountSummary(account: Awaited<ReturnType<AppServerClient["getAccount"]>>): object {
    return {
        authMode: account.authMode,
        planType: account.planType,
        requiresOpenaiAuth: account.requiresOpenaiAuth
    };
}

function openExternal(url: string): void {
    if (process.platform === "win32") {
        const child = spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], {
            detached: true,
            stdio: "ignore",
            windowsHide: true
        });
        child.unref();
        return;
    }

    const command = process.platform === "darwin" ? "open" : "xdg-open";
    const child = spawn(command, [url], {
        detached: true,
        stdio: "ignore"
    });
    child.unref();
}

async function ensureLogin(): Promise<void> {
    const account = await client.getAccount();
    if (account.authMode === "chatgpt") {
        return;
    }

    if (args.has("--device")) {
        const login = await client.startDeviceLogin();
        console.log(`디바이스 로그인 URL: ${login.verificationUrl}`);
        console.log(`사용자 코드: ${login.userCode}`);
        await client.waitForLogin(login.loginId);
        return;
    }

    if (args.has("--login")) {
        const login = await client.startBrowserLogin();
        console.log(`브라우저 로그인 URL: ${login.authUrl}`);
        openExternal(login.authUrl);
        await client.waitForLogin(login.loginId);
        return;
    }

    throw new Error(
        "ChatGPT 로그인이 필요합니다. 브라우저 로그인은 `npm run verify:codex:login`, " +
        "디바이스 코드는 `npm run verify:codex -- --device`를 사용하세요."
    );
}

async function writeGeneratedFile(filePath: string, contents: string): Promise<void> {
    let existingHash: string | undefined;
    try {
        await access(filePath);
        existingHash = await hashFile(filePath);
    } catch {
        existingHash = undefined;
    }

    await atomicWriteUtf8(filePath, contents, {
        ...(existingHash ? { expectedExistingHash: existingHash } : {})
    });
}

async function main(): Promise<void> {
    await client.start();
    console.log("Codex 런타임:", client.launchInfo);

    const initialAccount = await client.getAccount();
    console.log("초기 계정 상태:", accountSummary(initialAccount));
    if (args.has("--account-only")) {
        if (initialAccount.authMode === "chatgpt") {
            console.log("초기 사용량 상태:", await client.getRateLimits());
        }
        return;
    }

    await ensureLogin();
    const account = await client.getAccount();
    const rateLimits = await client.getRateLimits();
    console.log("계정 상태:", accountSummary(account));
    console.log("사용량 상태:", rateLimits);

    if (args.has("--image")) {
        const projectDirectory = path.join(
            process.cwd(),
            "samples",
            "test-vault",
            "공통"
        );
        const sourceDirectory = path.join(projectDirectory, "source");
        const outputDirectory = path.join(projectDirectory, "document");
        await Promise.all([
            mkdir(sourceDirectory, { recursive: true }),
            mkdir(outputDirectory, { recursive: true })
        ]);
        const imagePath = path.join(sourceDirectory, "codex-image-verification.png");
        const outputPath = path.join(outputDirectory, "codex-image-verification.md");
        const canvas = createCanvas(480, 240);
        const context = canvas.getContext("2d");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, 480, 240);
        context.fillStyle = "#1f6b52";
        context.fillRect(40, 70, 130, 80);
        context.fillStyle = "#2c5f9e";
        context.fillRect(310, 70, 130, 80);
        context.fillStyle = "#111111";
        context.font = "bold 24px sans-serif";
        context.fillText("API", 82, 118);
        context.fillStyle = "#ffffff";
        context.fillText("DB", 355, 118);
        context.strokeStyle = "#222222";
        context.lineWidth = 5;
        context.beginPath();
        context.moveTo(180, 110);
        context.lineTo(295, 110);
        context.lineTo(275, 95);
        context.moveTo(295, 110);
        context.lineTo(275, 125);
        context.stroke();
        await writeFile(imagePath, canvas.toBuffer("image/png"));
        const analysis = await client.runAnalysis({
            prompt: [
                "첨부한 합성 이미지에서 직접 보이는 내용만 표준 Markdown으로 정리한다.",
                "보이지 않는 기술이나 연결을 추측하지 않는다.",
                "결과 앞뒤 설명과 코드 펜스를 붙이지 않는다.",
                "첫 제목은 '# 합성 구성도 검증'으로 한다.",
                "색상, 보이는 텍스트, 화살표 방향을 기록한다."
            ].join("\n"),
            cwd: projectDirectory,
            localImagePaths: [imagePath]
        });
        const body = stripOuterCodeFence(analysis.markdown);
        const markdown = createMarkdownDocument({
            title: "합성 구성도 검증",
            documentType: "이미지",
            project: "공통",
            source: "../source/codex-image-verification.png",
            sourceType: ".png",
            sourceHash: await hashFile(imagePath),
            importedAt: new Date().toISOString(),
            status: "generated",
            tags: ["공통", "이미지", "기술 검증"]
        }, body);
        const validation = validateMarkdownDocument(markdown);
        if (!validation.valid) {
            throw new Error(`이미지 Markdown 검증 실패: ${validation.errors.join(", ")}`);
        }
        await writeGeneratedFile(outputPath, markdown);
        console.log(`이미지 검증 Markdown 저장 완료: ${outputPath}`);
        console.log(`Codex thread=${analysis.threadId} turn=${analysis.turnId}`);
        return;
    }

    const sourceText = "Knowledge Importer 기술 검증이 성공했습니다.";
    const prompt = [
        "당신은 로컬 Knowledge 저장소에 들어갈 문서를 정리하는 도우미다.",
        "아래 문장을 근거로만 표준 Markdown 본문을 작성한다.",
        "결과 앞뒤 설명과 코드 펜스를 붙이지 않는다.",
        "",
        `원문: ${sourceText}`,
        "",
        "반드시 다음 구조를 사용한다:",
        "# Codex 기술 검증",
        "## 요약",
        "## 확인된 내용"
    ].join("\n");

    const analysis = await client.runAnalysis({
        prompt,
        cwd: process.cwd()
    });
    const body = stripOuterCodeFence(analysis.markdown);
    const projectDirectory = path.join(
        process.cwd(),
        "samples",
        "test-vault",
        "공통"
    );
    const sourceDirectory = path.join(projectDirectory, "source");
    const outputDirectory = path.join(projectDirectory, "document");
    await Promise.all([
        mkdir(sourceDirectory, { recursive: true }),
        mkdir(outputDirectory, { recursive: true })
    ]);
    const sourcePath = path.join(sourceDirectory, "codex-verification.txt");
    const outputPath = path.join(outputDirectory, "codex-verification.md");
    await writeGeneratedFile(sourcePath, `${sourceText}\n`);
    const markdown = createMarkdownDocument({
        title: "Codex 기술 검증",
        documentType: "기술 검증",
        project: "공통",
        source: "../source/codex-verification.txt",
        sourceType: ".txt",
        sourceHash: hashText(`${sourceText}\n`),
        importedAt: new Date().toISOString(),
        status: "generated",
        tags: ["공통", "기술 검증"]
    }, body);
    const validation = validateMarkdownDocument(markdown);

    if (!validation.valid) {
        throw new Error(`Markdown 검증 실패: ${validation.errors.join(", ")}`);
    }

    await access(sourcePath);
    await writeGeneratedFile(outputPath, markdown);
    console.log(`검증 Markdown 저장 완료: ${outputPath}`);
    console.log(`Codex thread=${analysis.threadId} turn=${analysis.turnId}`);
}

main()
    .catch((error) => {
        console.error(error instanceof Error ? error.stack : error);
        process.exitCode = 1;
    })
    .finally(async () => {
        await client.stop();
    });
