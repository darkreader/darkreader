import {getMatchesWithOffsets} from '../text';

const cssStringRegex = /"[^"\\\n\r\f]*(?:\\[\s\S][^"\\\n\r\f]*)*"|'[^'\\\n\r\f]*(?:\\[\s\S][^'\\\n\r\f]*)*'/;

function withCSSStrings(regex: RegExp): RegExp {
    return new RegExp(`${cssStringRegex.source}|\\\\[\\s\\S]|${regex.source}`, regex.flags);
}

function isStringOrEscape(match: string): boolean {
    return match[0] === '"' || match[0] === `'` || match[0] === '\\';
}

export function createCSSReplacer(regex: RegExp): (cssText: string, replacer: (match: string) => string) => string {
    const regexWithStrings = withCSSStrings(regex);
    return (cssText, replacer) => cssText.replace(regexWithStrings, (match) => isStringOrEscape(match) ? match : replacer(match));
}

export function createCSSMatcher(regex: RegExp): (cssText: string) => Array<{text: string; offset: number}> {
    const regexWithStrings = withCSSStrings(regex);
    return (cssText) => getMatchesWithOffsets(regexWithStrings, cssText).filter(({text}) => !isStringOrEscape(text));
}

const replaceCSSComments = createCSSReplacer(/\/\*[\s\S]*?\*\//g);

export function removeCSSComments(cssText: string): string {
    return replaceCSSComments(cssText, () => '');
}
