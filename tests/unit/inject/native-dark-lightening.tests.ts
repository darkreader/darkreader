import {DEFAULT_THEME} from '../../../src/defaults';
import {getCSSFilterValue} from '../../../src/generators/css-filter';
import {getSVGFilterMatrixValue} from '../../../src/generators/svg-filter';
import {modifyBackgroundColor, modifyForegroundColor} from '../../../src/inject/dynamic-theme/modify-colors';
import {getSRGBLightness, parseColorWithCache} from '../../../src/utils/color';

describe('native dark theme lightening', () => {
    const lighteningTheme = {...DEFAULT_THEME, mode: 0 as const, lightSchemeBackgroundColor: '#ffffff', lightenDarkTheme: true};

    it('turns dark CSS backgrounds light and light text dark in Dynamic Theme', () => {
        const background = parseColorWithCache('#181818')!;
        const foreground = parseColorWithCache('#eeeeee')!;
        const lightBackground = parseColorWithCache(modifyBackgroundColor(background, lighteningTheme, false))!;
        const darkForeground = parseColorWithCache(modifyForegroundColor(foreground, lighteningTheme, false))!;
        const unchangedDarkBackground = parseColorWithCache(modifyBackgroundColor(background, {...lighteningTheme, lightenDarkTheme: false}, false))!;

        expect(getSRGBLightness(lightBackground.r, lightBackground.g, lightBackground.b)).toBeGreaterThan(0.95);
        expect(getSRGBLightness(darkForeground.r, darkForeground.g, darkForeground.b)).toBeLessThan(0.2);
        expect(getSRGBLightness(unchangedDarkBackground.r, unchangedDarkBackground.g, unchangedDarkBackground.b)).toBeLessThan(0.2);
    });

    it('enables inverse filtering for CSS Filter in light mode', () => {
        expect(getCSSFilterValue(lighteningTheme)).toContain('invert(100%) hue-rotate(180deg)');
        expect(getCSSFilterValue({...lighteningTheme, lightenDarkTheme: false})).toBeNull();
    });

    it('uses the inverse color matrix for SVG Filter in light mode', () => {
        expect(getSVGFilterMatrixValue(lighteningTheme)).toBe(getSVGFilterMatrixValue({...lighteningTheme, mode: 1, lightenDarkTheme: false}));
    });
});
