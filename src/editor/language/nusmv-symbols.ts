import { AstUtils } from 'langium';
import {
    ConstantSymbol,
    DefineBody,
    EnumValue,
    FormalParameter,
    isArrayType,
    isEnumType,
    isModule,
    isIsaDeclaration,
    Module,
    NuSmvModel,
    VarBody
} from './generated/ast.js';

export type NuSMVSymbol = Module | VarBody | FormalParameter | DefineBody | ConstantSymbol | EnumValue;

export function hasSymbolName<T extends NuSMVSymbol>(symbol: T | undefined): symbol is T {
    return typeof symbol?.name === 'string' && symbol.name.length > 0;
}

export function findContainingModule(node: object): Module | undefined {
    return AstUtils.getContainerOfType(node as never, isModule);
}

export function collectModuleSymbols(module: Module): NuSMVSymbol[] {
    const symbols: NuSMVSymbol[] = [];
    if (hasSymbolName(module)) {
        symbols.push(module);
    }
    symbols.push(...module.params.filter(hasSymbolName));
    for (const element of module.elements) {
        if ('vars' in element && Array.isArray(element.vars)) {
            symbols.push(...element.vars.filter(hasSymbolName));
            for (const variable of element.vars) {
                symbols.push(...collectEnumValues(variable));
            }
        }
        if ('defineBodies' in element && Array.isArray(element.defineBodies)) {
            symbols.push(...element.defineBodies.filter(hasSymbolName));
        }
        if ('constants' in element && Array.isArray(element.constants)) {
            symbols.push(...element.constants.filter(hasSymbolName));
        }
    }
    return symbols;
}

export function collectModuleScope(module: Module): Exclude<NuSMVSymbol, Module>[] {
    const symbols: Exclude<NuSMVSymbol, Module>[] = [];
    const visited = new Set<Module>();
    function visit(owner: Module) {
        if (visited.has(owner)) return;
        visited.add(owner);
        for (const symbol of collectModuleSymbols(owner)) {
            if (!isModule(symbol)) symbols.push(symbol);
        }
        for (const element of owner.elements) {
            if (!isIsaDeclaration(element)) continue;
            const base = collectDeclaredModules(owner).find(candidate => candidate.name === element.id);
            if (base) visit(base);
        }
    }
    visit(module);
    return symbols;
}

export function collectVisibleModuleSymbols(module: Module): Exclude<NuSMVSymbol, Module>[] {
    const symbols = new Map<string, Exclude<NuSMVSymbol, Module>>();
    for (const symbol of collectModuleScope(module)) {
        if (!symbols.has(symbol.name)) symbols.set(symbol.name, symbol);
    }
    return [...symbols.values()];
}

export function collectDeclaredModules(node: object): Module[] {
    const root = AstUtils.getContainerOfType(node as never, (item): item is NuSmvModel => (item as NuSmvModel | undefined)?.$type === 'NuSmvModel')
        ?? ((node as NuSmvModel | undefined)?.$type === 'NuSmvModel' ? node as NuSmvModel : undefined);
    return root?.modules.filter(hasSymbolName) ?? [];
}

function collectEnumValues(variable: VarBody): EnumValue[] {
    let type = variable.type;
    while (isArrayType(type)) type = type.type;
    return isEnumType(type) ? type.values.filter(hasSymbolName) : [];
}
