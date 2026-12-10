// Mock the browser-facing modules so the production loadText() can run in Node.
// These mocks do not touch loadText itself, only its collaborators.
jest.mock('../../../src/inject/dynamic-theme/network', () => ({
    bgFetch: jest.fn(),
}));
jest.mock('../../../src/inject/cache', () => ({
    readCSSFetchCache: jest.fn(),
    writeCSSFetchCache: jest.fn(),
}));
jest.mock('../../../src/inject/dynamic-theme/injection', () => ({
    getStyleInjectionMode: jest.fn(),
    injectStyleAway: jest.fn(),
}));
jest.mock('../../../src/inject/dynamic-theme/stylesheet-modifier', () => ({
    createStyleSheetModifier: jest.fn(),
}));
jest.mock('../../../src/inject/dynamic-theme/watch/sheet-changes', () => ({
    createSheetWatcher: jest.fn(),
}));
jest.mock('../../../src/inject/utils/dom', () => ({
    watchForNodePosition: jest.fn(),
    removeNode: jest.fn(),
    iterateShadowHosts: jest.fn(),
    addReadyStateCompleteListener: jest.fn(),
}));

import {readCSSFetchCache, writeCSSFetchCache} from '../../../src/inject/cache';
import {bgFetch} from '../../../src/inject/dynamic-theme/network';
import {loadText} from '../../../src/inject/dynamic-theme/style-manager';

declare const global: any;

describe('loadText production path', () => {
    const originalLocation = global.location;
    const originalChromiumMV2 = global.__CHROMIUM_MV2__;
    const originalChromiumMV3 = global.__CHROMIUM_MV3__;
    const originalFirefoxMV2 = global.__FIREFOX_MV2__;
    const originalFetch = globalThis.fetch;
    let directFetch: jest.Mock;

    beforeEach(() => {
        jest.clearAllMocks();
        global.location = {origin: 'null', href: 'file:///pages/index.html'};
        global.__CHROMIUM_MV2__ = true;
        global.__CHROMIUM_MV3__ = false;
        global.__FIREFOX_MV2__ = false;
        (bgFetch as jest.Mock).mockResolvedValue('body { color: red; }');
        // If loadText regressed to a direct fetch for file: URLs, this spy runs.
        directFetch = jest.fn().mockResolvedValue({
            headers: {get: () => 'text/css'},
            ok: true,
            status: 200,
            statusText: 'OK',
            redirected: false,
            text: async () => 'direct fetch',
        });
        (globalThis as any).fetch = directFetch;
    });

    afterEach(() => {
        global.location = originalLocation;
        global.__CHROMIUM_MV2__ = originalChromiumMV2;
        global.__CHROMIUM_MV3__ = originalChromiumMV3;
        global.__FIREFOX_MV2__ = originalFirefoxMV2;
        (globalThis as any).fetch = originalFetch;
    });

    it('fetches file: stylesheets through bgFetch and skips the page cache', async () => {
        const url = 'file:///styles/site.css';

        const text = await loadText(url);

        expect(text).toBe('body { color: red; }');
        expect(bgFetch).toHaveBeenCalledTimes(1);
        expect(bgFetch).toHaveBeenCalledWith({
            url,
            responseType: 'text',
            mimeType: 'text/css',
            origin: 'null',
        });
        // The page cache is keyed by URL and shared between file: documents,
        // so a file: stylesheet must neither read nor write it.
        expect(readCSSFetchCache).not.toHaveBeenCalled();
        expect(writeCSSFetchCache).not.toHaveBeenCalled();
        // Nor may it fall back to a direct fetch of the local file.
        expect(directFetch).not.toHaveBeenCalled();
    });

    it('routes uppercase FILE: URLs through bgFetch as well', async () => {
        const url = 'FILE:///styles/Case.css';

        await loadText(url);

        expect(bgFetch).toHaveBeenCalledWith({
            url,
            responseType: 'text',
            mimeType: 'text/css',
            origin: 'null',
        });
        expect(readCSSFetchCache).not.toHaveBeenCalled();
        expect(writeCSSFetchCache).not.toHaveBeenCalled();
        expect(directFetch).not.toHaveBeenCalled();
    });
});
