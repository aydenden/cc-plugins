#!/usr/bin/env node
/**
 * What code-map sees of a Spring repo: the type references of every Java file, split by how the name
 * gets there, and the classes behind every injection point. The truth comes from java-oracle.mjs.
 *
 *   node shared/import-accuracy/spring-di.mjs [--repo NAME] [--details FILE] [--check | --update] [--no-fetch]
 */
import { runDiMeasure } from './di-measure.mjs';
import { javaEdges, javaIndex, readJava, springInjections } from './java-oracle.mjs';

const isTest = (f) => /(^|\/)src\/(test|testFixtures|integrationTest)\//.test(f);

await runDiMeasure('spring', {
  grammar: 'java', reads: (f) => f.endsWith('.java'), isTest, read: readJava,
  answer: (read) => { const index = javaIndex(read); return { edges: javaEdges(index), points: springInjections(index, { skip: isTest }) }; },
});
