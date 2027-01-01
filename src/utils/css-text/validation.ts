import {unescapeCSS} from './css-text';
import {formatParsedCSS} from './format-css';
import {isParsedStyleRule, parseCSS} from './parse-css';
import type {ParsedAtRule, ParsedCSS, ParsedDeclaration, ParsedStyleRule} from './parse-css';

const stringRegex = /(["'])((?:(?!\1)[^\\\n]|\\(?:[0-9a-f]{1,6}[ \t\n]?|[\s\S]|$))*)(\1?)/iy;
const nameRegex = /((?:[\w\-]|[\u0080-\uffff]|\\(?:[0-9a-f]{1,6}[ \t\n]|[^\n]|$))+)(\(?)/iy;
const quotedURLStartRegex = /[ \t\n]*(?=["'])/y;
const unquotedURLRegex = /[ \t\n]*([^\\"'() \t\n]*(?:\\(?:[0-9a-f]{1,6}[ \t\n]|[^\n]|$)[^\\"'() \t\n]*)*)[ \t\n]*(\)|$)/iy;
const invalidURLRegex = /[^\\)]*(?:\\[\s\S]?[^\\)]*)*(\)?)/y;

const localURLRegex = /^[ \t\n]*(?:data:[^#]*$|#)/i;
const loadingFunctionRegex = /(?:url|src|image-set|image-rect)$/;

function inspectCSS(cssText: string): {isExternal: boolean; isUnclosed: boolean} {
    const text = cssText.replace(/\r\n?|\f/g, '\n').replaceAll('\0', '\ufffd');
    let index = 0;
    let isUnclosed = false;

    const read = (regex: RegExp) => {
        regex.lastIndex = index;
        const match = regex.exec(text);
        if (match) {
            index = regex.lastIndex;
        }
        return match;
    };

    const readString = () => {
        const [, , value, closing] = read(stringRegex)!;
        isUnclosed ||= !closing;
        return value;
    };

    const readURL = () => {
        if (read(quotedURLStartRegex)) {
            return readString();
        }
        const match = read(unquotedURLRegex);
        if (match) {
            isUnclosed ||= !match[2];
            return match[1];
        }
        // Browsers ignore everything until the closing parenthesis
        isUnclosed ||= !read(invalidURLRegex)![1];
        return null;
    };

    let prevChar = '';
    while (index < text.length) {
        const char = text[index];
        if (text.startsWith('/*', index)) {
            const end = text.indexOf('*/', index + 2);
            if (end < 0) {
                isUnclosed = true;
                break;
            }
            index = end + 2;
            prevChar = '';
            continue;
        }
        if (char === '"' || char === "'") {
            readString();
        } else {
            const match = read(nameRegex);
            if (match) {
                const name = unescapeCSS(match[1]).toLowerCase();
                const isFunction = Boolean(match[2]);
                if (prevChar === '@' && name === 'import') {
                    return {isExternal: true, isUnclosed};
                }
                if (isFunction && loadingFunctionRegex.test(name)) {
                    const isURL = name === 'url' && prevChar !== '@' && prevChar !== '#';
                    const url = isURL ? readURL() : '';
                    if (url != null && !localURLRegex.test(unescapeCSS(url))) {
                        return {isExternal: true, isUnclosed};
                    }
                }
            } else {
                index++;
            }
        }
        prevChar = char;
    }
    return {isExternal: false, isUnclosed};
}

function shouldCommentOut(text: string): boolean {
    const {isExternal, isUnclosed} = inspectCSS(text);
    return isExternal || isUnclosed;
}

function commentOutDeclarations(declarations: ParsedDeclaration[]) {
    declarations.forEach((declaration) => {
        const {property, value} = declaration;
        declaration.isCommentedOut = shouldCommentOut(`${property}: ${value}`);
    });
}

function commentOutRules(rules: ParsedCSS) {
    rules.forEach((rule: ParsedAtRule | ParsedStyleRule) => {
        const key = isParsedStyleRule(rule) ? rule.selectors.join(', ') : `${rule.type} ${rule.query}`;
        rule.isCommentedOut = shouldCommentOut(key);
        if (!rule.isCommentedOut) {
            rule.declarations && commentOutDeclarations(rule.declarations);
            rule.rules && commentOutRules(rule.rules);
        }
    });
}

export function disableExternalCSS(cssText: string): string {
    if (!shouldCommentOut(cssText)) {
        return cssText;
    }
    const normalized = cssText.replace(/\r\n?|\f/g, '\n');
    const parsed = parseCSS(normalized);
    commentOutRules(parsed);
    const result = formatParsedCSS(parsed);
    if (shouldCommentOut(result)) {
        return `/* ${normalized.replaceAll('*/', '* /')} */`;
    }
    return result;
}
