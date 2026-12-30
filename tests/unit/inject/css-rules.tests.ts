import {replaceCSSRelativeURLsWithAbsolute} from '../../../src/inject/dynamic-theme/css-rules';

// Minimal anchor stub: getAbsoluteURL() resolves relative URLs through a
// hidden <a> element, which doesn't exist in the Node test environment.
// Installed per-test and removed afterwards so the global document is never
// left pointing at this file's fixture.
let anchor: {href: string};
let originalDocument: unknown;

// Capture the real document once, before any stub is installed: capturing in
// beforeEach would store the previous test's stub on the second run and leave
// the stub behind after afterAll.
beforeAll(() => {
    originalDocument = (globalThis as any).document;
});

beforeEach(() => {
    anchor = {href: ''};
    (globalThis as any).document = {
        createElement: () => ({
            set href(value: string) {
                anchor.href = new URL(value, 'https://example.com/assets/').href;
            },
            get href() {
                return anchor.href;
            },
        }),
    };
});

afterAll(() => {
    (globalThis as any).document = originalDocument;
});

describe('replaceCSSRelativeURLsWithAbsolute()', () => {
    it('keeps a same-document fragment reference untouched', () => {
        // url(#id) refers to an element in the same document (an SVG filter
        // or paint server). Rewriting it to an absolute URL makes the browser
        // re-fetch the whole page once per reference (#16385).
        const css = '--tint: url(#tint-red);';
        expect(replaceCSSRelativeURLsWithAbsolute(css, 'https://example.com/assets/style.css')).toBe(css);
    });

    it('keeps a quoted same-document fragment reference untouched', () => {
        const css = "--tint: url('#tint-red');";
        expect(replaceCSSRelativeURLsWithAbsolute(css, 'https://example.com/assets/style.css')).toBe(css);
    });

    it('still resolves relative resource URLs', () => {
        expect(
            replaceCSSRelativeURLsWithAbsolute('background-image: url(image.png);', 'https://example.com/assets/style.css')
        ).toBe("background-image: url('https://example.com/assets/image.png');");
    });

    it('still keeps data: URLs untouched', () => {
        expect(
            replaceCSSRelativeURLsWithAbsolute('background-image: url(data:image/png;base64,AAA);', 'https://example.com/assets/style.css')
        ).toBe("background-image: url('data:image/png;base64,AAA');");
    });
});
