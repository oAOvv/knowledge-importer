import process from "node:process";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { KnowledgeRepository } from "./repository";

function parseRootArgument(args: string[]): string {
    const rootIndex = args.indexOf("--root");
    if (rootIndex >= 0) {
        const root = args[rootIndex + 1];
        if (!root) {
            throw new Error("--root 뒤에 Knowledge 경로가 필요합니다.");
        }
        return root;
    }
    return process.env.KNOWLEDGE_ROOT || "C:\\knowledge";
}

function textResult(value: unknown) {
    return {
        content: [{
            type: "text" as const,
            text: JSON.stringify(value, null, 2)
        }]
    };
}

async function runServer(args = process.argv.slice(2)): Promise<void> {
    const repository = new KnowledgeRepository(parseRootArgument(args));
    await repository.initialize();
    const server = new McpServer({
        name: "knowledge-mcp",
        version: "0.1.0"
    });

    server.registerTool(
        "list_projects",
        {
            title: "Knowledge 프로젝트 목록",
            description: "Knowledge 루트에서 document 폴더가 있는 프로젝트를 읽기 전용으로 나열합니다. 기존 문서 폴더도 호환됩니다.",
            inputSchema: {}
        },
        async () => textResult(await repository.listProjects())
    );
    server.registerTool(
        "list_notes",
        {
            title: "Markdown 문서 목록",
            description: "전체 또는 지정 프로젝트의 Markdown 문서 메타데이터를 나열합니다.",
            inputSchema: {
                project: z.string().min(1).max(4096).optional()
            }
        },
        async ({ project }) => textResult(await repository.listNotes(project))
    );
    server.registerTool(
        "search_notes",
        {
            title: "Markdown 내용 검색",
            description: "제목, 태그, Markdown 본문에서 키워드를 검색합니다.",
            inputSchema: {
                query: z.string().min(1).max(1000),
                limit: z.number().int().min(1).max(100).optional()
            }
        },
        async ({ query, limit }) => textResult(
            await repository.searchNotes(query, limit)
        )
    );
    server.registerTool(
        "read_note",
        {
            title: "Markdown 문서 읽기",
            description: "Knowledge 루트 안의 Markdown 한 개를 읽습니다.",
            inputSchema: {
                relativePath: z.string().min(1).max(4096)
            }
        },
        async ({ relativePath }) => textResult(
            await repository.readNote(relativePath)
        )
    );
    server.registerTool(
        "get_note_metadata",
        {
            title: "문서 메타데이터 조회",
            description: "Markdown Frontmatter와 파일 메타데이터를 조회합니다.",
            inputSchema: {
                relativePath: z.string().min(1).max(4096)
            }
        },
        async ({ relativePath }) => textResult(
            await repository.getNoteMetadata(relativePath)
        )
    );
    server.registerTool(
        "search_by_tag",
        {
            title: "태그 검색",
            description: "정확히 일치하는 Frontmatter 태그로 문서를 검색합니다.",
            inputSchema: {
                tag: z.string().min(1).max(200)
            }
        },
        async ({ tag }) => textResult(await repository.searchByTag(tag))
    );
    server.registerTool(
        "find_related_notes",
        {
            title: "관련 문서 찾기",
            description: "공통 태그와 제목 단어를 기준으로 관련 문서를 찾습니다.",
            inputSchema: {
                relativePath: z.string().min(1).max(4096),
                limit: z.number().int().min(1).max(50).optional()
            }
        },
        async ({ relativePath, limit }) => textResult(
            await repository.findRelatedNotes(relativePath, limit)
        )
    );
    server.registerTool(
        "check_source_exists",
        {
            title: "원본 파일 존재 확인",
            description: "문서 Frontmatter의 상대 원본 경로가 Knowledge 루트 안에 실제 존재하는지 확인합니다.",
            inputSchema: {
                relativePath: z.string().min(1).max(4096)
            }
        },
        async ({ relativePath }) => textResult(
            await repository.checkSourceExists(relativePath)
        )
    );

    await server.connect(new StdioServerTransport());
}

runServer().catch((error) => {
    process.stderr.write(
        `Knowledge MCP Server 시작 실패: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`
    );
    process.exitCode = 1;
});
