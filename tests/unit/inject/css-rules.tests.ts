// Minimal anchor stub: getAbsoluteURL() resolves relative URLs through a
// hidden <a> element, which doesn't exist in the Node test environment.
const anchor: {href: string} = {href: ''};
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

import {replaceCSSRelativeURLsWithAbsolute} from '../../../src/inject/dynamic-theme/css-rules';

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
