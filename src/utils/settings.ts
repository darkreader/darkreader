import {DEFAULT_SETTINGS, DEFAULT_THEME} from '../defaults';
import type {CustomSiteConfig, Theme, ThemePreset, UserSettings} from '../definitions';

import {disableExternalCSS} from './css-text/validation';

function getKeys<T extends object>(obj: T, keys: string[]): T {
    return Object.fromEntries(Object.entries(obj).filter(([key]) => keys.includes(key))) as T;
}

interface ImportedSettings {
    settings: Partial<UserSettings>;
    hasDisabledCSS: boolean;
}

export function validateImportedSettings(validated: Partial<UserSettings>): ImportedSettings {
    let hasDisabledCSS = false;

    const prepareTheme = (source: Theme): Theme => {
        const theme = getKeys(source, Object.keys(DEFAULT_THEME));
        if (theme.stylesheet) {
            const stylesheet = disableExternalCSS(theme.stylesheet);
            hasDisabledCSS ||= stylesheet !== theme.stylesheet;
            theme.stylesheet = stylesheet;
        }
        return theme;
    };

    const settings = getKeys(validated, Object.keys(DEFAULT_SETTINGS));
    if (settings.theme) {
        settings.theme = prepareTheme(settings.theme);
    }
    settings.presets = settings.presets?.map((preset) => {
        return {...getKeys<ThemePreset>(preset, ['id', 'name', 'urls']), theme: prepareTheme(preset.theme)};
    });
    settings.customThemes = settings.customThemes?.map((custom) => {
        return {...getKeys<CustomSiteConfig>(custom, ['url', 'builtIn']), theme: prepareTheme(custom.theme)};
    });
    if (settings.presets == null) {
        delete settings.presets;
    }
    if (settings.customThemes == null) {
        delete settings.customThemes;
    }

    return {settings, hasDisabledCSS};
}

export function getImportResultMessage(hasDisabledCSS: boolean): string {
    return hasDisabledCSS ?
        'Settings imported. References to external images, fonts and styles were commented out in the custom CSS' :
        'Settings imported';
}
