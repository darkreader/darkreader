import '../support/polyfills';
import {DEFAULT_THEME} from '../../../src/defaults';
import {createOrUpdateDynamicTheme, removeDynamicTheme} from '../../../src/inject/dynamic-theme';
import {multiline, timeout} from '../support/test-utils';

declare const __PLUS__: boolean;

const theme = {
    ...DEFAULT_THEME,
    darkSchemeBackgroundColor: 'black',
    darkSchemeTextColor: 'white',
};
let container: HTMLElement;

beforeEach(() => {
    container = document.body;
    container.innerHTML = '';
});

afterEach(() => {
    removeDynamicTheme();
    container.innerHTML = '';
});

describe('MEDIA QUERIES', () => {
    it('should not style blacklisted media', async () => {
        container.innerHTML = multiline(
            '<style class="testcase-style">',
            '    h1 { background: green; }',
            '    h1 strong { color: orange; }',
            '</style>',
            '<style class="testcase-style-2" media="print">',
            '    h1 { background: gray; }',
            '    h1 strong { color: red; }',
            '</style>',
            '<h1>Some test foor...... <strong>Oh uhm removing styles :(</strong>!</h1>',
        );

        createOrUpdateDynamicTheme(theme, null, false);
        expect(getComputedStyle(document.querySelector('h1')!).backgroundColor).toBe('rgb(0, 102, 0)');
        expect(getComputedStyle(document.querySelector('h1 strong')!).color).toBe('rgb(255, 174, 26)');
        expect(document.querySelector('.testcase-style-2')!.nextElementSibling!.classList.contains('darkreader--sync')).toBe(false);
    });

    it('should style lazyloaded media', async () => {
        container.innerHTML = multiline(
            '<style class="testcase-style" media="print">',
            '    h1 { background: green; }',
            '    h1 strong { color: orange; }',
            '</style>',
            '<h1>Some test foor...... <strong>Oh uhm removing styles :(</strong>!</h1>',
        );

        createOrUpdateDynamicTheme(theme, null, false);

        (document.querySelector('.testcase-style') as HTMLStyleElement).media = 'screen';
        await timeout(0);
        expect((document.querySelector('.testcase-style') as HTMLStyleElement).media).toBe('screen');
        expect(getComputedStyle(document.querySelector('h1')!).backgroundColor).toBe('rgb(0, 102, 0)');
        expect(getComputedStyle(document.querySelector('h1 strong')!).color).toBe('rgb(255, 174, 26)');
        if (!__PLUS__) {
            expect(document.querySelector('.testcase-style')!.nextElementSibling!.classList.contains('darkreader--sync')).toBe(true);
        }
    });

    it('should check for CSS support', async () => {
        container.innerHTML = multiline(
            '<style class="testcase-style">',
            '    @supports (background: green) {',
            '       h1 { background: green; }',
            '    }',
            '    @supports (color: orange) {',
            '       h1 strong { color: orange; }',
            '    }',
            '    @supports (some-non-existing-prop: some-value) {',
            '       body { background: pink; }',
            '    }',
            '</style>',
            '<h1>Some test foor...... <strong>Oh uhm removing styles :(</strong>!</h1>',
        );

        createOrUpdateDynamicTheme(theme, null, false);
        expect(getComputedStyle(document.querySelector('h1')!).backgroundColor).toBe('rgb(0, 102, 0)');
        expect(getComputedStyle(document.querySelector('h1 strong')!).color).toBe('rgb(255, 174, 26)');
        expect(getComputedStyle(document.body).backgroundColor).toBe('rgb(0, 0, 0)');
    });

    it('should check for CSS @media', async () => {
        container.innerHTML = multiline(
            '<style class="testcase-style">',
            '    @media screen and (min-width: 2px) {',
            '       h1 { background: green; }',
            '    }',
            '    @media screen and (min-width: 200000px) {',
            '       h1 { background: orange; }',
            '    }',
            '</style>',
            '<h1>Some test media query i guess</h1>',
        );

        createOrUpdateDynamicTheme(theme, null, false);
        expect(getComputedStyle(document.querySelector('h1')!).backgroundColor).toBe('rgb(0, 102, 0)');
        if (!__PLUS__) {
            expect((document.querySelector('.testcase-style')!.nextElementSibling as HTMLStyleElement).sheet!.cssRules.length).toBe(2);
        }
    });

    it('should check for nested CSS @media', async () => {
        container.innerHTML = multiline(
            '<style class="testcase-style">',
            '   @media screen and (min-width: 2px) {',
            '       @media screen and (min-width: 2px) {',
            '           h1 { background: green; }',
            '       }',
            '   }',
            '   @media screen and (min-width: 200000px) {',
            '       h1 { background: orange; }',
            '   }',
            '</style>',
            '<h1>Some test media query i guess</h1>',
        );

        createOrUpdateDynamicTheme(theme, null, false);
        expect(getComputedStyle(document.querySelector('h1')!).backgroundColor).toBe('rgb(0, 102, 0)');
        if (!__PLUS__) {
            expect((document.querySelector('.testcase-style')!.nextElementSibling as HTMLStyleElement).sheet!.cssRules.length).toBe(2);
        }
    });

    it('should style print/media query', () => {
        container.innerHTML = multiline(
            '<style class="testcase-style">',
            '    h1 { background: green; }',
            '    h1 strong { color: orange; }',
            '</style>',
            '<style class="testcase-style-2" media="print, screen and (max-width: 9999999px)">',
            '    h1 { background: gray; }',
            '    h1 strong { color: red; }',
            '</style>',
            '<h1>Some test foor...... <strong>Oh uh media query :D</strong>!</h1>',
        );
        createOrUpdateDynamicTheme(theme, null, false);
        expect(getComputedStyle(document.querySelector('h1')!).backgroundColor).toBe('rgb(102, 102, 102)');
        expect(getComputedStyle(document.querySelector('h1 strong')!).color).toBe('rgb(255, 26, 26)');
        if (!__PLUS__) {
            expect(document.querySelector('.testcase-style-2')!.nextElementSibling!.classList.contains('darkreader--sync')).toBe(true);
        }
    });

    it('should handle same cssText but different media rule', () => {
        container.innerHTML = multiline(
            '<style class="testcase-style">',
            '   @media screen and (min-width: 200000000000000000000px) {',
            '       h1 { background: green; }',
            '   }',
            '   @media screen and (min-width: 4px) {',
            '       h1 { background: green; }',
            '   }',
            '</style>',
            '<h1>Some test foor...... <strong>Oh uhm removing styles :(</strong>!</h1>',
        );

        createOrUpdateDynamicTheme(theme, null, false);
        expect(getComputedStyle(document.querySelector('h1')!).backgroundColor).toBe('rgb(0, 102, 0)');
    });

    it('should not style blacklisted media and handle uppercase media', () => {
        container.innerHTML = multiline(
            '<style class="testcase-style">',
            '    h1 { background: green; }',
            '    h1 strong { color: orange; }',
            '</style>',
            '<style class="testcase-style-2" media="Print">',
            '    h1 { background: gray; }',
            '    h1 strong { color: red; }',
            '</style>',
            '<h1>Some test foor...... <strong>Oh uhm removing styles :(</strong>!</h1>',
        );

        createOrUpdateDynamicTheme(theme, null, false);
        expect(getComputedStyle(document.querySelector('h1')!).backgroundColor).toBe('rgb(0, 102, 0)');
        expect(getComputedStyle(document.querySelector('h1 strong')!).color).toBe('rgb(255, 174, 26)');
        expect(document.querySelector('.testcase-style-2')!.nextElementSibling!.classList.contains('darkreader--sync')).toBe(false);
    });

    it('should handle media query and print', () => {
        container.innerHTML = multiline(
            '<style class="testcase-style">',
            '   @media (min-width: 2px), print {',
            '       h1 { background: green; }',
            '   }',
            '</style>',
            '<h1>Some test foor...... <strong>Oh uhm removing styles :(</strong>!</h1>',
        );
        createOrUpdateDynamicTheme(theme, null, false);
        expect(getComputedStyle(document.querySelector('h1')!).backgroundColor).toBe('rgb(0, 102, 0)');
    });

    it('should copy declarations directly inside nested @media rules', () => {
        container.innerHTML = multiline(
            '<style class="testcase-style">',
            '   .nested {',
            '       background-color: white;',
            '       color: black;',
            '       @media (min-width: 1px) {',
            '           background-color: green;',
            '           color: orange;',
            '       }',
            '   }',
            '</style>',
            '<div class="nested">Nested media declarations</div>',
        );

        createOrUpdateDynamicTheme(theme, null, false);
        const el = document.querySelector('.nested')!;
        expect(getComputedStyle(el).backgroundColor).toBe('rgb(0, 102, 0)');
        expect(getComputedStyle(el).color).toBe('rgb(255, 174, 26)');
    });

    it('should copy custom property declarations inside nested @media rules without overriding them', () => {
        container.innerHTML = multiline(
            '<style class="testcase-style">',
            '   :root { --unit: 16px; --base-bg: green; }',
            '   .nested {',
            '       --w: 80vw;',
            '       --h: calc(1.5 * var(--unit));',
            '       --box-bg: white;',
            '       @media (min-width: 1px) {',
            '           --w: calc(4.5 * var(--unit));',
            '           --box-bg: var(--base-bg);',
            '       }',
            '   }',
            '   .flat {',
            '       --w: 80vw;',
            '       --h: calc(1.5 * var(--unit));',
            '       --box-bg: white;',
            '   }',
            '   @media (min-width: 1px) {',
            '       .flat {',
            '           --w: calc(4.5 * var(--unit));',
            '           --box-bg: var(--base-bg);',
            '       }',
            '   }',
            '   i { display: block; height: var(--h); margin-inline-start: var(--w); background-color: var(--box-bg); }',
            '</style>',
            '<div class="nested"><i id="nested"></i></div>',
            '<div class="flat"><i id="flat"></i></div>',
        );

        createOrUpdateDynamicTheme(theme, null, false);
        const nestedStyle = getComputedStyle(document.getElementById('nested')!);
        const flatStyle = getComputedStyle(document.getElementById('flat')!);
        expect(nestedStyle.marginInlineStart).toBe('72px');
        expect(nestedStyle.marginInlineStart).toBe(flatStyle.marginInlineStart);
        expect(nestedStyle.backgroundColor).toBe('rgb(0, 102, 0)');
        expect(nestedStyle.backgroundColor).toBe(flatStyle.backgroundColor);
    });

    it('should preserve identical nested @media declarations under different parent selectors', () => {
        container.innerHTML = multiline(
            '<style class="testcase-style">',
            '   .first {',
            '       background-color: white;',
            '       @media (min-width: 1px) {',
            '           background-color: green;',
            '       }',
            '   }',
            '   .second {',
            '       background-color: white;',
            '       @media (min-width: 1px) {',
            '           background-color: green;',
            '       }',
            '   }',
            '</style>',
            '<div class="first">First</div>',
            '<div class="second">Second</div>',
        );

        createOrUpdateDynamicTheme(theme, null, false);
        expect(getComputedStyle(document.querySelector('.first')!).backgroundColor).toBe('rgb(0, 102, 0)');
        expect(getComputedStyle(document.querySelector('.second')!).backgroundColor).toBe('rgb(0, 102, 0)');
    });

    it('should copy nested declarations inside @supports and after nested selectors', () => {
        container.innerHTML = multiline(
            '<style class="testcase-style">',
            '   .after-nested {',
            '       background-color: white;',
            '       .child { color: red; }',
            '       background-color: green;',
            '   }',
            '   .nested-supports {',
            '       color: black;',
            '       @supports (display: block) {',
            '           color: orange;',
            '       }',
            '   }',
            '</style>',
            '<div class="after-nested"><span class="child">Child</span></div>',
            '<div class="nested-supports">Supports</div>',
        );

        createOrUpdateDynamicTheme(theme, null, false);
        expect(getComputedStyle(document.querySelector('.after-nested')!).backgroundColor).toBe('rgb(0, 102, 0)');
        expect(getComputedStyle(document.querySelector('.nested-supports')!).color).toBe('rgb(255, 174, 26)');
    });
});
