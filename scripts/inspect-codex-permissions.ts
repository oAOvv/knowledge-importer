import { AppServerClient } from "@knowledge/codex-client";

const client = new AppServerClient({
    requestTimeoutMs: 30_000
});
client.on("stderr", (message: string) => {
    process.stderr.write(message);
});

try {
    await client.start();
    const result = await client.listPermissionProfiles(process.cwd());
    process.stdout.write(`${JSON.stringify(result, null, 4)}\n`);
} finally {
    await client.stop();
}
