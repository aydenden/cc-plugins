/**
 * Where the extractor knowingly differs from link-forms.mjs, each difference with its reason and the
 * planned work that removes it.
 *
 * The test asserts the difference is exactly the one listed, so a fixed form fails until its entry is
 * shortened or removed, and a new miss fails until it is fixed.
 * - `missing`, `extra` links and unresolved points expected and not made, made and not expected
 * - `vanished` sites that ended in neither, with no reason given
 * - `ticket` one of TICKETS, or null where no planned work covers the form
 */

export const TICKETS = {
};

/** @type {Record<string, {missing?: string[], extra?: string[], vanished?: string[], why: string, ticket: string|null}>} */
export const FORM_GAPS = {
  'fast-endpoints': {
    missing: ['call.ts:1 -> GetUser.cs:4 http GET /api/users/:param fact'],
    vanished: ['GetUser.cs:4 http', 'call.ts:1 http'],
    why: 'FastEndpoints is no row of point-packs.mjs, and no design step names it',
    ticket: null,
  },
};
