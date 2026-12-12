import {getCurrentThemePreset} from '../../../src/ui/popup/theme/utils';
import {DEFAULT_SETTINGS, DEFAULT_THEME} from '../../../src/defaults';
import type {ViewProps} from '../../../src/definitions';

function fixture() {
    const settings = {...DEFAULT_SETTINGS, theme: {...DEFAULT_THEME}, presets: [], customThemes: [], automation: {...DEFAULT_SETTINGS.automation, enabled: true, behavior: 'Scheme' as const}};
    const changeSettings = jest.fn();
    const props = {data: {settings, forcedScheme: 'dark', activeTab: {url: 'https://example.com/', effectiveMode: 0}}, actions: {changeSettings, setTheme: jest.fn()}} as unknown as ViewProps;
    return {props, changeSettings};
}

describe('alternate theme controls', () => {
    it('uses the actual per-site scheme rather than the global forced scheme', () => {
        const {props} = fixture();
        expect(getCurrentThemePreset(props).theme.mode).toBe(0);
    });
    it('stores a manual site choice without disabling global automation', () => {
        const {props, changeSettings} = fixture();
        getCurrentThemePreset(props).change({siteScheme: 'dark'});
        const changes = changeSettings.mock.calls[0][0];
        expect(changes.customThemes[0].url).toEqual(['example.com']);
        expect(changes.customThemes[0].theme.siteScheme).toBe('dark');
        expect(changes.automation).toBeUndefined();
        expect(props.data.settings.automation.enabled).toBe(true);
    });
});
