import { EmptyFileSystem, inject } from 'langium';
import {
  createDefaultModule,
  createDefaultSharedModule,
  type LangiumServices,
} from 'langium/lsp';
import {
  NuSMVGeneratedModule,
  NuSMVGeneratedSharedModule,
} from './generated/module.js';
import { NuSMVCompletionProvider } from './nusmv-completion.js';
import { NuSMVScopeComputation, NuSMVScopeProvider } from './nusmv-scope.js';
import { registerValidationChecks } from './nusmv-validator.js';

export type NuSMVServices = LangiumServices;

export function createCompletionServices() {
  const shared = inject(
    createDefaultSharedModule(EmptyFileSystem),
    NuSMVGeneratedSharedModule,
  );
  const language = inject(
    createDefaultModule({ shared }),
    NuSMVGeneratedModule,
    {
      references: {
        ScopeComputation: (services) => new NuSMVScopeComputation(services),
        ScopeProvider: (services) => new NuSMVScopeProvider(services),
      },
      lsp: {
        CompletionProvider: (services) => new NuSMVCompletionProvider(services),
      },
    },
  );
  shared.ServiceRegistry.register(language);
  registerValidationChecks(language);
  return language;
}
