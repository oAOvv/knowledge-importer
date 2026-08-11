export type Theme = "light" | "dark";

export const THEME_STORAGE_KEY = "knowledge-importer-theme";

export function resolveInitialTheme(
    storedTheme: string | null,
    prefersDark: boolean
): Theme {
    if (storedTheme === "light" || storedTheme === "dark") {
        return storedTheme;
    }
    return prefersDark ? "dark" : "light";
}

export function nextTheme(theme: Theme): Theme {
    return theme === "light" ? "dark" : "light";
}
