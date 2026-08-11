import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, describe, expect, it } from "vitest";

const temporaryRoots: string[] = [];

afterEach(async () => {
    await Promise.all(temporaryRoots.splice(0).map((entry) => rm(entry, {
        recursive: true,
        force: true
    })));
});

describe("Knowledge MCP STDIO", () => {
    it("초기화하고 읽기 전용 도구 8개를 실제 호출한다", async () => {
        const root = await mkdtemp(path.join(os.tmpdir(), "knowledge-mcp-stdio-"));
        temporaryRoots.push(root);
        const project = path.join(root, "공통");
        await Promise.all([
            mkdir(path.join(project, "source"), { recursive: true }),
            mkdir(path.join(project, "document"), { recursive: true })
        ]);
        await writeFile(path.join(project, "source", "메모.txt"), "synthetic", "utf8");
        await writeFile(path.join(project, "document", "메모.md"), [
            "---",
            "title: 합성 메모",
            "document_type: 테스트",
            "source: ../source/메모.txt",
            "tags:",
            "  - synthetic",
            "---",
            "",
            "# 합성 메모",
            "",
            "MCP 통합 검색 키워드"
        ].join("\n"), "utf8");
        await writeFile(path.join(project, "document", "관련.md"), [
            "---",
            "title: 관련 합성 문서",
            "tags:",
            "  - synthetic",
            "---",
            "",
            "# 관련 합성 문서",
            "",
            "합성 메모와 관련된 내용"
        ].join("\n"), "utf8");
        const client = new Client({
            name: "knowledge-mcp-test",
            version: "0.1.0"
        });
        const transport = new StdioClientTransport({
            command: process.execPath,
            args: [
                path.resolve("node_modules", "tsx", "dist", "cli.mjs"),
                path.resolve("apps", "mcp-server", "src", "server.ts"),
                "--root",
                root
            ],
            cwd: process.cwd(),
            stderr: "pipe"
        });

        try {
            await client.connect(transport);
            const tools = await client.listTools();
            expect(tools.tools.map((tool) => tool.name).sort()).toEqual([
                "check_source_exists",
                "find_related_notes",
                "get_note_metadata",
                "list_notes",
                "list_projects",
                "read_note",
                "search_by_tag",
                "search_notes"
            ]);
            expect(tools.tools.some((tool) => (
                /write|delete|move|overwrite/i.test(tool.name)
            ))).toBe(false);
            const projects = await client.callTool({
                name: "list_projects",
                arguments: {}
            });
            expect(JSON.stringify(projects)).toContain("공통");
            const notes = await client.callTool({
                name: "list_notes",
                arguments: {
                    project: "공통"
                }
            });
            expect(JSON.stringify(notes)).toContain("합성 메모");
            const search = await client.callTool({
                name: "search_notes",
                arguments: {
                    query: "통합 검색"
                }
            });
            expect(JSON.stringify(search)).toContain("합성 메모");
            const read = await client.callTool({
                name: "read_note",
                arguments: {
                    relativePath: "공통/document/메모.md"
                }
            });
            expect(JSON.stringify(read)).toContain("MCP 통합 검색 키워드");
            const metadata = await client.callTool({
                name: "get_note_metadata",
                arguments: {
                    relativePath: "공통/document/메모.md"
                }
            });
            expect(JSON.stringify(metadata)).toContain("synthetic");
            const tagged = await client.callTool({
                name: "search_by_tag",
                arguments: {
                    tag: "synthetic"
                }
            });
            expect(JSON.stringify(tagged)).toContain("관련 합성 문서");
            const related = await client.callTool({
                name: "find_related_notes",
                arguments: {
                    relativePath: "공통/document/메모.md"
                }
            });
            expect(JSON.stringify(related)).toContain("관련 합성 문서");
            const source = await client.callTool({
                name: "check_source_exists",
                arguments: {
                    relativePath: "공통/document/메모.md"
                }
            });
            const sourceContent = source.content as Array<{
                type: "text";
                text: string;
            }>;
            const sourceText = sourceContent[0]!.text;
            expect(JSON.parse(sourceText)).toMatchObject({
                exists: true
            });
            const oversizedQuery = await client.callTool({
                name: "search_notes",
                arguments: {
                    query: "x".repeat(1001)
                }
            });
            expect(oversizedQuery.isError).toBe(true);
        } finally {
            await client.close();
        }
    }, 30_000);
});
