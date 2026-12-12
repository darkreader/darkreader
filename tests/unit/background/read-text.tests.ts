import {readText} from '../../../src/background/utils/network';

jest.mock('../../../src/utils/platform', () => ({isXMLHttpRequestSupported: false, isFetchSupported: true}));

describe('fetch-based text loading', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });
    it('clears the timeout once the entire response body has completed', async () => {
        jest.spyOn(globalThis, 'fetch').mockResolvedValue({status: 200, text: async () => 'config'} as Response);
        expect(await readText({url: 'https://example.com/config', timeout: 100})).toBe('config');
        expect(jest.getTimerCount()).toBe(0);
    });
    it('keeps the timeout active while the response body is still loading', async () => {
        jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, options) => ({
            status: 200,
            text: () => new Promise((_resolve, reject) => options!.signal!.addEventListener('abort', () => reject(new Error('aborted')))),
        } as unknown as Response));
        const result = readText({url: 'https://example.com/config', timeout: 100});
        const expectation = expect(result).rejects.toThrow('timeout');
        await Promise.resolve();
        jest.advanceTimersByTime(100);
        await expectation;
        expect(jest.getTimerCount()).toBe(0);
    });
});
