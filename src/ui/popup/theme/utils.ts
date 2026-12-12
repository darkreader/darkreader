import type {Theme, ViewProps} from '../../../definitions';
import {getURLHostOrProtocol, isURLInList} from '../../../utils/url';

interface ThemePresets {
    theme: Theme;
    change: (config: Partial<Theme>) => void;
}

export function getCurrentThemePreset(props: ViewProps): ThemePresets {
    const custom = props.data.settings.customThemes.find(
        ({url}) => isURLInList(props.data.activeTab.url, url)
    );
    const preset = custom ? null : props.data.settings.presets.find(
        ({urls}) => isURLInList(props.data.activeTab.url, urls)
    );
    let theme = custom ?
        custom.theme :
        preset ?
            preset.theme :
            props.data.settings.theme;
    if (props.data.activeTab.effectiveMode != null) {
        theme = {...theme, mode: props.data.activeTab.effectiveMode};
    } else if (props.data.forcedScheme) {
        const mode = props.data.forcedScheme === 'dark' ? 1 : 0;
        theme = {...theme, mode};
    }

    function setTheme(config: Partial<Theme>) {
        if (config.mode != null || 'siteScheme' in config) {
            const siteTheme = {...theme, ...config};
            if (config.mode != null) {
                siteTheme.siteScheme = config.mode === 1 ? 'dark' : 'light';
            } else if (config.siteScheme == null) {
                delete siteTheme.siteScheme;
            }
            const customThemes = props.data.settings.customThemes.filter((site) => site !== custom);
            customThemes.push({url: custom?.url || [getURLHostOrProtocol(props.data.activeTab.url)], theme: siteTheme});
            props.actions.changeSettings({customThemes});
            return;
        }
        if (custom) {
            custom.theme = {...custom.theme, ...config};
            props.actions.changeSettings({
                customThemes: props.data.settings.customThemes,
            });
        } else if (preset) {
            preset.theme = {...preset.theme, ...config};
            props.actions.changeSettings({
                presets: props.data.settings.presets,
            });
        } else {
            props.actions.setTheme(config);
        }
    }

    return {
        theme,
        change: setTheme,
    };
}
