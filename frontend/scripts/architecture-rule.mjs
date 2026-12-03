import path from 'node:path';
import ts from 'typescript';

const allowedLayers = {
  model: ['model'],
  infrastructure: ['infrastructure', 'model'],
  application: ['application', 'infrastructure', 'model'],
  ui: ['ui', 'application', 'model'],
};
const browserObjects = new Set(['window', 'globalThis', 'self']);
const modelGlobals = new Set(['window', 'document', 'localStorage', 'sessionStorage', 'navigator', 'globalThis', 'self']);
const timers = new Set(['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame']);
const effects = new Set(['useEffect', 'useLayoutEffect', 'useInsertionEffect']);
const compilerOptions = { moduleResolution: ts.ModuleResolutionKind.Bundler, allowJs: true };
const resolveCache = ts.createModuleResolutionCache(process.cwd(), (file) => file, compilerOptions);
const literal = (node) => node?.type === 'Literal' && typeof node.value === 'string' ? node.value : undefined;
const memberName = (node) => node.computed ? literal(node.property) : node.property.name;

export default {
  meta: {
    schema: [],
    messages: {
      layer: 'Use an allowed dependency layer. Route UI requests through application entry points and share pure contracts through model.',
      privateFeature: 'Import this feature through its public entry point.',
      modelFramework: 'Pass pure values from application or UI into model.',
      modelBrowser: 'Read browser state in infrastructure or UI and pass pure values into model.',
      http: 'Use infrastructure/api/http.ts through an application entry point.',
      timer: 'Use the existing lifecycle hook or centralize scheduling and cleanup in infrastructure/runtime.',
      effect: 'Use a feature hook, event handler, or derived state. Place reusable lifecycle adapters in application/runtime.',
      comment: 'Express behavior in names and tests. Record architectural rationale in ARCHITECTURE.md.',
      suppression: 'Fix the lint or type error. Existing architecture findings are tracked in the baseline.',
    },
  },
  create(context) {
    const source = context.sourceCode;
    const file = context.physicalFilename;
    const relative = path.relative(context.cwd, file).split(path.sep).join('/');
    const layer = relative.split('/')[1];
    const report = (node, messageId) => context.report({ node, messageId });
    const feature = (value) => /^(.+?\/features\/[^/]+)\//.exec(value)?.[1];

    function dependency(node) {
      const specifier = literal(node);
      if (!specifier) return;
      if (layer === 'model' && /^(?:react(?:-dom)?|@tanstack\/react-query)(?:\/|$)/.test(specifier)) {
        report(node, 'modelFramework');
      }
      const resolved = ts.resolveModuleName(specifier, file, compilerOptions, ts.sys, resolveCache).resolvedModule;
      if (resolved?.isExternalLibraryImport || (!resolved && !specifier.startsWith('.'))) return;
      const target = path.relative(context.cwd, resolved?.resolvedFileName ?? path.resolve(path.dirname(file), specifier))
        .split(path.sep).join('/');
      const targetLayer = target.split('/')[1];
      const testTarget = /^src\/test\/|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(target);
      if (!target.startsWith('src/') || testTarget || (allowedLayers[layer] && !allowedLayers[layer].includes(targetLayer))) {
        report(node, 'layer');
      }
      if (/(?:^|\/)features\/[^/]+\/internal\//.test(target) && feature(target) !== feature(relative)) {
        report(node, 'privateFeature');
      }
    }

    function browserAPI(node, name) {
      if (timers.has(name) && !relative.startsWith('src/infrastructure/runtime/')) report(node, 'timer');
      if (name === 'fetch' && relative !== 'src/infrastructure/api/http.ts') report(node, 'http');
    }

    return {
      ImportDeclaration: (node) => dependency(node.source),
      ExportNamedDeclaration: (node) => dependency(node.source),
      ExportAllDeclaration: (node) => dependency(node.source),
      ImportExpression: (node) => dependency(node.source),
      TSImportType: (node) => dependency(node.source),
      TSExternalModuleReference: (node) => dependency(node.expression),
      'Program:exit'(program) {
        for (const comment of source.getAllComments()) {
          const directive = /(?:eslint-(?:disable|enable|env)|^\s*eslint\b|@ts-(?:ignore|expect-error|nocheck))/.test(comment.value);
          report(comment, directive ? 'suppression' : 'comment');
        }
        for (const { identifier } of source.scopeManager.globalScope.through) {
          const { name, parent } = identifier;
          if (layer === 'model' && modelGlobals.has(name)) report(identifier, 'modelBrowser');
          browserAPI(identifier, name);
          if (name === 'require' && parent.type === 'CallExpression' && parent.callee === identifier) {
            dependency(parent.arguments[0]);
          }
          if (browserObjects.has(name) && parent.type === 'MemberExpression' && parent.object === identifier) {
            browserAPI(parent, memberName(parent));
          }
        }
        if (relative.startsWith('src/application/runtime/')) return;
        for (const node of program.body) {
          if (node.type !== 'ImportDeclaration' || node.source.value !== 'react') continue;
          for (const variable of source.getDeclaredVariables(node)) {
            const { node: specifier } = variable.defs[0];
            for (const { identifier } of variable.references) {
              const parent = identifier.parent;
              const namedEffect = specifier.type === 'ImportSpecifier' && effects.has(specifier.imported.name ?? specifier.imported.value);
              const memberEffect = specifier.type !== 'ImportSpecifier' && parent.type === 'MemberExpression'
                && parent.object === identifier && effects.has(memberName(parent));
              if (namedEffect || memberEffect) report(memberEffect ? parent : identifier, 'effect');
            }
          }
        }
      },
    };
  },
};
