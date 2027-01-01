import {DEFAULT_SETTINGS, DEFAULT_THEME} from '../defaults';
import type {CustomSiteConfig, Theme, ThemePreset, UserSettings} from '../definitions';

import {disableExternalCSS} from './css-text/validation';
import {getRegExpCost} from './regexp-cost';
import {isRegExp, MAX_REGEXP_URL_LENGTH} from './url';

const MAX_TOTAL_REGEXP_COST = 1e9;

function getKeys<T extends object>(obj: T, keys: string[]): T {
    return Object.fromEntries(Object.entries(obj).filter(([key]) => keys.includes(key))) as T;
}

interface ImportedSettings {
    settings: Partial<UserSettings>;
    hasDisabledCSS: boolean;
    hasSkippedPatterns: boolean;
}

export function validateImportedSettings(validated: Partial<UserSettings>): ImportedSettings {
    let hasDisabledCSS = false;
    let hasSkippedPatterns = false;
    let totalRegExpCost = 0;

    const filterPatterns = (patterns: string[]) => patterns.filter((pattern) => {
        if (!isRegExp(pattern)) {
            return true;
        }
        const cost = getRegExpCost(pattern.slice(1, -1), MAX_REGEXP_URL_LENGTH);
        if (totalRegExpCost + cost <= MAX_TOTAL_REGEXP_COST) {
            totalRegExpCost += cost;
            return true;
        }
        hasSkippedPatterns = true;
        return false;
    });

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
    // Describes the current storage, not the imported file
    delete settings.schemeVersion;
    if (settings.automation) {
        settings.automation = getKeys(settings.automation, Object.keys(DEFAULT_SETTINGS.automation));
    }
    if (settings.time) {
        settings.time = getKeys(settings.time, Object.keys(DEFAULT_SETTINGS.time));
    }
    if (settings.location) {
        settings.location = getKeys(settings.location, Object.keys(DEFAULT_SETTINGS.location));
    }
    if (settings.enabledFor) {
        settings.enabledFor = filterPatterns(settings.enabledFor);
    }
    if (settings.disabledFor) {
        settings.disabledFor = filterPatterns(settings.disabledFor);
    }
    if (settings.theme) {
        settings.theme = prepareTheme(settings.theme);
    }
    settings.presets = settings.presets?.map((preset) => {
        return {...getKeys<ThemePreset>(preset, ['id', 'name', 'urls']), urls: filterPatterns(preset.urls), theme: prepareTheme(preset.theme)};
    }).filter(({urls}) => urls.length > 0);
    settings.customThemes = settings.customThemes?.map((custom) => {
        return {...getKeys<CustomSiteConfig>(custom, ['url', 'builtIn']), url: filterPatterns(custom.url), theme: prepareTheme(custom.theme)};
    }).filter(({url}) => url.length > 0);
    if (settings.presets == null) {
        delete settings.presets;
    }
    if (settings.customThemes == null) {
        delete settings.customThemes;
    }

    return {settings, hasDisabledCSS, hasSkippedPatterns};
}

export function getImportResultMessage({hasDisabledCSS, hasSkippedPatterns}: ImportedSettings): string {
    return [
        'Settings imported',
        hasDisabledCSS ? 'References to external images, fonts and styles were commented out in the custom CSS' : '',
        hasSkippedPatterns ? 'Regular expressions that could slow down the browser were skipped in the site lists' : '',
    ].filter(Boolean).join('. ');
}
