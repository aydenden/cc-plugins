# CLAUDE.md

Only what is true *here*. General plugin knowledge belongs to the `plugin-dev`
skills — restating it just creates a copy that drifts.

`.claude-plugin/marketplace.json` is the authoritative list of what exists.

## Invariants

**1. npm 의존성은 Claude Code 자동 설치로만 들인다.** 플러그인 루트의 `package.json` +
`package-lock.json`(v3)은 설치·업데이트 때 `--ignore-scripts` 로 깔린다. 새 라이브러리는 먼저 묻는다.
- postinstall 이 필요한 패키지는 쓸 수 없다. 순수 JS, 동봉 wasm, `optionalDependencies` 바이너리만 쓴다.
- 버전은 정확히 고정한다. git·file 의존과 `overrides` 는 금지한다. 어기면 설치가 조용히 빠지므로 테스트로 지킨다.
- 설치가 없을 수 있다. 라이브러리는 어댑터에서만 import 하고, 없으면 의존 없는 경로로 내려간다.

Scripts are `.mjs` or bash. One approved exception: `llm-wiki/scripts/surya-guard/sitecustomize.py`
runs inside marker's own Python (the loop it stops can only be fixed where the request
is built) and adds no package. It is not a precedent — ask before adding another.

**2. A version lives in two places; bump both.** `plugin.json` and `marketplace.json`.
No README carries one — not the root table, not the plugin's own title. Every extra copy
drifted: the root README once sat at v0.6.0 against a v0.28.0 plugin.

**3. No `agents/` directory.** Research prompts live in commands, procedures in
skills. Ask before adding the first subagent.

**4. A description is written in four places.** `plugin.json`, `marketplace.json`,
the plugin's `README.md` carry the same short description — what it does and what it
needs, since detail belongs in the README body; its row in the root `README.md` table
carries a one-line summary of it. When a feature goes, check all four — discarded
features have survived in descriptions more than once (Orama, hermes, OpenCode).

## Source of truth

Each plugin's README declares its own. These two no search of this repo will reveal:

| What | Where |
|---|---|
| Vault schema — frontmatter, tags, page criteria | `SCHEMA.md` at the vault root, outside this repo. Edit it there, not in plugin docs |
| Domain review axes (wf) | git ref `refs/wf/axes`, cached at `~/.cache/wf/axis-store`. Not a branch; a plain clone skips it |

Before defining a term or constant, find its owner. If there is none, propose a home
rather than defining it inline.

## Tests

의존성이 있는 플러그인은 그 폴더에서 `npm ci --ignore-scripts` 를 먼저 한다. 로컬에서는 자동 설치가 돌지 않는다.

import 정확도 테스트는 공개 저장소를 받아 둔 채로 돈다. 처음 한 번 아래를 실행한다. 없으면 건너뛰지 않고 실패한다.
Go 저장소의 정답은 `go list` 로 내므로 `go` 도 PATH 에 있어야 한다.

```bash
(cd shared/import-accuracy && npm ci --ignore-scripts)
node shared/import-accuracy/import-accuracy.mjs   # ~/.cache/code-map-accuracy 에 약 300MB
node shared/import-accuracy/nest-di.mjs           # 같은 곳에 약 220MB 를 더한다
```

추출 결과가 달라지면 이 테스트가 파일 이름을 대며 실패한다. 의도한 변화면 `--update` 로 `baseline.json` 을
다시 쓰고, 새 항목마다 받아들이는 이유를 적는다. DI 프레임워크 저장소의 기준은 `di-baseline.json` 이다.

작업 중에는 바뀐 플러그인의 테스트만 돌리고, push 전에 전부를 한 번 돌린다.

```bash
node shared/run-tests.mjs            # main 이후 바뀐 플러그인. --since HEAD 는 커밋 전 변경만
node shared/run-tests.mjs code-map   # 이름을 댄 플러그인. 저장소 도구는 repo
node shared/run-tests.mjs --all      # 전부. push 전에 반드시
```

첫 줄에 돌린 영역과 돌리지 않은 영역을 적는다. `shared/test` 의 새 파일이 저장소 도구의 것이면
`run-tests.mjs` 의 `REPO_TESTS` 에 적는다. 적지 않으면 code-map 의 것으로 친다.

Decision logic never touches the filesystem; I/O lives in an adapter so pure
functions can be stubbed. Keep that split.

## Code two plugins share

A plugin is copied into the cache alone, so it cannot reach a file outside its own
folder. The original lives in `shared/`; `node shared/sync.mjs` writes a copy into each
plugin listed in its `MANIFEST`, and a test fails when a copy differs. Edit the original,
run the sync, commit both. Symlinks are the documented alternative and are not used:
git on Windows may check one out as a text file.

`shared/leak-guard/` is repo tooling, not plugin code; it is in no `MANIFEST`.

## Nothing from the day job

This repository is public and personal. Work-side identifiers — employer and product
names, work repo or folder names, ticket IDs, internal hosts, the work email — stay out
of code, fixtures, and commit messages. A value captured from a real run goes in under a
plainly made-up name (`wumpus`, `glorp`) — not a short or real-sounding word, which may
collide with a term from those projects.

`shared/leak-guard/` enforces this at commit and push: the Claude Code hook in
`.claude/settings.json` applies on its own; git hooks need `git config core.hooksPath
.githooks` once per clone. Where beads has set `core.hooksPath` to `.beads/hooks`, leave it
and call `.githooks/{pre-commit,commit-msg,pre-push}` from the same-named files there,
outside the beads markers (`pre-push` must pass stdin on). It holds no word list. The names are derived at run time
from this machine (sibling folders that commit under a non-personal identity, the
global git email, `.git/info/leak-words`), so never write the real names into this
repo, its tests, or this file. `node shared/leak-guard/leak-guard.mjs explain` shows
what it derived; personal identities live in `shared/leak-guard/policy.json`.

## Adding a plugin

`/plugin-dev:create-plugin` scaffolds and validates; `skill-creator` writes skills.
What they don't know:

1. Register in `marketplace.json` with `source: "./plugins/{name}"` — create-plugin
   assumes a standalone plugin.
2. Add a row to the table in the root `README.md` (in `~합니다`): what it does, when to
   use it, and what it needs beyond `node`. That row is all the root says about a plugin.
   What to do first, options, design judgments ("왜 이렇게 만들었나요") and everything
   else go in the plugin's own `README.md`, so the root stays a map of the marketplace
   rather than a second copy of each plugin's docs.
3. Match the version in `plugin.json` and `marketplace.json`.

Use `commands/` only for direct human invocation with arguments
(`/llm-wiki:capture <url>`); skills for everything else.

## Issues stay on this machine

bd is local-only here: no Dolt remote is configured, and none should be added. This
repository is public, and `bd dolt push` once published the issue database to it as
`refs/dolt/data`. Do not run `bd dolt push` or `bd dolt remote add`.
