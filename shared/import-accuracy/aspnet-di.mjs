#!/usr/bin/env node
/**
 * What code-map sees of an ASP.NET repo: the type references of every C# file, split by how the name
 * gets there, and the classes registered for every injection point. The truth comes from
 * csharp-oracle.mjs.
 *
 *   node shared/import-accuracy/aspnet-di.mjs [--repo NAME] [--details FILE]
 */
import { aspnetInjections, csharpEdges, csharpIndex, readCSharp, readProjects, startupCalls } from './csharp-oracle.mjs';
import { runDiMeasure } from './di-measure.mjs';

const isTest = (f) => /(^|\/)[^/]*tests?[^/]*\//i.test(f);

await runDiMeasure({
  CleanArchitecture: { url: 'https://github.com/ardalis/CleanArchitecture.git', commit: '871e44bb1733ccd087d1ae4d825d1894ab326b09' },
  eShop: { url: 'https://github.com/dotnet/eShop.git', commit: 'f75cb1d7f56b6a65dbe0eb578a3e8317a542d6bd' },
  jellyfin: { url: 'https://github.com/jellyfin/jellyfin.git', commit: 'ffe846719ecd80449edb51ad0aaf67dbea139534' },
}, {
  grammar: 'c_sharp', reads: (f) => f.endsWith('.cs'), isTest, read: readCSharp,
  answer: (read, files, text) => {
    const index = csharpIndex(read, readProjects(files, text));
    const { edges, unsure } = csharpEdges(index);
    const { points, forms } = aspnetInjections(index, { skip: isTest });
    const calls = startupCalls(index);
    return { edges, unsure, points, extra: {
      ...forms, 'files joined by a startup extension method': calls.length, 'of those not by a type name': calls.filter((c) => !edges.get(c.from).has(c.to)).length,
      'config points': points.filter((p) => p.class === 'config').length, 'of those with one class under the type': points.filter((p) => p.class === 'config' && p.subtypes.length === 1).length,
    } };
  },
});
