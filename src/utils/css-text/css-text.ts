export const cssStringRegex = /"[^"\\\n\r\f]*(?:\\[\s\S][^"\\\n\r\f]*)*"|'[^'\\\n\r\f]*(?:\\[\s\S][^'\\\n\r\f]*)*'/;

function addSkippedParts(regex: RegExp, unclosedRegex?: RegExp): RegExp {
    const unclosed = unclosedRegex ? `|${unclosedRegex.source}` : '';
    return new RegExp(`${cssStringRegex.source}|\\\\[\\s\\S]|(${regex.source})${unclosed}`, regex.flags);
}

export function createCSSReplacer(regex: RegExp, unclosedRegex?: RegExp): (cssText: string, replacer: (match: string) => string) => string {
    const regexWithSkippedParts = addSkippedParts(regex, unclosedRegex);
    return (cssText, replacer) => cssText.replace(regexWithSkippedParts, (text, match) => match ? replacer(match) : text);
}

export function createCSSMatcher(regex: RegExp, unclosedRegex?: RegExp): (cssText: string) => Array<{text: string; offset: number}> {
    const regexWithSkippedParts = addSkippedParts(regex, unclosedRegex);
    return (cssText) => Array.from(cssText.matchAll(regexWithSkippedParts))
        .filter((match) => match[1])
        .map((match) => ({text: match[1], offset: match.index!}));
}

const replaceCSSComments = createCSSReplacer(/\/\*[\s\S]*?\*\//g, /\/\*[\s\S]*/);

export function removeCSSComments(cssText: string): string {
    return replaceCSSComments(cssText, () => '');
}
