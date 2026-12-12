import {m} from 'malevic';

import {getLocalMessage} from '../../../../utils/locales';
import {Button} from '../../../controls';

interface ModeToggleProps {
    mode: number | null;
    effectiveMode?: number;
    onChange: (mode: number | null) => void;
}

export default function ModeToggle({mode, effectiveMode, onChange}: ModeToggleProps) {
    return (
        <div class="mode-toggle">
            <div class="mode-toggle__line" role="group" aria-label={getLocalMessage('site_scheme_label')}>
                {[
                    {value: 1, label: getLocalMessage('dark')},
                    {value: null, label: getLocalMessage('site_scheme_auto')},
                    {value: 0, label: getLocalMessage('light')},
                ].map(({value, label}) => (
                    <Button
                        class={{'mode-toggle__button': true, 'mode-toggle__button--active': mode === value}}
                        aria-pressed={mode === value}
                        onclick={() => onChange(value)}
                    >
                        <span class="mode-toggle__check" aria-hidden="true">{mode === value ? '✓' : ''}</span>
                        {label}
                    </Button>
                ))}
            </div>
            <label class="mode-toggle__label">
                {mode === null ? `${getLocalMessage('site_scheme_auto')} · ${getLocalMessage('site_scheme_current')}: ${getLocalMessage(effectiveMode === 1 ? 'dark' : 'light')}` : getLocalMessage('site_scheme_manual')}
            </label>
        </div>
    );
}
