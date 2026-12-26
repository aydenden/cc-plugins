#!/usr/bin/env node
/**
 * What code-map sees of a Spring repo: the type references of every Java file, split by how the name
 * gets there, and the classes behind every injection point. The truth comes from java-oracle.mjs.
 *
 *   node shared/import-accuracy/spring-di.mjs [--repo NAME] [--details FILE]
 */
import { runDiMeasure } from './di-measure.mjs';
import { javaEdges, javaIndex, readJava, springInjections } from './java-oracle.mjs';

const isTest = (f) => /(^|\/)src\/(test|testFixtures|integrationTest)\//.test(f);

await runDiMeasure({
  'spring-petclinic': { url: 'https://github.com/spring-projects/spring-petclinic.git', commit: '3be767b4d6ebde5e331302c546d31a3e6884737c' },
  mall: { url: 'https://github.com/macrozheng/mall.git', commit: 'dcaa93b3150352e5044708d7211b5bed0af4509f' },
  halo: { url: 'https://github.com/halo-dev/halo.git', commit: 'fa2493a8eb2808a69d678b67101bd1fc1d8fd7b5' },
}, {
  grammar: 'java', reads: (f) => f.endsWith('.java'), isTest, read: readJava,
  answer: (read) => { const index = javaIndex(read); return { edges: javaEdges(index), points: springInjections(index, { skip: isTest }) }; },
});
