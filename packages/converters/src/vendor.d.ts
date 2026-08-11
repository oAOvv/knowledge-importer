declare module "turndown-plugin-gfm" {
    import type TurndownService from "turndown";

    export const gfm: Parameters<TurndownService["use"]>[0];
}

declare module "jsdom" {
    export interface ConstructorOptions {
        contentType?: string;
        url?: string;
    }

    export class JSDOM {
        public constructor(input?: string | Buffer, options?: ConstructorOptions);
        public readonly window: Window & typeof globalThis & { close(): void };
    }
}
