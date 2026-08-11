import { describe, expect, it } from "vitest";
import { nextTheme, resolveInitialTheme } from "./theme";

describe("theme", () => {
    it("저장된 사용자 테마를 시스템 설정보다 우선한다", () => {
        expect(resolveInitialTheme("light", true)).toBe("light");
        expect(resolveInitialTheme("dark", false)).toBe("dark");
    });

    it("저장값이 없거나 잘못되면 시스템 테마를 따른다", () => {
        expect(resolveInitialTheme(null, true)).toBe("dark");
        expect(resolveInitialTheme("unknown", false)).toBe("light");
    });

    it("라이트와 다크 테마를 서로 전환한다", () => {
        expect(nextTheme("light")).toBe("dark");
        expect(nextTheme("dark")).toBe("light");
    });
});
