import {DEFAULT_SETTINGS, DEFAULT_THEME} from '../../../src/defaults';
import type {UserSettings} from '../../../src/definitions';
import {createTextStyle} from '../../../src/generators/text-style';
import {validateImportedSettings} from '../../../src/utils/settings';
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
    expect(importSettings(settings)).toEqual({settings, hasDisabledCSS: false});
    expect(importSettings({theme})).toEqual({settings: {theme}, hasDisabledCSS: false});
});

test('Unverified external CSS links are commented out', () => {
    const count = {__meta_split_count: 1_000_000};
    const theme = {...DEFAULT_THEME, ...count, stylesheet: '.a { background: url(https://b.com/c.png) }'};
    const {settings, hasDisabledCSS} = importSettings({
        ...DEFAULT_SETTINGS,
        x: count,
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
