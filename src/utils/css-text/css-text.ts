const newLine = '\\r\\n|[\\n\\r\\f]';
const whitespace = '[ \\t\\n\\r\\f]';

export const cssStringRegex = /"[^"\\\n\r\f]*(?:\\(?:\r\n|[\s\S])[^"\\\n\r\f]*)*"|'[^'\\\n\r\f]*(?:\\(?:\r\n|[\s\S])[^'\\\n\r\f]*)*'/;

const stringOrUnclosedString = cssStringRegex.source.replace(/(["'])(?=\||$)/g, '$1?');

const urlKeyword = [['u', '[57]5'], ['r', '[57]2'], ['l', '[46][cC]']]
    .map(([char, code]) => `(?:\\\\?[${char}${char.toUpperCase()}]|\\\\0{0,4}${code}(?:\\r\\n|${whitespace})?)`)
    .join('');
const unquotedURL = `${urlKeyword}\\((?!${whitespace}*["'])[^)\\\\]*(?:\\\\[\\s\\S][^)\\\\]*)*\\)?`;

const escapedChar = `\\\\(?:[0-9a-fA-F]{1,6}(?:\\r\\n|${whitespace})?|[\\s\\S])`;

const urlStartRegex = new RegExp(`^${urlKeyword}\\(`);
const nameEndRegex = /[\w\-#@]|[\u0080-\uffff]/;

interface CSSMatch {
    text: string;
    offset: number;
}

interface CSSPart extends CSSMatch {
    isMatch: boolean;
}

function createCSSPartsMatcher(regex: RegExp): (cssText: string) => CSSPart[] {
    const source = `${stringOrUnclosedString}|(${regex.source})|(${unquotedURL})|(${escapedChar})`;
    const partsRegex = new RegExp(source, regex.flags);
    return (cssText) => {
        const parts: CSSPart[] = [];
        let escapeEnd = -1;
        let m: RegExpExecArray | null;
        partsRegex.lastIndex = 0;
        while ((m = partsRegex.exec(cssText))) {
            const [text, match, , escaped] = m;
            const offset = m.index;
            if (escaped) {
                escapeEnd = partsRegex.lastIndex;
                continue;
            }
            const isNamePart = offset === escapeEnd || nameEndRegex.test(cssText.charAt(offset - 1));
            if (isNamePart && urlStartRegex.test(text)) {
                // Other function, like `my-url(...)`
                partsRegex.lastIndex = offset + text.indexOf('(') + 1;
                continue;
            }
            parts.push({text, offset, isMatch: Boolean(match)});
        }
        return parts;
    };
}

function replaceParts(cssText: string, parts: CSSMatch[], replacer: (part: CSSMatch) => string) {
    const result: string[] = [];
    let index = 0;
    parts.forEach((part) => {
        result.push(cssText.substring(index, part.offset), replacer(part));
        index = part.offset + part.text.length;
    });
    result.push(cssText.substring(index));
    return result.join('');
}

export function createCSSMatcher(regex: RegExp): (cssText: string) => CSSMatch[] {
    const matchParts = createCSSPartsMatcher(regex);
    return (cssText) => matchParts(cssText)
        .filter(({isMatch}) => isMatch)
        .map(({text, offset}) => ({text, offset}));
}

export function createCSSReplacer(regex: RegExp): (cssText: string, replacer: (match: string) => string) => string {
    const match = createCSSMatcher(regex);
    return (cssText, replacer) => replaceParts(cssText, match(cssText), ({text}) => replacer(text));
}

const matchCSSComments = createCSSMatcher(/\/\*[\s\S]*?(?:\*\/|$)/g);
const tokenStartRegex = /[\w\-*(\\]|[\u0080-\uffff]/;
const tokenEndRegex = /[\w\-#@\/\\]|[\u0080-\uffff]/;

function getTokenSeparator(textBefore: string, charAfter: string): string {
    const isTokenBefore = tokenEndRegex.test(textBefore.slice(-1)) || textBefore.slice(-2, -1) === '\\';
    return isTokenBefore && tokenStartRegex.test(charAfter) ? '/**/' : '';
}

export function removeCSSComments(cssText: string): string {
    return replaceParts(cssText, matchCSSComments(cssText), ({text, offset}) => {
        return getTokenSeparator(cssText.substring(offset - 2, offset), cssText.charAt(offset + text.length));
    });
}

export function joinCSSTokens(parts: string[]): string {
    let result = '';
    parts.forEach((part) => {
        if (part) {
            const separator = result.endsWith('\\') ? '/**/' : getTokenSeparator(result.slice(-2), part[0]);
            result += separator + part;
        }
    });
    return result;
}

const matchNothing = createCSSPartsMatcher(/(?!)/g);
const quoteOrURLRegex = /["']|\\|url\(/i;

export function maskCSSStrings(cssText: string): string {
    if (!quoteOrURLRegex.test(cssText)) {
        return cssText;
    }
    return replaceParts(cssText, matchNothing(cssText), ({text}) => '_'.repeat(text.length))
        .replace(/\\[\s\S]/g, '__');
}

const escapeRegex = new RegExp(`\\\\(?:([0-9a-f]{1,6})(?:\\r\\n|${whitespace})?|(${newLine})|([\\s\\S]))`, 'gi');

export function unescapeCSS(text: string): string {
    return text.replace(escapeRegex, (_, hex: string, lineBreak: string, char: string) => {
        if (hex) {
            const code = parseInt(hex, 16);
            const isValid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
            return isValid ? String.fromCodePoint(code) : '\ufffd';
        }
        return lineBreak ? '' : char;
    });
}
