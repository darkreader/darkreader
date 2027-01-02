import {DEFAULT_SETTINGS} from '../../../../../src/defaults';
import type {UserSettings, ViewProps} from '../../../../../src/definitions';
import {getCurrentThemePreset} from '../../../../../src/ui/popup/theme/utils';

function createMockProps(overrides?: Partial<UserSettings>): ViewProps {
    const settings: UserSettings = {
        ...DEFAULT_SETTINGS,
        theme: {...DEFAULT_SETTINGS.theme},
        presets: [],
        customThemes: [],
        automation: {...DEFAULT_SETTINGS.automation},
        ...overrides,
    };

    return {
        data: {
            settings,
            activeTab: {
                url: 'https://example.com/page',
            },
        } as ViewProps['data'],
        actions: {
            setTheme: jest.fn(),
            changeSettings: jest.fn(),
        } as unknown as ViewProps['actions'],
    };
}

describe('Popup theme preset reset', () => {
    test('resets per-site custom theme without overwriting global theme', () => {
        const props = createMockProps({
            theme: {...DEFAULT_SETTINGS.theme, brightness: 85},
            customThemes: [
                {
                    url: ['example.com'],
                    theme: {...DEFAULT_SETTINGS.theme, sepia: 60},
                },
            ],
        });

        getCurrentThemePreset(props).reset();

        expect(props.actions.setTheme).not.toHaveBeenCalled();
        expect(props.actions.changeSettings).toHaveBeenCalledTimes(1);
        expect(props.actions.changeSettings).toHaveBeenCalledWith({
            customThemes: [
                {
                    url: ['example.com'],
                    theme: DEFAULT_SETTINGS.theme,
                },
            ],
        });
        expect(props.data.settings.theme.brightness).toBe(85);
    });

    test('resets named preset theme', () => {
        const props = createMockProps({
            presets: [
                {
                    id: 'preset-1',
                    name: 'Theme 1',
                    urls: ['example.com'],
                    theme: {...DEFAULT_SETTINGS.theme, contrast: 120},
                },
            ],
        });

        getCurrentThemePreset(props).reset();

        expect(props.actions.setTheme).not.toHaveBeenCalled();
        expect(props.actions.changeSettings).toHaveBeenCalledTimes(1);
        expect(props.actions.changeSettings).toHaveBeenCalledWith({
            presets: [
                {
                    id: 'preset-1',
                    name: 'Theme 1',
                    urls: ['example.com'],
                    theme: DEFAULT_SETTINGS.theme,
                },
            ],
        });
    });

    test('resets global theme when no custom theme or preset matches', () => {
        const props = createMockProps({
            theme: {...DEFAULT_SETTINGS.theme, sepia: 40},
        });

        getCurrentThemePreset(props).reset();

        expect(props.actions.changeSettings).not.toHaveBeenCalled();
        expect(props.actions.setTheme).toHaveBeenCalledTimes(1);
        expect(props.actions.setTheme).toHaveBeenCalledWith(DEFAULT_SETTINGS.theme);
    });

    test('does not disable Scheme automation on reset', () => {
        const props = createMockProps({
            automation: {
                ...DEFAULT_SETTINGS.automation,
                enabled: true,
                behavior: 'Scheme',
            },
            customThemes: [
                {
                    url: ['example.com'],
                    theme: {...DEFAULT_SETTINGS.theme, sepia: 50},
                },
            ],
        });

        getCurrentThemePreset(props).reset();

        expect(props.actions.changeSettings).toHaveBeenCalledTimes(1);
    });
});
