const MAX_ENTRIES = 200;
const entries: Array<{time: string; event: string; details: unknown}> = [];

export function recordThemeDiagnostic(event: string, details: unknown): void {
    entries.push({time: new Date().toISOString(), event, details});
    if (entries.length > MAX_ENTRIES) {
        entries.shift();
    }
}

export function getThemeDiagnostics(): unknown {
    return {exportedAt: new Date().toISOString(), origin: location.origin, entries: entries.slice()};
}
