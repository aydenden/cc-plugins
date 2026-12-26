#!/usr/bin/env node
/**
 * What code-map sees of a NestJS repo: the module edges of every TypeScript file, and the classes the
 * container hands to every injection point. The truth comes from nest-oracle.mjs.
 *
 *   npm ci --ignore-scripts   (in this folder and in plugins/code-map, once)
 *   node shared/import-accuracy/nest-di.mjs [--repo NAME] [--details FILE] [--check | --update] [--no-fetch]
 */
import { runDiMeasure } from './di-measure.mjs';

const { nestBroken, nestEdges, nestInjections, nestProgram } = await import('./nest-oracle.mjs').catch((e) => {
  if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e;
  console.error('typescript is missing: run (cd shared/import-accuracy && npm ci --ignore-scripts)');
  process.exit(2);
});

const isTest = (f) => /[.-](spec|test|e2e-spec|mock)\.[cm]?tsx?$|(^|\/)(tests?|__tests__|__mocks__|e2e)\//.test(f);
const differs = (p) => p.impls.length !== p.anywhere.length;

await runDiMeasure('nest', {
  reads: (f) => /\.[cm]?tsx?$/.test(f), isTest,
  answer: (_, files, text, { root, sources }) => {
    const index = nestProgram(root, files, sources);
    const { points, forms } = nestInjections(index, { skip: isTest });
    const count = (test) => points.filter(test).length;
    const typed = points.filter((p) => ['one', 'many'].includes(p.class) && p.type);
    const same = (p) => p.impls.length === p.subtypes.length && p.impls.every((i) => p.subtypes.includes(i));
    return { broken: nestBroken(index), ...nestEdges(index), points, extra: {
      ...forms,
      'points by class token': count((p) => p.token === 'class'), 'points by symbol token': count((p) => p.token === 'symbol'),
      'points by string token': count((p) => p.token === 'string'), 'points by library token': count((p) => p.token === 'library'),
      'answered from the modules in sight': count((p) => p.scoped), 'answered only by looking everywhere': count((p) => !p.scoped && p.impls.length),
      'class behind the token in the file of the type asked for': count((p) => ['one', 'many'].includes(p.class) && p.impls.every((i) => i === p.type)),
      'one or many, with a repo type written': typed.length, 'of those the same by implements alone': typed.filter(same).length,
      'optional, nothing registered': count((p) => p.optional && p.class === 'none'), 'more classes when modules are ignored': count(differs),
    } };
  },
});
