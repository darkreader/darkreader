import {maskCSSStrings, removeCSSComments} from '../../utils/css-text/css-text';
import {formatParsedCSS} from '../../utils/css-text/format-css';
import {isParsedStyleRule, parseCSS} from '../../utils/css-text/parse-css';
import type {ParsedCSS, ParsedDeclaration} from '../../utils/css-text/parse-css';

import {canPropertyLoadImage, hasSubstitution} from './image-validation';

const declarationRegex = /(^|[;{}\s])([a-z\-]+)\s*:([^;{}]*)(?=[;}]|$)/g;
const importantRegex = /\s*!\s*important\s*$/;
const darkreaderColorRegex = /^var\(--darkreader-(?!bgimg-)[\w\-]+\)$/;

function canLoadPageImage(property: string, value: string) {
    return canPropertyLoadImage(property) && hasSubstitution(value);
}

export function removePageImages(cssText: string): string {
    const text = removeCSSComments(cssText);
    const masked = maskCSSStrings(text);
    let result = '';
    let index = 0;
    for (const match of masked.matchAll(declarationRegex)) {
        const [declaration, separator, property, maskedValue] = match;
        if (!canLoadPageImage(property, maskedValue)) {
            continue;
        }
        const end = match.index + declaration.length;
        result += text.substring(index, match.index + separator.length);
        if (property === 'background') {
            const value = text.substring(end - maskedValue.length, end).trim();
            const priority = importantRegex.test(value) ? ' !important' : '';
            result += `background-image: none${priority}; background-color: ${value}`;
        }
        index = end;
    }
    return result + text.substring(index);
}

function shouldKeepImage({property, value}: ParsedDeclaration) {
    if (!canLoadPageImage(property, maskCSSStrings(value))) {
        return false;
    }
    return !(property === 'background' && darkreaderColorRegex.test(value));
}

function filterImageRules(rules: ParsedCSS): ParsedCSS {
    return rules.map((rule) => {
        const declarations = rule.declarations?.filter(shouldKeepImage) ?? [];
        const nestedRules = filterImageRules(rule.rules ?? []);
        if (isParsedStyleRule(rule)) {
            return {selectors: rule.selectors, declarations, rules: nestedRules};
        }
        return {type: rule.type, query: rule.query, declarations, rules: nestedRules};
    }).filter(({declarations, rules}) => declarations.length > 0 || rules.length > 0);
}

export function getPageImageRules(cssText: string): string[] {
    return filterImageRules(parseCSS(cssText)).map((rule) => formatParsedCSS([rule]));
}
