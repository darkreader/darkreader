// getBgImageModifier() reads `document` and `location.origin` while building
// the URL modifier, and the import chain (modify-css → image → utils/dom)
// touches `document.readyState` at module load time, so the stubs are installed
// before the module is imported. modify-colors pulls the @plus theme module,
// whose real file targets the extension runtime; the fragment path never colors
// anything, so a minimal mock keeps the unit test off that chain.
jest.mock('@plus/utils/theme', () => ({
    extendThemeCacheKeys: () => {},
    getBackgroundPoles: () => null,
    getTextPoles: () => null,
    modifyBgColorExtended: (color: unknown) => color,
    modifyFgColorExtended: (color: unknown) => color,
    modifyLightSchemeColorExtended: (color: unknown) => color,
}));
// Creating an <a> anchor throws on purpose: a same-document fragment must never
// reach getAbsoluteURL(), which is the only caller that would resolve through
// one.
let getBgImageModifier: (
    value: string,
    rule: any,
    ignoreImageSelectors: string[],
    isCancelled: () => boolean,
    pushFilter?: ((type: unknown) => void) | null,
) => string | ((theme: unknown) => string | Promise<string | null>) | null;
let originalDocument: unknown;
let originalLocation: unknown;
let originalChrome: unknown;

beforeAll(async () => {
    originalDocument = (globalThis as any).document;
    originalLocation = (globalThis as any).location;
    originalChrome = (globalThis as any).chrome;
    // utils/dom reads document.readyState and dynamic-theme/network installs a
    // chrome.runtime listener when its module loads.
    (globalThis as any).chrome = {
        runtime: {
            onMessage: {addListener: () => {}},
            sendMessage: () => {},
            getURL: (path: string) => path,
        },
    };
    (globalThis as any).document = {
        readyState: 'complete',
        addEventListener: () => {},
        createElement: () => {
            throw new Error('getAbsoluteURL() must not run for a same-document fragment');
        },
    };
    (globalThis as any).location = {origin: 'https://example.com'};
    ({getBgImageModifier} = await import('../../../src/inject/dynamic-theme/modify-css'));
});

afterAll(() => {
    (globalThis as any).document = originalDocument;
    (globalThis as any).location = originalLocation;
    (globalThis as any).chrome = originalChrome;
});

describe('getBgImageModifier()', () => {
    const rule = {selectorText: '.t', parentStyleSheet: null} as any;
    const theme = {mode: 1} as any;

    it('returns a bare url(#fragment) reference untouched, without resolving it', async () => {
        // url(#id) paints from an element of the current document (an SVG
        // filter or paint server). Absolute-resolving it points at the page
        // itself and re-fetches the whole document per reference (#16385).
        const value = 'background-image: url(#tint-red);';
        const modify = getBgImageModifier(value, rule, [], () => false);
        expect(typeof modify).toBe('function');
        expect(await (modify as (theme: any) => Promise<string>)(theme)).toBe(value);
    });

    it('returns a quoted url("#fragment") reference untouched', async () => {
        const value = "background-image: url('#tint-red');";
        const modify = getBgImageModifier(value, rule, [], () => false);
        expect(await (modify as (theme: any) => Promise<string>)(theme)).toBe(value);
    });
});
