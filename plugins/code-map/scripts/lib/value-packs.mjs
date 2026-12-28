/**
 * What calls of state libraries make — library knowledge as data, one row per function. values.mjs
 * follows an expression to such a call and reads the key out of its row; point-packs.mjs says where keys
 * are used.
 *
 * A row:
 * - `call` the function, as its package names it; `package#name` for a name others have as well, which is
 *   taken only where it is imported from there
 * - `type` the type of the action it makes, a template: `$0` its first argument, `$member` the name the
 *   action is reached by, any other `$name` that option. With `$member` it makes several, one per member
 * - `under` the member that holds the actions (`slice.actions`)
 * - `each` the option whose entries `$member` stands for, where a member is spelled from the words of its
 *   entry: `loadTodos` for `Load Todos`. The case is not compared, for NgRx changed it in version 15
 * - `members` actions of their own under each action, `type/member`
 * - `gives` the function it makes, by the `call` of another row
 * - `is` what it makes when that is no action: `argument` its first argument as it is, `queryKeys` the keys of a
 *   query key factory, which values.mjs puts together
 */

export const VALUE_FIELDS = ['call', 'type', 'under', 'each', 'members', 'gives', 'is'];

/** Where an object of options, given whole to a hook or a client, says its key. */
export const OPTIONS_KEY = 'queryKey';

const THUNK = ['pending', 'fulfilled', 'rejected'];

export const VALUE_ROWS = [
  // --- Redux Toolkit; NgRx has a createAction as well ---
  { call: 'createAction', type: '$0' },
  { call: 'createAsyncThunk', type: '$0', members: THUNK },
  { call: 'createAsyncThunk.withTypes', gives: 'createAsyncThunk' },
  // a reducer of a slice may be a thunk
  { call: 'createSlice', type: '$name/$member', under: 'actions', members: THUNK },
  { call: 'buildCreateSlice', gives: 'createSlice' },

  // --- NgRx ---
  { call: 'createActionGroup', type: '[$source] $member', each: 'events' },
  { call: 'eventGroup', type: '[$source] $member' },
  { call: '@ngrx/signals/events#event', type: '$0' },

  // --- TanStack Query ---
  { call: 'queryOptions', is: 'argument' },
  { call: 'infiniteQueryOptions', is: 'argument' },
  { call: 'createQueryKeys', is: 'queryKeys' },
];
