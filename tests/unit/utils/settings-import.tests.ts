import {DEFAULT_SETTINGS, DEFAULT_THEME} from '../../../src/defaults';
import type {UserSettings} from '../../../src/definitions';
import {createTextStyle} from '../../../src/generators/text-style';
import {getImportResultMessage, validateImportedSettings} from '../../../src/utils/settings';
import {validateSettings} from '../../../src/utils/validation';

function importSettings(settings: any) {
    const {errors, settings: validated} = validateSettings(JSON.parse(JSON.stringify(settings)) as UserSettings);
    expect(errors).toEqual([]);
    return validateImportedSettings(validated);
}

test('Valid settings are imported without changes', () => {
    const theme = {...DEFAULT_THEME, stylesheet: '.b { top: 0; color: red } /* comment */'};
    const settings = {
        ...DEFAULT_SETTINGS,
        theme,
        presets: [{id: 'a', name: 'A', urls: ['a.com'], theme}],
        customThemes: [{url: ['b.com'], theme, builtIn: true}],
    };
    const imported: Partial<UserSettings> = {...settings};
    delete imported.schemeVersion;
    expect(importSettings(settings)).toEqual({settings: imported, hasDisabledCSS: false, hasSkippedPatterns: false});
    expect(importSettings({theme})).toEqual({settings: {theme}, hasDisabledCSS: false, hasSkippedPatterns: false});
});

test('Unverified external CSS links are commented out', () => {
    const count = {__meta_split_count: 1_000_000};
    const theme = {...DEFAULT_THEME, ...count, stylesheet: '.a { background: url(https://b.com/c.png) }'};
    const {settings, hasDisabledCSS} = importSettings({
        ...DEFAULT_SETTINGS,
        x: count,
        automation: {...DEFAULT_SETTINGS.automation, ...count},
        time: {...DEFAULT_SETTINGS.time, ...count},
        location: {...DEFAULT_SETTINGS.location, ...count},
        theme,
        presets: [{id: 'a', name: 'A', urls: ['a.com'], theme, ...count}],
        customThemes: [{url: ['b.com'], theme, ...count}],
    });
    expect(hasDisabledCSS).toBe(true);
    expect(JSON.stringify(settings)).not.toContain('__meta_split_count');
    expect(settings).not.toHaveProperty('x');
    [settings.theme!, settings.presets![0].theme, settings.customThemes![0].theme].forEach(({stylesheet}) => {
        expect(stylesheet).toBe('.a {\n    /* background: url(https://b.com/c.png); */\n}');
    });
});

test('Font family validation', () => {
    const theme = {...DEFAULT_THEME, useFont: true};
    expect(createTextStyle({...theme, fontFamily: '"Open Sans", Arial'})).toContain('font-family: "Open Sans", Arial !important;');
    expect(createTextStyle({...theme, fontFamily: 'A; background: url(//a.com)'})).not.toContain('a.com');
});

describe('External resources in imported CSS', () => {
    const importCSS = (stylesheet: string) => importSettings({theme: {...DEFAULT_THEME, stylesheet}}).settings.theme!.stylesheet;
    const removeComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

    test.each(['\n', '\r', '\r\n', '\f', '\t', ' '])('Hex escape followed by whitespace %j', (space) => {
        ['"', "'"].forEach((quote) => {
            const css = `.a { content: ${quote}\\41${space}${quote}; background: url(https://b.com/c.png); color: ${quote}x${quote} }`;
            expect(removeComments(importCSS(css))).not.toContain('b.com');
            expect(removeComments(importCSS(`${css} /* ${quote}`))).not.toContain('b.com');
        });
    });

    test.each([
        'filter: url("data:image/svg+xml,<svg/>#a")',
        'mask: url(data:image/svg+xml,%3Csvg/%3E#a)',
        'mask: url(data:image/svg+xml,%3Csvg/%3E\\23 a)',
        'clip-path: URL( data:application/xml,%3Csvg/%3E#a)',
        'background: -moz-image-rect("https://b.com/c.png", 0, 1, 1, 0)',
    ])('Commented out: %s', (declaration) => {
        expect(removeComments(importCSS(`.a { ${declaration} }`)).replace(/\s/g, '')).toBe('.a{}');
    });

    test.each([
        'background: url("data:image/svg+xml,<svg fill=\'%23fff\'/>")',
        'background: url(data:image/png;base64,AAAA)',
        'filter: url(#a)',
        'content: "\\201C"',
        'content: "\\41 b"',
    ])('Kept: %s', (declaration) => {
        const css = `.a { ${declaration} }`;
        expect(importCSS(css)).toBe(css);
    });
});

describe('Imported regular expressions', () => {
    const slow = [
        '/^(a+)+$/',
        '/(a|a)*b/',
        '/(.*)*b/',
        '/.*a.*b/',
        '/(?=(a+)+b)/',
        '/(a+)\\1*b/',
        `/^${'a?'.repeat(40)}${'a'.repeat(40)}/`,
        `/^${'(a|a)'.repeat(40)}b/`,
        `/^${'((?=x){0}.*|c)'.repeat(5)}b/`,
        '/^(?:a{1,9}){9}b/',
    ];
    const fast = [
        '/^https?:\\/\\/(www\\.)?google\\.(com|co\\.uk)\\/maps.*/',
        '/https:\\/\\/.*\\.example\\.com\\/.*/',
        '/.*example.*/',
        '/^https:\\/\\/(.+\\.)?example\\.com\\/[a-z]+\\/\\d{1,4}$/',
        '/[(?=]example/',
    ];

    test('Slow patterns are skipped', () => {
        const result = importSettings({
            ...DEFAULT_SETTINGS,
            enabledFor: ['a.com', ...slow, ...fast],
            disabledFor: ['b.com', ...slow],
            presets: [
                {id: 'a', name: 'A', urls: ['a.com', ...slow], theme: DEFAULT_THEME},
                {id: 'b', name: 'B', urls: slow, theme: DEFAULT_THEME},
            ],
            customThemes: [
                {url: [...slow, 'b.com'], theme: DEFAULT_THEME},
                {url: slow, theme: DEFAULT_THEME},
            ],
        });
        const {settings, hasSkippedPatterns} = result;
        expect(hasSkippedPatterns).toBe(true);
        expect(getImportResultMessage(result)).toContain('Regular expressions');
        expect(settings.enabledFor).toEqual(['a.com', ...fast]);
        expect(settings.disabledFor).toEqual(['b.com']);
        expect(settings.presets!.map(({urls}) => urls)).toEqual([['a.com']]);
        expect(settings.customThemes!.map(({url}) => url)).toEqual([['b.com']]);
    });

    test('The number of slow patterns is limited', () => {
        const patterns = Array.from({length: 10_000}, (_, i) => `/.*[ab]${i}/`);
        const {settings, hasSkippedPatterns} = importSettings({enabledFor: patterns, theme: DEFAULT_THEME});
        expect(hasSkippedPatterns).toBe(true);
        expect(settings.enabledFor!.length).toBeWithin(10, 1000);
    });
});

test('Storage version is not imported', () => {
    expect(importSettings({...DEFAULT_SETTINGS, schemeVersion: 0}).settings).not.toHaveProperty('schemeVersion');
});
