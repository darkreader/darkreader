import {getOpenCloseRange, splitExcluding} from '../text';
import type {TextRange} from '../text';

import {maskCSSStrings, removeCSSComments} from './css-text';

export interface ParsedDeclaration {
    property: string;
    value: string;
    important: boolean;
    isCommentedOut?: boolean;
}

export interface ParsedStyleRule {
    selectors: string[];
    declarations: ParsedDeclaration[];
    rules?: ParsedCSS;
    isCommentedOut?: boolean;
}

export interface ParsedAtRule {
    type: string;
    query: string;
    rules: Array<ParsedAtRule | ParsedStyleRule>;
    declarations?: ParsedDeclaration[];
    isStatement?: boolean;
    isCommentedOut?: boolean;
}

export type ParsedCSS = Array<ParsedAtRule | ParsedStyleRule>;

interface ParsedBlock {
    declarations: ParsedDeclaration[];
    rules: ParsedCSS;
}

interface CSSSource {
    text: string;
    masked: string;
}

export function parseCSS(cssText: string): ParsedCSS {
    const text = removeCSSComments(cssText);
    return parseBlock({text, masked: maskCSSStrings(text)}).rules;
}

const textStartRegex = /[^ \t\n\r\f]|$/;
const trailingSpaceRegex = /[ \t\n\r\f]+$/;

function sliceSource({text, masked}: CSSSource, start: number, end = masked.length): CSSSource {
    const part = masked.substring(start, end);
    const from = start + part.search(textStartRegex);
    const to = Math.max(from, start + part.replace(trailingSpaceRegex, '').length);
    return {text: text.substring(from, to), masked: masked.substring(from, to)};
}

function parseBlock(source: CSSSource): ParsedBlock {
    const block: ParsedBlock = {declarations: [], rules: []};
    const {masked} = source;

    const excludeRanges = getTokenExclusionRanges(masked);
    const bracketRanges = getAllOpenCloseRanges(masked, '{', '}', excludeRanges);

    let ruleStart = 0;
    bracketRanges.forEach((brackets) => {
        const statements = splitSource(sliceSource(source, ruleStart, brackets.start), ';');
        const key = statements.pop()!;
        statements.forEach((statement) => parseStatement(statement, block));
        const {declarations, rules} = parseBlock(sliceSource(source, brackets.start + 1, brackets.end - 1));

        if (key.text.startsWith('@')) {
            const rule: ParsedAtRule = {...parseAtRuleKey(key.text), rules};
            if (declarations.length > 0) {
                rule.declarations = declarations;
            }
            block.rules.push(rule);
        } else {
            const selectors = splitSource(key, ',').map(({text}) => text);
            const rule: ParsedStyleRule = {selectors, declarations};
            if (rules.length > 0) {
                rule.rules = rules;
            }
            block.rules.push(rule);
        }

        ruleStart = brackets.end;
    });
    splitSource(sliceSource(source, ruleStart), ';').forEach((statement) => parseStatement(statement, block));

    return block;
}

function parseAtRuleKey(key: string) {
    const typeEndIndex = key.search(/[\s\("']/);
    return {
        type: typeEndIndex < 0 ? key : key.substring(0, typeEndIndex),
        query: typeEndIndex < 0 ? '' : key.substring(typeEndIndex).trimStart(),
    };
}

function getAllOpenCloseRanges(
    input: string,
    openToken: string,
    closeToken: string,
    excludeRanges: TextRange[] = [],
) {
    const ranges: TextRange[] = [];
    let i = 0;
    let range: TextRange | null;
    while ((range = getOpenCloseRange(input, i, openToken, closeToken, excludeRanges))) {
        ranges.push(range);
        i = range.end;
    }
    return ranges;
}

function getTokenExclusionRanges(masked: string) {
    const excludeRanges: TextRange[] = getAllOpenCloseRanges(masked, '[', ']');
    excludeRanges.push(...getAllOpenCloseRanges(masked, '(', ')', excludeRanges));
    // Color templates used in sites fixes like ${black}
    excludeRanges.push(...getAllOpenCloseRanges(masked, '${', '}', excludeRanges));
    excludeRanges.push(...getAllOpenCloseRanges(masked, '#{', '}', excludeRanges));
    return excludeRanges;
}

function splitSource(source: CSSSource, separator: string): CSSSource[] {
    const parts: CSSSource[] = [];
    let start = 0;
    splitExcluding(source.masked, separator, getTokenExclusionRanges(source.masked)).forEach((part) => {
        parts.push(sliceSource(source, start, start + part.length));
        start += part.length + separator.length;
    });
    return parts;
}

const importantRegex = /!important$/;

function parseStatement(statement: CSSSource, block: ParsedBlock) {
    const {text, masked} = statement;
    if (text.startsWith('@')) {
        block.rules.push({...parseAtRuleKey(text), rules: [], isStatement: true});
        return;
    }
    const colonIndex = masked.indexOf(':');
    if (colonIndex > 0) {
        const importantIndex = masked.search(importantRegex);
        const important = importantIndex > colonIndex;
        block.declarations.push({
            property: sliceSource(statement, 0, colonIndex).text,
            value: sliceSource(statement, colonIndex + 1, important ? importantIndex : masked.length).text,
            important,
        });
    }
}

export function isParsedStyleRule(rule: ParsedAtRule | ParsedStyleRule): rule is ParsedStyleRule {
    return 'selectors' in rule;
}
