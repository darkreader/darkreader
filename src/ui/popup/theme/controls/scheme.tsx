import {m} from 'malevic';

import {getLocalMessage} from '../../../../utils/locales';
import {DropDown} from '../../../controls';

import ThemeControl from './theme-control';

export default function Scheme(props: {scheme?: 'dark' | 'light'; onChange: (scheme: 'auto' | 'dark' | 'light') => void}) {
    return (
        <ThemeControl label="Scheme">
            <DropDown
                selected={props.scheme || 'auto'}
                options={[
                    {id: 'dark', content: getLocalMessage('dark')},
                    {id: 'auto', content: getLocalMessage('site_scheme_auto')},
                    {id: 'light', content: getLocalMessage('light')},
                ]}
                onChange={props.onChange}
            />
        </ThemeControl>
    );
}
