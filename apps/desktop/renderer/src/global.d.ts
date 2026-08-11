import type { DesktopApi } from "@knowledge/shared";

declare global {
    interface Window {
        knowledgeApi: DesktopApi;
    }
}

export {};
