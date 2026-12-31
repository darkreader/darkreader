import type {Theme} from '../../definitions';
import type {RGBA} from '../../utils/color';
import {getRGBValues, parseColorWithCache} from '../../utils/color';
import {joinCSSTokens, maskCSSStrings, removeCSSComments, trimCSS} from '../../utils/css-text/css-text';
import {getParenthesesRange, hasTooManyNestedBrackets} from '../../utils/text';

import type {CSSStyleOrNestedDeclarationsRule} from './css-rules';
import {getFullSelector, getRuleSelectorText, iterateCSSRules, iterateCSSDeclarations} from './css-rules';
import {modifyBackgroundColor, modifyBorderColor, modifyForegroundColor} from './modify-colors';
import {getBgImageModifier, getShadowModifierWithInfo, isFilterCompatibleProp, waitForMatchingElement} from './modify-css';
import type {CSSValueModifier, FilterType} from './modify-css';
import {getRuleSource} from './style-scope';
import type {StyleSource} from './style-scope';

export interface ModifiedVarDeclaration {
    property: string;
    value: string | Promise<string | null>;
}

export type CSSVariableModifier = (theme: Theme) => {
    declarations: ModifiedVarDeclaration[];
    onTypeChange: {
        addListener: (callback: (declarations: ModifiedVarDeclaration[]) => void) => void;
        removeListeners: () => void;
    };
};

const VAR_TYPE_BG_COLOR = 1 << 0;
const VAR_TYPE_TEXT_COLOR = 1 << 1;
const VAR_TYPE_BORDER_COLOR = 1 << 2;
const VAR_TYPE_BG_IMG = 1 << 3;

const statePseudoClass = ':(?:hover|active|focus|focus-within|focus-visible|checked|indeterminate|disabled|enabled|open|target|valid|invalid|placeholder-shown)(?![\\w\\-(])';
const changeableStateRegex = new RegExp(`:not\\(${statePseudoClass}\\)|${statePseudoClass}|::[\\w\\-]+(?:\\([^()]*\\))?`, 'g');

const shouldSetDefaultColor = !location.hostname.startsWith('www.ebay.') && !location.hostname.includes('.ebay.');

export class VariablesStore {
    private varTypes = new Map<string, number>();
    private rulesQueue = new Set<CSSRuleList | CSSRule[]>();
    private inlineStyleQueue: CSSStyleDeclaration[] = [];
    private varDependantQueue: Array<{property: string; value: string}> = [];
    private definedVars = new Set<string>();
    private varRefs = new Map<string, Set<string>>();
    private unknownColorVars = new Set<string>();
    private unknownBgVars = new Set<string>();
    private undefinedVars = new Set<string>();
    private initialVarTypes = new Map<string, number>();
    private changedTypeVars = new Set<string>();
    private typeChangeSubscriptions = new Map<string, Set<() => void>>();
    private unstableVarValues = new Map<string, string>();
    private varFilterTypes = new WeakMap<StyleSource, Map<string, Set<FilterType>>>();
    private filterVarDependants = new WeakMap<StyleSource, Map<string, {selector: string; sourceValue: string}>>();
    private hasVarFilterTypes = false;
    private usedImageVars = new Set<string>();
    private imageVarDependants = new Map<string, CSSStyleOrNestedDeclarationsRule[]>();
    private isImageVarWatchRequested = false;
    private imageVarAwaiters = new Map<string, Array<() => void>>();
    private onVarFilterChange: (() => void) | null = null;
    private varsChanged = false;
    private onRootVariableDefined: () => void;

    clear(): void {
        this.varTypes.clear();
        this.rulesQueue.clear();
        this.inlineStyleQueue.splice(0);
        this.varDependantQueue.splice(0);
        this.definedVars.clear();
        this.varRefs.clear();
        this.unknownColorVars.clear();
        this.unknownBgVars.clear();
        this.undefinedVars.clear();
        this.initialVarTypes.clear();
        this.changedTypeVars.clear();
        this.typeChangeSubscriptions.clear();
        this.unstableVarValues.clear();
        this.varFilterTypes = new WeakMap();
        this.filterVarDependants = new WeakMap();
        this.hasVarFilterTypes = false;
        this.usedImageVars.clear();
        this.imageVarAwaiters.clear();
        this.imageVarDependants.clear();
    }

    private isVarType(varName: string, typeNum: number) {
        return (
            this.varTypes.has(varName) &&
            (this.varTypes.get(varName)! & typeNum) > 0
        );
    }

    addRulesForMatching(rules: CSSRuleList | CSSRule[]): void {
        this.rulesQueue.add(rules);
    }

    addInlineStyleForMatching(style: CSSStyleDeclaration): void {
        this.inlineStyleQueue.push(style);
    }

    addVarDependantForMatching(property: string, value: string): void {
        this.varDependantQueue.push({property, value});
    }

    matchVariablesAndDependents(): void {
        if (
            this.rulesQueue.size === 0 &&
            this.inlineStyleQueue.length === 0 &&
            this.varDependantQueue.length === 0
        ) {
            return;
        }
        this.changedTypeVars.clear();
        this.initialVarTypes = new Map(this.varTypes);
        this.varsChanged = false;
        this.collectRootVariables();
        this.collectVariablesAndVarDep();
        this.collectRootVarDependents();
        if (!this.varsChanged) {
            return;
        }

        this.varRefs.forEach((refs, v) => {
            refs.forEach((r) => {
                if (this.varTypes.has(v)) {
                    this.resolveVariableType(r, this.varTypes.get(v)!);
                }
            });
        });

        this.unknownColorVars.forEach((v) => {
            if (this.unknownBgVars.has(v)) {
                this.unknownColorVars.delete(v);
                this.unknownBgVars.delete(v);
                this.resolveVariableType(v, VAR_TYPE_BG_COLOR);
            } else if (this.isVarType(v, VAR_TYPE_BG_COLOR | VAR_TYPE_TEXT_COLOR | VAR_TYPE_BORDER_COLOR)) {
                this.unknownColorVars.delete(v);
            } else {
                this.undefinedVars.add(v);
            }
        });

        this.unknownBgVars.forEach((v) => {
            const hasColor = this.findVarRef(v, (ref) => {
                return (
                    this.unknownColorVars.has(ref) ||
                    this.isVarType(ref, VAR_TYPE_BG_COLOR | VAR_TYPE_TEXT_COLOR | VAR_TYPE_BORDER_COLOR)
                );
            }) != null;
            if (hasColor) {
                this.iterateVarRefs(v, (ref) => {
                    this.resolveVariableType(ref, VAR_TYPE_BG_COLOR);
                });
            } else if (this.isVarType(v, VAR_TYPE_BG_COLOR | VAR_TYPE_BG_IMG)) {
                this.unknownBgVars.delete(v);
            } else {
                this.undefinedVars.add(v);
            }
        });

        this.changedTypeVars.forEach((varName) => {
            if (this.typeChangeSubscriptions.has(varName)) {
                this.typeChangeSubscriptions
                    .get(varName)!
                    .forEach((callback) => {
                        callback();
                    });
            }
        });
        this.changedTypeVars.clear();
    }

    getModifierForVariable(options: {
        varName: string;
        sourceValue: string;
        rule: CSSStyleOrNestedDeclarationsRule;
        ignoredImgSelectors: string[];
        isCancelled: () => boolean;
    }): CSSVariableModifier {
        return (theme) => {
            const {varName, sourceValue, rule, ignoredImgSelectors, isCancelled} = options;

            const getDeclarations = () => {
                const declarations: ModifiedVarDeclaration[] = [];

                const addModifiedValue = (
                    typeNum: number,
                    varNameWrapper: (name: string) => string,
                    colorModifier: (c: string, t: Theme) => string,
                ) => {
                    if (!this.isVarType(varName, typeNum)) {
                        return;
                    }
                    const property = varNameWrapper(varName);
                    const modifiedValue = this.modifyColorVariable(sourceValue, typeNum, varNameWrapper, colorModifier, theme);
                    declarations.push({
                        property,
                        value: modifiedValue,
                    });
                };

                addModifiedValue(VAR_TYPE_BG_COLOR, wrapBgColorVariableName, tryModifyBgColor);
                addModifiedValue(VAR_TYPE_TEXT_COLOR, wrapTextColorVariableName, tryModifyTextColor);
                addModifiedValue(VAR_TYPE_BORDER_COLOR, wrapBorderColorVariableName, tryModifyBorderColor);
                if (this.isVarType(varName, VAR_TYPE_BG_IMG)) {
                    const property = wrapBgImgVariableName(varName);
                    let modifiedValue: string | Promise<string | null> = sourceValue;
                    if (isVarDependant(sourceValue)) {
                        modifiedValue = replaceCSSVariablesNames(
                            sourceValue,
                            (v) => wrapBgColorVariableName(v),
                            (fallback) => tryModifyBgColor(fallback, theme),
                        );
                    }
                    const pushFilter = getRuleSelectorText(rule) ?
                        (type: FilterType) => this.setVarFilterType(varName, type, rule) :
                        null;
                    const bgModifier = getBgImageModifier(
                        modifiedValue,
                        rule,
                        ignoredImgSelectors,
                        isCancelled,
                        pushFilter,
                        () => this.waitForImageVarUsage(varName),
                    );
                    modifiedValue = typeof bgModifier === 'function' ? bgModifier(theme) : bgModifier!;
                    declarations.push({
                        property,
                        value: modifiedValue,
                    });
                }

                return declarations;
            };

            const callbacks = new Set<() => void>();

            const addListener = (onTypeChange: (decs: ModifiedVarDeclaration[]) => void) => {
                if (!getRuleSelectorText(rule)) {
                    return;
                }
                const callback = () => {
                    const decs = getDeclarations();
                    onTypeChange(decs);
                };

                callbacks.add(callback);
                this.subscribeForVarTypeChange(varName, callback);
            };

            const removeListeners = () => {
                callbacks.forEach((callback) => {
                    this.unsubscribeFromVariableTypeChanges(varName, callback);
                });
            };

            return {
                declarations: getDeclarations(),
                onTypeChange: {addListener, removeListeners},
            };
        };
    }

    private addImageVarDependant(sourceValue: string, rule?: CSSStyleOrNestedDeclarationsRule) {
        this.iterateVarDeps(sourceValue, (v) => {
            if (this.usedImageVars.has(v)) {
                return;
            }
            if (!rule || !getRuleSelectorText(rule) || getFullSelector(rule).includes(':host')) {
                this.setImageVarUsed(v);
                return;
            }
            const rules = this.imageVarDependants.get(v) ?? [];
            rules.push(rule);
            this.imageVarDependants.set(v, rules);
            this.watchImageVarDependants();
        });
    }

    private watchImageVarDependants() {
        if (this.isImageVarWatchRequested || this.imageVarAwaiters.size === 0) {
            return;
        }
        this.isImageVarWatchRequested = true;
        queueMicrotask(() => {
            this.isImageVarWatchRequested = false;
            this.imageVarDependants.forEach((rules, varName) => {
                if (!this.findVarRef(varName, (ref) => this.imageVarAwaiters.has(ref))) {
                    return;
                }
                this.imageVarDependants.delete(varName);
                rules.forEach(async (rule) => {
                    const selector = getFullSelector(rule).replace(changeableStateRegex, ':is(*)');
                    await waitForMatchingElement(rule, selector);
                    this.setImageVarUsed(varName);
                });
            });
        });
    }

    private setImageVarUsed(varName: string) {
        this.iterateVarRefs(varName, (ref) => {
            this.usedImageVars.add(ref);
            this.imageVarAwaiters.get(ref)?.forEach((resolve) => resolve());
            this.imageVarAwaiters.delete(ref);
        });
    }

    private async waitForImageVarUsage(varName: string) {
        if (this.usedImageVars.has(varName)) {
            return;
        }
        await new Promise<void>((resolve) => {
            const awaiters = this.imageVarAwaiters.get(varName) ?? [];
            awaiters.push(resolve);
            this.imageVarAwaiters.set(varName, awaiters);
            this.watchImageVarDependants();
        });
    }

    private modifyColorVariable(
        sourceValue: string,
        typeNum: number,
        varNameWrapper: (name: string) => string,
        colorModifier: (c: string, t: Theme) => string,
        theme: Theme,
    ) {
        if (!isVarDependant(sourceValue)) {
            return colorModifier(sourceValue, theme);
        }
        if (isConstructedColorVar(sourceValue)) {
            let value = insertVarValues(sourceValue, this.unstableVarValues);
            if (!value) {
                value = typeNum === VAR_TYPE_BG_COLOR ? '#ffffff' : '#000000';
            }
            return colorModifier(value, theme);
        }
        return replaceCSSVariablesNames(
            sourceValue,
            (v) => varNameWrapper(v),
            (fallback) => colorModifier(fallback, theme),
        );
    }

    getModifierForVarDependant(property: string, sourceValue: string, rule?: CSSStyleOrNestedDeclarationsRule): CSSValueModifier | null {
        if (isFilterCompatibleProp(property)) {
            this.addImageVarDependant(sourceValue, rule);
            if (rule && getRuleSelectorText(rule)) {
                this.addFilterVarDependant(sourceValue, rule);
            }
        }
        const isConstructedColor = sourceValue.match(/^\s*(rgb|hsl)a?\(/);
        const isSimpleConstructedColor = sourceValue.match(/^rgba?\(var\(--[\-_A-Za-z0-9]+\)(?:\s*(?:(?:,\/?|\/)\s*)?0?\.\d+)?\)$/);
        if (isConstructedColor && !isSimpleConstructedColor) {
            const isBg = property.startsWith('background');
            const isText = isTextColorProperty(property);
            return (theme) => {
                let value = insertVarValues(sourceValue, this.unstableVarValues);
                if (!value) {
                    value = isBg ? '#ffffff' : '#000000';
                }
                const modifier = isBg ? tryModifyBgColor : isText ? tryModifyTextColor : tryModifyBorderColor;
                return modifier(value, theme);
            };
        }
        if (property === 'background-color' || (isSimpleConstructedColor && property === 'background')) {
            return (theme) => {
                const defaultFallback = shouldSetDefaultColor ?
                    tryModifyBgColor(isConstructedColor ? '255, 255, 255' : '#ffffff', theme) :
                    'transparent';
                return replaceCSSVariablesNames(
                    sourceValue,
                    (v) => wrapBgColorVariableName(v),
                    (fallback) => tryModifyBgColor(fallback, theme),
                    defaultFallback,
                );
            };
        }
        if (isTextColorProperty(property)) {
            return (theme) => {
                const defaultFallback = tryModifyTextColor(isConstructedColor ? '0, 0, 0' : '#000000', theme);
                return replaceCSSVariablesNames(
                    sourceValue,
                    (v) => wrapTextColorVariableName(v),
                    (fallback) => tryModifyTextColor(fallback, theme),
                    defaultFallback,
                );
            };
        }
        if (property === 'background' || property === 'background-image' || property === 'box-shadow') {
            return (theme) => {
                const unknownVars = new Set<string>();
                const modify = (wrapUnknownVars = false) => {
                    const variableReplaced = replaceCSSVariablesNames(
                        sourceValue,
                        (v) => {
                            if (this.isVarType(v, VAR_TYPE_BG_COLOR)) {
                                return wrapBgColorVariableName(v);
                            }
                            if (this.isVarType(v, VAR_TYPE_BG_IMG)) {
                                return wrapBgImgVariableName(v);
                            }
                            unknownVars.add(v);
                            return wrapUnknownVars ? wrapBgColorVariableName(v) : v;
                        },
                        (fallback) => tryModifyBgColor(fallback, theme),
                    );
                    // Check if the property is box-shadow and if so, do a pass-through to modify the shadow.
                    if (property === 'box-shadow') {
                        const shadowModifier = getShadowModifierWithInfo(variableReplaced)!;
                        const modifiedShadow = shadowModifier(theme);
                        if (modifiedShadow.unparsableMatchesLength !== modifiedShadow.matchesLength) {
                            return modifiedShadow.result;
                        }
                    }
                    return variableReplaced;
                };

                const modified = modify();
                if (unknownVars.size > 0) {
                    // web.dev and voice.google.com issue where the variable is never defined, but the fallback is.
                    if (isFallbackResolved(modified)) {
                        return modify(true);
                    }
                    return new Promise<string>((resolve) => {
                        const subscribedVars = [...unknownVars];
                        const callback = () => {
                            subscribedVars.forEach((v) => this.unsubscribeFromVariableTypeChanges(v, callback));
                            const newValue = modify();
                            resolve(newValue);
                        };
                        subscribedVars.forEach((v) => this.subscribeForVarTypeChange(v, callback));
                    });
                }

                return modified;
            };
        }
        if (property.startsWith('border') || property.startsWith('outline')) {
            return (theme) => {
                return replaceCSSVariablesNames(
                    sourceValue,
                    (v) => wrapBorderColorVariableName(v),
                    (fallback) => tryModifyBorderColor(fallback, theme),
                );
            };
        }
        return null;
    }

    private subscribeForVarTypeChange(varName: string, callback: () => void) {
        if (!this.typeChangeSubscriptions.has(varName)) {
            this.typeChangeSubscriptions.set(varName, new Set());
        }
        const rootStore = this.typeChangeSubscriptions.get(varName)!;
        if (!rootStore.has(callback)) {
            rootStore.add(callback);
        }
    }

    private unsubscribeFromVariableTypeChanges(varName: string, callback: () => void) {
        if (this.typeChangeSubscriptions.has(varName)) {
            this.typeChangeSubscriptions.get(varName)!.delete(callback);
        }
    }

    private setVarFilterType(varName: string, type: FilterType, rule: CSSStyleOrNestedDeclarationsRule) {
        const source = getRuleSource(rule);
        if (!source) {
            return;
        }
        let sourceTypes = this.varFilterTypes.get(source);
        if (!sourceTypes) {
            sourceTypes = new Map();
            this.varFilterTypes.set(source, sourceTypes);
        }
        let types = sourceTypes.get(varName);
        if (!types) {
            types = new Set();
            sourceTypes.set(varName, types);
        }
        if (!types.has(type)) {
            types.add(type);
            this.hasVarFilterTypes = true;
            this.onVarFilterChange?.();
        }
    }

    private addFilterVarDependant(sourceValue: string, rule: CSSStyleOrNestedDeclarationsRule) {
        const source = getRuleSource(rule);
        const selectorText = getRuleSelectorText(rule);
        if (!source || !selectorText) {
            return;
        }
        let dependants = this.filterVarDependants.get(source);
        if (!dependants) {
            dependants = new Map();
            this.filterVarDependants.set(source, dependants);
        }
        const key = `${selectorText} {${sourceValue}}`;
        if (!dependants.has(key)) {
            dependants.set(key, {selector: selectorText, sourceValue});
            if (this.hasVarFilterTypes) {
                this.onVarFilterChange?.();
            }
        }
    }

    setOnVarFilterChange(callback: () => void): void {
        this.onVarFilterChange = callback;
    }

    getVarFilterSelectors(getScopes: () => StyleSource[][]): Array<{selector: string; type: FilterType}> {
        const results: Array<{selector: string; type: FilterType}> = [];
        if (!this.hasVarFilterTypes) {
            return results;
        }

        const scopes = getScopes();
        const findTypes = (varName: string) => {
            for (const sources of scopes) {
                const types = sources.flatMap((source) => [...this.varFilterTypes.get(source)?.get(varName) ?? []]);
                if (types.length > 0) {
                    return types;
                }
            }
            return [];
        };

        scopes[0].forEach((source) => {
            this.filterVarDependants.get(source)?.forEach(({selector, sourceValue}) => {
                const refs = new Set<string>();
                iterateVarDependencies(sourceValue, (v) => {
                    refs.add(v);
                    this.iterateVarRefs(v, (ref) => refs.add(ref));
                });
                refs.forEach((v) => {
                    findTypes(v).forEach((type) => results.push({selector, type}));
                });
            });
        });
        return results;
    }

    private collectVariablesAndVarDep() {
        const rulesQueue = [...this.rulesQueue];
        const inlineStyleQueue = this.inlineStyleQueue.splice(0);
        const varDependantQueue = this.varDependantQueue.splice(0);
        this.rulesQueue.clear();
        rulesQueue.forEach((rules) => {
            iterateCSSRules(rules, (rule) => {
                if (rule.style) {
                    this.collectVarsFromCSSDeclarations(rule.style);
                }
            });
        });
        inlineStyleQueue.forEach((style) => {
            this.collectVarsFromCSSDeclarations(style);
        });
        varDependantQueue.forEach(({property, value}) => {
            this.inspectVarDependant(property, value);
        });
    }

    private collectVarsFromCSSDeclarations(style: CSSStyleDeclaration) {
        iterateCSSDeclarations(style, (property, value) => {
            if (isVariable(property)) {
                this.inspectVariable(property, value);
            }
            if (isVarDependant(value)) {
                this.inspectVarDependant(property, value);
            }
        });
    }

    private shouldProcessRootVariables() {
        return (
            this.rulesQueue.size > 0 &&
            document.documentElement.getAttribute('style')?.includes('--')
        );
    }

    private collectRootVariables() {
        if (!this.shouldProcessRootVariables()) {
            return;
        }
        iterateCSSDeclarations(document.documentElement.style, (property, value) => {
            if (isVariable(property)) {
                this.inspectVariable(property, value);
            }
        });
    }

    private inspectVariable(varName: string, value: string) {
        this.unstableVarValues.set(varName, value);

        const hasVar = isVarDependant(value);
        if (hasVar && isConstructedColorVar(value)) {
            if (!this.unknownColorVars.has(varName)) {
                this.unknownColorVars.add(varName);
                this.varsChanged = true;
            }
            this.definedVars.add(varName);
        }
        if (this.definedVars.has(varName)) {
            return;
        }
        this.definedVars.add(varName);
        this.varsChanged = true;

        const valueOrFallback = hasVar ? getVarFallback(value) : value;

        // Check if the value is either a raw value or a value that can be parsed
        // e.g. rgb, hsl.
        const isColor = Boolean(
            getRGBValues(valueOrFallback) ||
            parseColorWithCache(valueOrFallback)
        );
        if (isColor) {
            this.unknownColorVars.add(varName);
        } else if (
            valueOrFallback.includes('url(') ||
            valueOrFallback.includes('linear-gradient(') ||
            valueOrFallback.includes('radial-gradient(')
        ) {
            this.resolveVariableType(varName, VAR_TYPE_BG_IMG);
        }
    }

    private resolveVariableType(varName: string, typeNum: number) {
        const initialType = this.initialVarTypes.get(varName) || 0;
        const currentType = this.varTypes.get(varName) || 0;
        const newType = currentType | typeNum;
        this.varTypes.set(varName, newType);
        if (newType !== initialType || this.undefinedVars.has(varName)) {
            this.changedTypeVars.add(varName);
            this.undefinedVars.delete(varName);
        }
        if (
            newType !== currentType ||
            this.unknownColorVars.has(varName) ||
            this.unknownBgVars.has(varName)
        ) {
            this.varsChanged = true;
        }
        this.unknownColorVars.delete(varName);
        this.unknownBgVars.delete(varName);
    }

    private collectRootVarDependents() {
        if (!this.shouldProcessRootVariables()) {
            return;
        }
        iterateCSSDeclarations(document.documentElement.style, (property, value) => {
            if (isVarDependant(value)) {
                this.inspectVarDependant(property, value);
            }
        });
    }

    private inspectVarDependant(property: string, value: string) {
        if (isVariable(property)) {
            this.iterateVarDeps(value, (ref) => {
                if (!this.varRefs.has(property)) {
                    this.varRefs.set(property, new Set());
                }
                const refs = this.varRefs.get(property)!;
                if (!refs.has(ref)) {
                    refs.add(ref);
                    this.varsChanged = true;
                    if (this.usedImageVars.has(property)) {
                        this.setImageVarUsed(ref);
                    }
                    this.watchImageVarDependants();
                }
            });
        } else if (property === 'background-color' || property === 'box-shadow') {
            this.iterateVarDeps(value, (v) => this.resolveVariableType(v, VAR_TYPE_BG_COLOR));
        } else if (isTextColorProperty(property)) {
            this.iterateVarDeps(value, (v) => this.resolveVariableType(v, VAR_TYPE_TEXT_COLOR));
        } else if (property.startsWith('border') || property.startsWith('outline')) {
            this.iterateVarDeps(value, (v) => this.resolveVariableType(v, VAR_TYPE_BORDER_COLOR));
        } else if (property === 'background' || property === 'background-image') {
            this.iterateVarDeps(value, (v) => {
                if (this.isVarType(v, VAR_TYPE_BG_COLOR | VAR_TYPE_BG_IMG)) {
                    return;
                }
                const isBgColor = this.findVarRef(v, (ref) => {
                    return (
                        this.unknownColorVars.has(ref) ||
                        this.isVarType(ref, VAR_TYPE_BG_COLOR | VAR_TYPE_TEXT_COLOR | VAR_TYPE_BORDER_COLOR)
                    );
                }) != null;
                this.iterateVarRefs(v, (ref) => {
                    if (isBgColor) {
                        this.resolveVariableType(ref, VAR_TYPE_BG_COLOR);
                    } else if (!this.unknownBgVars.has(ref)) {
                        this.unknownBgVars.add(ref);
                        this.varsChanged = true;
                    }
                });
            });
        }
    }

    private iterateVarDeps(
        value: string,
        iterator: (varDep: string) => void,
    ) {
        const varDeps = new Set<string>();
        iterateVarDependencies(value, (v) => varDeps.add(v));
        varDeps.forEach((v) => iterator(v));
    }

    private findVarRef(varName: string, iterator: (v: string) => boolean, visited = new Set<string>()): string | null {
        const queue = [varName];
        while (queue.length > 0) {
            const v = queue.pop()!;
            if (visited.has(v)) {
                continue;
            }
            visited.add(v);
            if (iterator(v)) {
                return v;
            }
            const refs = this.varRefs.get(v);
            if (refs) {
                refs.forEach((ref) => queue.push(ref));
            }
        }
        return null;
    }

    private iterateVarRefs(varName: string, iterator: (v: string) => void) {
        this.findVarRef(varName, (ref) => {
            iterator(ref);
            return false;
        });
    }

    setOnRootVariableChange(callback: () => void): void {
        this.onRootVariableDefined = callback;
    }

    getRootVarsText(theme: Theme): string {
        const declarations = new Map<string, string>();
        iterateCSSDeclarations(document.documentElement.style, (property, value) => {
            if (isVariable(property)) {
                if (this.isVarType(property, VAR_TYPE_BG_COLOR)) {
                    declarations.set(wrapBgColorVariableName(property), this.modifyColorVariable(value, VAR_TYPE_BG_COLOR, wrapBgColorVariableName, tryModifyBgColor, theme));
                }
                if (this.isVarType(property, VAR_TYPE_TEXT_COLOR)) {
                    declarations.set(wrapTextColorVariableName(property), this.modifyColorVariable(value, VAR_TYPE_TEXT_COLOR, wrapTextColorVariableName, tryModifyTextColor, theme));
                }
                if (this.isVarType(property, VAR_TYPE_BORDER_COLOR)) {
                    declarations.set(wrapBorderColorVariableName(property), this.modifyColorVariable(value, VAR_TYPE_BORDER_COLOR, wrapBorderColorVariableName, tryModifyBorderColor, theme));
                }
                this.subscribeForVarTypeChange(property, this.onRootVariableDefined);
            }
        });
        const cssLines: string[] = [];
        cssLines.push(':root {');
        for (const [property, value] of declarations) {
            if (/[;{}]/.test(value)) {
                continue;
            }
            cssLines.push(`    ${CSS.escape(property)}: ${value};`);
        }
        cssLines.push('}');
        return cssLines.join('\n');
    }

    putRootVars(styleElement: HTMLStyleElement, theme: Theme): void {
        const cssText = this.getRootVarsText(theme);
        const sheet = styleElement.sheet;
        if (sheet) {
            if (sheet.cssRules.length > 0) {
                sheet.deleteRule(0);
            }
            sheet.insertRule(cssText);
        } else {
            styleElement.textContent = cssText;
        }
    }
}

export const variablesStore = new VariablesStore();

interface Range {
    start: number;
    end: number;
}

interface VariableMatch extends Range {
    value: string;
}

function getVariableRange(input: string, searchStart = 0): Range | null {
    const start = input.indexOf('var(', searchStart);
    if (start >= 0) {
        const range = getParenthesesRange(input, start + 3);
        if (range) {
            return {start, end: range.end};
        }
    }
    return null;
}

function getVariablesMatches(input: string): VariableMatch[] {
    const ranges: VariableMatch[] = [];
    const masked = maskCSSStrings(input);
    if (hasTooManyNestedBrackets(masked)) {
        return ranges;
    }
    let i = 0;
    let range: Range | null;
    while ((range = getVariableRange(masked, i))) {
        const {start, end} = range;
        ranges.push({start, end, value: input.substring(start, end)});
        i = range.end;
    }
    return ranges;
}

function replaceVariablesMatches(
    input: string,
    replacer: (match: string, count: number) => string | null,
    join = (parts: string[]) => parts.join(''),
) {
    const matches = getVariablesMatches(input);
    const matchesCount = matches.length;
    if (matchesCount === 0) {
        return input;
    }

    const inputLength = input.length;
    const replacements = matches.map((m) => replacer(m.value, matches.length));
    const parts: string[] = [];
    parts.push(input.substring(0, matches[0].start));
    for (let i = 0; i < matchesCount; i++) {
        parts.push(replacements[i] ?? '');
        const start = matches[i].end;
        const end = i < matchesCount - 1 ? matches[i + 1].start : inputLength;
        parts.push(input.substring(start, end));
    }
    return join(parts);
}

function getVariableNameAndFallback(match: string) {
    const commaIndex = maskCSSStrings(match).indexOf(',');
    let name: string;
    let fallback: string;
    if (commaIndex >= 0) {
        name = trimCSS(match.substring(4, commaIndex));
        fallback = trimCSS(match.substring(commaIndex + 1, match.length - 1));
    } else {
        name = trimCSS(match.substring(4, match.length - 1));
        fallback = '';
    }
    return {name, fallback};
}

export function replaceCSSVariablesNames(
    value: string,
    nameReplacer: (varName: string) => string,
    fallbackReplacer?: (fallbackValue: string) => string,
    finalFallback?: string,
): string {
    const matchReplacer = (match: string) => {
        const {name, fallback} = getVariableNameAndFallback(match);
        const newName = nameReplacer(name);
        if (!fallback) {
            if (finalFallback) {
                return `var(${newName}, ${finalFallback})`;
            }
            return `var(${newName})`;
        }

        let newFallback: string;
        if (isVarDependant(fallback)) {
            newFallback = replaceCSSVariablesNames(fallback, nameReplacer, fallbackReplacer);
        } else if (fallbackReplacer) {
            newFallback = fallbackReplacer(fallback);
        } else {
            newFallback = fallback;
        }
        return `var(${newName}, ${newFallback})`;
    };

    return replaceVariablesMatches(value, matchReplacer);
}

function getVarFallback(value: string): string {
    return replaceVariablesMatches(value, (match) => {
        const {fallback} = getVariableNameAndFallback(match);
        if (!fallback) {
            return '';
        }
        return isVarDependant(fallback) ? getVarFallback(fallback) : fallback;
    });
}

function iterateVarDependencies(value: string, iterator: (varName: string) => void) {
    replaceCSSVariablesNames(value, (varName) => {
        iterator(varName);
        return varName;
    });
}

function wrapBgColorVariableName(name: string) {
    return `--darkreader-bg${name}`;
}

function wrapTextColorVariableName(name: string) {
    return `--darkreader-text${name}`;
}

function wrapBorderColorVariableName(name: string) {
    return `--darkreader-border${name}`;
}

function wrapBgImgVariableName(name: string) {
    return `--darkreader-bgimg${name}`;
}

function isVariable(property: string) {
    return property.startsWith('--');
}

function isVarDependant(value: string) {
    return value.includes('var(');
}

function isConstructedColorVar(value: string) {
    return (
        value.match(/^\s*(rgb|hsl)a?\(/) ||
        value.match(/^(((\d{1,3})|(var\([\-_A-Za-z0-9]+\))),?\s*?){3}$/)
    );
}

function isFallbackResolved(modified: string) {
    if (modified.startsWith('var(') && modified.endsWith(')')) {
        const hasNestedBrackets = modified.endsWith('))');
        const hasDoubleNestedBrackets = modified.endsWith(')))');
        const lastOpenBracketIndex = hasNestedBrackets ? modified.lastIndexOf('(') : -1;
        const firstOpenBracketIndex = hasDoubleNestedBrackets ? modified.lastIndexOf('(', lastOpenBracketIndex - 1) : lastOpenBracketIndex;

        const commaIndex = modified.lastIndexOf(',', hasNestedBrackets ? firstOpenBracketIndex : modified.length);
        if (commaIndex < 0 || modified[commaIndex + 1] !== ' ') {
            return false;
        }

        const fallback = modified.slice(commaIndex + 2, modified.length - 1);
        if (hasNestedBrackets) {
            return (
                fallback.startsWith('rgb(') ||
                fallback.startsWith('rgba(') ||
                fallback.startsWith('hsl(') ||
                fallback.startsWith('hsla(') ||
                fallback.startsWith('var(--darkreader-bg--') ||
                fallback.startsWith('var(--darkreader-background-') ||
                (hasDoubleNestedBrackets && fallback.includes('var(--darkreader-background-'))
            );
        }
        return fallback.match(/^(#[0-9a-f]+)|([a-z]+)$/i);
    }

    return false;
}

const textColorProps = [
    'color',
    'caret-color',
    '-webkit-text-fill-color',
    'fill',
    'stroke',
];

function isTextColorProperty(property: string) {
    return textColorProps.includes(property);
}

function parseRawColorValue(input: string) {
    const v = getRGBValues(input);
    if (v) {
        const color = v[3] < 1 ?
            `rgb(${v[0]} ${v[1]} ${v[2]} / ${v[3]})` :
            `rgb(${v[0]} ${v[1]} ${v[2]})`;
        return {isRaw: true, color};
    }
    return {isRaw: false, color: input};
}

function handleRawColorValue(
    input: string,
    theme: Theme,
    modifyFunction: (rgb: RGBA, theme: Theme, useRegisteredVarColor?: boolean) => string,
) {
    const {isRaw, color} = parseRawColorValue(input);

    const rgb = parseColorWithCache(color);
    if (rgb) {
        const outputColor = modifyFunction(rgb, theme, !isRaw);

        // If it's raw, we need to convert it back to the "raw" format.
        if (isRaw) {
            // This should technically never fail(returning an empty string),
            // but just to be safe, we will return outputColor.
            const outputInRGB = parseColorWithCache(outputColor);
            return (
                outputInRGB ? (
                    Number.isNaN(outputInRGB.a) || outputInRGB.a === 1 ?
                        `${outputInRGB.r}, ${outputInRGB.g}, ${outputInRGB.b}` :
                        `${outputInRGB.r}, ${outputInRGB.g}, ${outputInRGB.b}, ${outputInRGB.a}`
                ) : outputColor
            );
        }
        return outputColor;
    }
    return color;
}

function tryModifyBgColor(color: string, theme: Theme) {
    return handleRawColorValue(color, theme, modifyBackgroundColor);
}

function tryModifyTextColor(color: string, theme: Theme) {
    return handleRawColorValue(color, theme, modifyForegroundColor);
}

function tryModifyBorderColor(color: string, theme: Theme) {
    return handleRawColorValue(color, theme, modifyBorderColor);
}

const MAX_VARIABLE_SUBSTITUTIONS = 100000;
const MAX_VARIABLE_DEPTH = 1000;

function removeComments(value: string) {
    return value.includes('/*') ? removeCSSComments(value) : value;
}

function insertVarValues(source: string, varValues: Map<string, string>, stack = new Set<string>(), cache = new Map<string, string | null>(), depth = 0) {
    if (depth > MAX_VARIABLE_DEPTH) {
        return null;
    }
    let containsUnresolvedVar = false;
    let insertedLength = 0;
    const matchReplacer = (match: string) => {
        const {name, fallback} = getVariableNameAndFallback(match);
        const varValue = varValues.get(name);
        let inserted: string | null = null;
        if (varValue) {
            if (cache.has(name)) {
                inserted = cache.get(name)!;
            } else if (!stack.has(name)) {
                stack.add(name);
                if (isVarDependant(varValue)) {
                    inserted = insertVarValues(varValue, varValues, stack, cache, depth + 1);
                } else {
                    inserted = removeComments(varValue);
                }
                stack.delete(name);
                cache.set(name, inserted);
            }
        } else if (fallback) {
            if (isVarDependant(fallback)) {
                inserted = insertVarValues(fallback, varValues, stack, cache, depth + 1);
            } else {
                inserted = fallback;
            }
        }
        if (!inserted) {
            containsUnresolvedVar = true;
            return null;
        }
        insertedLength += inserted.length;
        if (insertedLength > MAX_VARIABLE_SUBSTITUTIONS) {
            containsUnresolvedVar = true;
            return null;
        }
        return inserted;
    };

    const replaced = replaceVariablesMatches(removeComments(source), matchReplacer, joinCSSTokens);
    if (containsUnresolvedVar || isVarDependant(replaced) || replaced.length > MAX_VARIABLE_SUBSTITUTIONS) {
        return null;
    }
    return replaced;
}
