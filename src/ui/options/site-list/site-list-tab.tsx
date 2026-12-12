import {m} from 'malevic';
import {getLocalMessage} from '../../../utils/locales';

import type {ViewProps} from '../../../definitions';

import {ClearSiteList} from './clear-site-list';
import {SiteList} from './site-list';

export function SiteListTab(props: ViewProps): Malevic.Child {
    const {settings} = props.data;
    const {enabledByDefault} = settings;

    function onSiteListChange(sites: string[]) {
        const changes = enabledByDefault
            ? {disabledFor: sites}
            : {enabledFor: sites};
        props.actions.changeSettings(changes);
    }

    const label = enabledByDefault ?
        getLocalMessage('site_list_disabled') :
        getLocalMessage('site_list_enabled');

    const sites = enabledByDefault
        ? settings.disabledFor
        : settings.enabledFor;
    return <div class="settings-tab site-list-tab">
        <label class="site-list-tab__label">{label}</label>
        <SiteList
            siteList={sites}
            onChange={onSiteListChange}
        />
        <label class="site-list-tab__label">Light mode — {label}</label>
        <SiteList
            siteList={enabledByDefault ? settings.disabledForLight : settings.enabledForLight}
            onChange={(sites: string[]) => props.actions.changeSettings(enabledByDefault ? {disabledForLight: sites} : {enabledForLight: sites})}
        />
        <ClearSiteList {...props} />
    </div>;
}
