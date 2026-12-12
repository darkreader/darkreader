import type {Theme} from '../../definitions';
import {getTokenExclusionRanges, parseSelectors} from '../../utils/css-text/parse-css';

export function getNativePlayerScope(theme: Theme, hostname: string): string | null {
    return theme.mode === 0 && /(^|\.)netflix\.com$/i.test(hostname) ? '.PlayerControlsNeo__layout, .PlayerControlsNeo__gradient-top, .PlayerControlsNeo__gradient-bottom, .player-timedtext' : null;
}

export function excludeNativePlayer(selector: string, scope: string | null): string {
    if (!scope) {
        return selector;
    }
    const excluded = scope.split(',').flatMap((part) => [part.trim(), `${part.trim()} *`]).join(', ');
    const suffix = `:not(:where(${excluded}))`;
    return parseSelectors(selector).map((part) => {
        const ranges = getTokenExclusionRanges(part);
        const pseudo = Array.from(part.matchAll(/::[a-z-]+|:(?:before|after|first-letter|first-line)\b/gi))
            .find((match) => !ranges.some(({start, end}) => match.index! >= start && match.index! < end));
        const index = pseudo?.index ?? part.length;
        return `${part.slice(0, index)}${suffix}${part.slice(index)}`;
    }).join(', ');
}
