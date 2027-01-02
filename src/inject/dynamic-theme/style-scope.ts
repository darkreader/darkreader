const sheetsScopes = new WeakMap<CSSStyleSheet, Document | ShadowRoot>();

export function getSheetScope(sheet: CSSStyleSheet): Document | ShadowRoot | null {
    if (!sheet.ownerNode) {
        return null;
    }
    if (sheetsScopes.has(sheet)) {
        return sheetsScopes.get(sheet)!;
    }
    let node: Node | null = sheet.ownerNode;
    while (node) {
        if (node instanceof ShadowRoot || node instanceof Document) {
            sheetsScopes.set(sheet, node);
            return node;
        }
        node = node.parentNode;
    }
    return null;
}

export type StyleSource = Document | ShadowRoot | CSSStyleSheet;

const copiedSheetsOwners = new WeakMap<CSSStyleSheet, Node>();

export function defineCopiedSheetOwner(sheet: CSSStyleSheet, owner: Node): void {
    copiedSheetsOwners.set(sheet, owner);
}

const adoptedSheetsRoots = new WeakMap<CSSStyleSheet, Set<Document | ShadowRoot>>();

export function addAdoptedSheetRoot(sheet: CSSStyleSheet, root: Document | ShadowRoot): void {
    let roots = adoptedSheetsRoots.get(sheet);
    if (!roots) {
        roots = new Set();
        adoptedSheetsRoots.set(sheet, roots);
    }
    roots.add(root);
}

export function removeAdoptedSheetRoot(sheet: CSSStyleSheet, root: Document | ShadowRoot): void {
    adoptedSheetsRoots.get(sheet)?.delete(root);
}

export function getRuleRoots(rule: CSSRule): Set<Document | ShadowRoot> {
    const source = getRuleSource(rule);
    if (source instanceof Document || source instanceof ShadowRoot) {
        return new Set([source]);
    }
    return (source && adoptedSheetsRoots.get(source)) ?? new Set();
}

export function getRuleSource(rule: CSSRule): StyleSource | null {
    let sheet = rule.parentStyleSheet;
    while (sheet?.ownerRule?.parentStyleSheet) {
        sheet = sheet.ownerRule.parentStyleSheet;
    }
    if (!sheet) {
        return null;
    }
    const owner = sheet.ownerNode ?? copiedSheetsOwners.get(sheet);
    if (!owner) {
        return sheet;
    }
    const root = owner.getRootNode();
    return root instanceof Document || root instanceof ShadowRoot ? root : null;
}
