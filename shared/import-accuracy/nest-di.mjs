#!/usr/bin/env node
/**
 * What code-map sees of a NestJS repo: the module edges of every TypeScript file, and the classes the
 * container hands to every injection point. The truth comes from nest-oracle.mjs.
 *
 *   npm ci --ignore-scripts   (in this folder and in plugins/code-map, once)
 *   node shared/import-accuracy/nest-di.mjs [--repo NAME] [--details FILE]
 */
import { runDiMeasure } from './di-measure.mjs';
import { nestBroken, nestEdges, nestInjections, nestProgram } from './nest-oracle.mjs';

const isTest = (f) => /[.-](spec|test|e2e-spec|mock)\.[cm]?tsx?$|(^|\/)(tests?|__tests__|__mocks__|e2e)\//.test(f);
const differs = (p) => p.impls.length !== p.anywhere.length;

await runDiMeasure({
  'nestjs-boilerplate': { url: 'https://github.com/brocoders/nestjs-boilerplate.git', commit: '9620f159eefe38f47747d02ab162852367c5472c' },
  'domain-driven-hexagon': { url: 'https://github.com/Sairyss/domain-driven-hexagon.git', commit: '5c2d15a7e2d69e83dfddf28468ee9f30e02c30de' },
  docmost: { url: 'https://github.com/docmost/docmost.git', commit: 'b2157aeb82430f4ebc21abcef5cf147b97b945d0' },
  'typescript-clean-architecture': { url: 'https://github.com/pvarentsov/typescript-clean-architecture.git', commit: '5c29c39e402c67105ca66ec4dd2a4cf84b285e39' },
  teable: { url: 'https://github.com/teableio/teable.git', commit: 'bb28f8e767ddda75fe4a8a2e8170a94bcfc61b30' },
  amplication: { url: 'https://github.com/amplication/amplication.git', commit: '7656495d27f0dceff89657590c3f14149e45c7a6' },
}, {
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
