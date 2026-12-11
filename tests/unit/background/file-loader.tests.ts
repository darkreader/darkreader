// Mock chrome APIs used by LimitedCacheStorage.
const mockChrome = {
    alarms: {
        onAlarm: {
            addListener: jest.fn(),
        },
        create: jest.fn(),
    },
    runtime: {
        lastError: null,
    },
};

(global as any).chrome = mockChrome;

import {createFileLoader} from '../../../src/background/utils/network';
import type {FileLoader} from '../../../src/background/utils/network';
import {countRequestFailure, hasTooManyFailures} from '../../../src/utils/network';

const FAILURE_THRESHOLD = 16;
const MAX_FAILURE_ENTRIES = 256;
const FAILURE_TTL_MS = 10 * 60 * 1000;

async function triggerFailures(loader: FileLoader, url: string, origin: string, count = FAILURE_THRESHOLD): Promise<void> {
    for (let i = 0; i < count; i++) {
        const response = await loader.get({url, responseType: 'text', origin});
        // Every request below the threshold should reach the network layer.
        expect(response.error).toBeDefined();
    }
}

describe('createFileLoader', () => {
    let fetchSpy: jest.SpyInstance;

    beforeEach(() => {
        fetchSpy = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network error'));
    });

    afterEach(() => {
        fetchSpy.mockRestore();
    });

    describe('file:// URL failure isolation', () => {
        it('does not let failures of one file block another file', async () => {
            const loader = createFileLoader();
            const urlA = 'file:///dir/a.css';
            const urlB = 'file:///dir/b.css';

            await triggerFailures(loader, urlA, 'null');

            // a.css reached the failure threshold and is now rejected locally.
            const blockedA = await loader.get({url: urlA, responseType: 'text', origin: 'null'});
            expect(blockedA.error).toBeDefined();
            expect(blockedA.error!.message).toBe('Too many failed requests for local file');

            // b.css must still be attempted against the network, not blocked by a.css.
            fetchSpy.mockClear();
            const resultB = await loader.get({url: urlB, responseType: 'text', origin: 'null'});
            expect(resultB.error).toBeDefined();
            expect(resultB.error!.message).toBe('network error');
            expect(fetchSpy).toHaveBeenCalledTimes(1);
            expect(fetchSpy).toHaveBeenCalledWith(urlB, expect.anything());
        });

        it('detects FILE:/// case-insensitively and keeps per-URL isolation', async () => {
            const loader = createFileLoader();
            const upperURL = 'FILE:///dir/Case.css';
            const otherURL = 'file:///dir/other.css';

            await triggerFailures(loader, upperURL, 'null');

            // If the raw startsWith check were used, the opaque origin "null"
            // would be the failure key and the message would mention "null".
            const blocked = await loader.get({url: upperURL, responseType: 'text', origin: 'null'});
            expect(blocked.error).toBeDefined();
            expect(blocked.error!.message).toBe('Too many failed requests for local file');

            // A different file must not be blocked by the uppercase URL failures.
            fetchSpy.mockClear();
            const other = await loader.get({url: otherURL, responseType: 'text', origin: 'null'});
            expect(other.error).toBeDefined();
            expect(other.error!.message).toBe('network error');
            expect(fetchSpy).toHaveBeenCalledWith(otherURL, expect.anything());
        });

        it('uses a generic error message that does not leak the local path', async () => {
            const loader = createFileLoader();
            const url = 'file:///home/user/secret/styles.css';

            await triggerFailures(loader, url, 'null');
            const blocked = await loader.get({url, responseType: 'text', origin: 'null'});

            expect(blocked.error).toBeDefined();
            expect(blocked.error!.message).toBe('Too many failed requests for local file');
            expect(blocked.error!.message).not.toContain('file:///');
            expect(blocked.error!.message).not.toContain('styles.css');
            expect(blocked.error!.message).not.toContain('home/user');
        });
    });

    describe('non-file URL behavior', () => {
        it('keys failures by origin for http/https requests', async () => {
            const loader = createFileLoader();
            const origin = 'https://origin-keyed.example';

            // Fail requests to distinct URLs that share an origin.
            for (let i = 0; i < FAILURE_THRESHOLD; i++) {
                const response = await loader.get({
                    url: `${origin}/style-${i}.css`,
                    responseType: 'text',
                    origin,
                });
                expect(response.error!.message).toBe('network error');
            }

            // Any URL on the same origin is now blocked by the shared counter.
            const blocked = await loader.get({
                url: `${origin}/new.css`,
                responseType: 'text',
                origin,
            });
            expect(blocked.error).toBeDefined();
            expect(blocked.error!.message).toBe(`Too many failed requests for ${origin}`);

            // A different origin is unaffected.
            fetchSpy.mockClear();
            const otherOrigin = await loader.get({
                url: 'https://other-origin.example/style.css',
                responseType: 'text',
                origin: 'https://other-origin.example',
            });
            expect(otherOrigin.error!.message).toBe('network error');
            expect(fetchSpy).toHaveBeenCalledTimes(1);
        });
    });

    describe('failure limiter eviction', () => {
        it('forgets file failures after their TTL expires', () => {
            const key = 'file:///expiry/stale.css';
            const now = jest.spyOn(Date, 'now');

            try {
                now.mockReturnValue(1_000_000);
                for (let i = 0; i < FAILURE_THRESHOLD; i++) {
                    countRequestFailure(key);
                }
                expect(hasTooManyFailures(key)).toBe(true);

                now.mockReturnValue(1_000_000 + FAILURE_TTL_MS + 1);
                expect(hasTooManyFailures(key)).toBe(false);
            } finally {
                now.mockRestore();
            }
        });

        it('starts a fresh failure count after the TTL expires', () => {
            const key = 'file:///expiry/reset.css';
            const now = jest.spyOn(Date, 'now');

            try {
                now.mockReturnValue(2_000_000);
                for (let i = 0; i < FAILURE_THRESHOLD - 7; i++) {
                    countRequestFailure(key);
                }

                now.mockReturnValue(2_000_000 + FAILURE_TTL_MS + 1);
                countRequestFailure(key);
                for (let i = 0; i < FAILURE_THRESHOLD - 2; i++) {
                    countRequestFailure(key);
                }

                // Old failures must not carry over: 1 + (threshold - 2) is still below it.
                expect(hasTooManyFailures(key)).toBe(false);

                countRequestFailure(key);
                expect(hasTooManyFailures(key)).toBe(true);
            } finally {
                now.mockRestore();
            }
        });

        it('caps file failure entries by evicting the oldest ones', () => {
            const oldKey = 'file:///cap/oldest.css';

            for (let i = 0; i < FAILURE_THRESHOLD; i++) {
                countRequestFailure(oldKey);
            }
            expect(hasTooManyFailures(oldKey)).toBe(true);

            for (let i = 0; i < MAX_FAILURE_ENTRIES + 1; i++) {
                countRequestFailure(`file:///cap/file-${i}.css`);
            }

            // The oldest file entry was evicted once the file cap was exceeded.
            expect(hasTooManyFailures(oldKey)).toBe(false);
        });

        it('does not evict an active web origin limit when file entries overflow', () => {
            const origin = 'https://cap-keep.example';

            for (let i = 0; i < FAILURE_THRESHOLD; i++) {
                countRequestFailure(origin);
            }
            expect(hasTooManyFailures(origin)).toBe(true);

            for (let i = 0; i < MAX_FAILURE_ENTRIES + 1; i++) {
                countRequestFailure(`file:///cap-web/file-${i}.css`);
            }

            // Separate stores: file churn must not unblock the web origin.
            expect(hasTooManyFailures(origin)).toBe(true);
        });
    });
});
