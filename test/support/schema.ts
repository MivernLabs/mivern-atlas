import { join, dirname } from 'node:path'
import { mkdirSync, writeFileSync, symlinkSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { directory } from './homes.ts'
import { commandStderr } from './command-stderr.ts'
import { childEnvironment } from './child-environment.ts'

export const cli = join(import.meta.dir, '../../src/main.ts')

export const root = process.getuid?.() === 0

// Files written by main (27b74bd) for a home given as links/deeper/h, which
// links to real/h. The commands ran from links/deeper/x:
//   atlas init; atlas source add personal ./catalog;
//   atlas add personal/habits; atlas skill add personal/notes@1.0.0 --host codex
// main read the guidance source from the written home (links/deeper/x/catalog)
// and the skill's catalog from the resolved home (real/x/catalog).
export const main = {
  neither: `{
  "schema": 1,
  "packs": {},
  "sources": {
    "personal": "../x/catalog"
  }
}
`,
  guidance: `{
  "schema": 1,
  "sources": {
    "personal": "../x/catalog"
  },
  "packs": {
    "personal/habits": {
      "version": "1.0.0",
      "sha256": "524d59da2aa99a51c17ca26a015036652f6f66f316690f123e2fc7b1bf1b7d01"
    }
  }
}
`,
  skills: `{
  "schema": 1,
  "skills": {
    "notes-check": {
      "request": "personal/notes@1.0.0",
      "hosts": [
        "codex"
      ],
      "fixedHosts": true
    }
  }
}
`,
  skillLock: `{
  "schema": 1,
  "skills": {
    "notes-check": {
      "source": "catalog:../x/catalog:notes/skills/notes-check",
      "revision": "1.0.0",
      "sha256": "3084326f9ababd69958e37e13384744a68cb27773402e1bc5bb71e113e797877",
      "cache": "7faa7e504e48db33406304af2f667cca4498b33483fa58b0fb43fc28633283a1",
      "selection": "f5361e3855036da0f23e8c0f4c89a0ae1f9dc12e51136e2243db445427aaf674"
    }
  }
}
`,
  // The same commands with the link on the parent folder: links -> real, home links/h.
  parent: `{
  "schema": 1,
  "sources": {
    "personal": "../../real/x/catalog"
  },
  "packs": {
    "personal/habits": {
      "version": "1.0.0",
      "sha256": "524d59da2aa99a51c17ca26a015036652f6f66f316690f123e2fc7b1bf1b7d01"
    }
  }
}
`,
}

export function put(path: string, value: string) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, value)
}

// The folders main used for the fixtures above.
export function layout(files: { manifest: string; skills?: boolean }) {
  const base = directory('atlas-schema-')
  const real = join(base, 'real/h')
  const link = join(base, 'links/deeper/h')
  mkdirSync(join(real, '.codex'), { recursive: true })
  mkdirSync(dirname(link), { recursive: true })
  symlinkSync(real, link, 'dir')
  const written = join(base, 'links/deeper/x/catalog')
  const resolved = join(base, 'real/x/catalog')
  put(join(written, 'habits/1.0.0.md'), '# Written habits\n')

  put(
    join(resolved, 'notes/1.0.0.json'),
    '{"schema":1,"name":"notes","version":"1.0.0","resources":[{"kind":"skill","path":"skills/notes-check"}]}',
  )

  put(
    join(resolved, 'notes/skills/notes-check/SKILL.md'),
    '---\nname: notes-check\ndescription: Notes fixture.\n---\n\nBody.\n',
  )

  const state = join(real, '.atlas')
  put(join(state, 'atlas.json'), files.manifest)

  if (files.skills) {
    put(join(state, 'atlas.skills.json'), main.skills)
    put(join(state, 'atlas.skills.lock.json'), main.skillLock)
  }

  return {
    base,
    real,
    link,
    written,
    resolved,
    state,
    manifest: join(state, 'atlas.json'),
  }
}

export function runner(cwd: string, env: NodeJS.ProcessEnv = {}) {
  return (...args: string[]) => {
    const result = Bun.spawnSync([process.execPath, cli, ...args], {
      cwd,
      env: childEnvironment({
        PATH: '',
        CODEX_HOME: '',
        COPILOT_HOME: '',
        ...env,
      }),
    })

    return {
      code: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: commandStderr(result.stderr.toString(), args),
    }
  }
}

export const habitsPin = `{
    "personal/habits": {
      "version": "1.0.0",
      "sha256": "524d59da2aa99a51c17ca26a015036652f6f66f316690f123e2fc7b1bf1b7d01"
    }
  }`

export const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex')

// More files written by main (27b74bd), from the generator noted above with
// these additions: a notes pack with two skills, a second written and resolved
// catalog pair under y, and a direct descriptor under x/direct.
//   two: source add personal ./catalog (from x) and team ./catalog (from y);
//        add personal/habits; add team/rules;
//        skill add personal/notes@1.0.0 --name notes-check --host codex;
//        skill add team/tools@1.0.0 --host codex
//   direct: add ./direct/plans/1.0.0.json (from x)
export const main5 = {
  twoManifest: `{
  "schema": 1,
  "sources": {
    "personal": "../x/catalog",
    "team": "../y/catalog"
  },
  "packs": {
    "personal/habits": {
      "version": "1.0.0",
      "sha256": "524d59da2aa99a51c17ca26a015036652f6f66f316690f123e2fc7b1bf1b7d01"
    },
    "team/rules": {
      "version": "1.0.0",
      "sha256": "a73a3dbb8a1a2337886a8cf82b36d99c7477552540e6c5596dd280bbef17da09"
    }
  }
}
`,
  twoSkills: `{
  "schema": 1,
  "skills": {
    "notes-check": {
      "request": "personal/notes@1.0.0",
      "hosts": [
        "codex"
      ],
      "fixedHosts": true,
      "name": "notes-check"
    },
    "tools-check": {
      "request": "team/tools@1.0.0",
      "hosts": [
        "codex"
      ],
      "fixedHosts": true
    }
  }
}
`,
  twoLock: `{
  "schema": 1,
  "skills": {
    "notes-check": {
      "source": "catalog:../x/catalog:notes/skills/notes-check",
      "revision": "1.0.0",
      "sha256": "3084326f9ababd69958e37e13384744a68cb27773402e1bc5bb71e113e797877",
      "cache": "7faa7e504e48db33406304af2f667cca4498b33483fa58b0fb43fc28633283a1",
      "selection": "97c8c02777143ef1dbbbc6ebbfaad30265632802154a5c623077839933c5ac88"
    },
    "tools-check": {
      "source": "catalog:../y/catalog:tools/skills/tools-check",
      "revision": "1.0.0",
      "sha256": "d9b84c50ab8494f757a561ac7d2d047c0e65a13660585c36485e8f97a2775512",
      "cache": "cee2a85e9257f391f9566bb1aa98ac0c67f9d293bb4d53f3584b1b335c38b512",
      "selection": "dce13a928fa206e029e93e54ac3cbb2e77ad1845b3f4a95e4c891cf89d0d5d47"
    }
  }
}
`,
  direct: `{
  "schema": 1,
  "packs": {
    "local-518e08c8dd1a/plans": {
      "version": "1.0.0",
      "sha256": "2b3e5226fa2ffa3109c95b377cea198f35063ca9faec25b46803f8042f2502f8"
    }
  },
  "sources": {
    "local-518e08c8dd1a": "../x/direct"
  }
}
`,
}

export function layout5(manifest: string, skills?: string, lock?: string) {
  const base = directory('atlas-schema5-')
  const real = join(base, 'real/h')
  const link = join(base, 'links/deeper/h')
  mkdirSync(join(real, '.codex'), { recursive: true })
  mkdirSync(dirname(link), { recursive: true })
  symlinkSync(real, link, 'dir')

  put(
    join(base, 'links/deeper/x/catalog/habits/1.0.0.md'),
    '# Written habits\n',
  )

  put(
    join(base, 'real/x/catalog/notes/1.0.0.json'),
    '{"schema":1,"name":"notes","version":"1.0.0","resources":[{"kind":"skill","path":"skills/notes-check"},{"kind":"skill","path":"skills/notes-extra"}]}',
  )

  put(
    join(base, 'real/x/catalog/notes/skills/notes-check/SKILL.md'),
    '---\nname: notes-check\ndescription: Notes fixture.\n---\n\nBody.\n',
  )

  put(
    join(base, 'real/x/catalog/notes/skills/notes-extra/SKILL.md'),
    '---\nname: notes-extra\ndescription: Extra fixture.\n---\n\nBody.\n',
  )

  put(join(base, 'links/deeper/y/catalog/rules/1.0.0.md'), '# Written rules\n')

  put(
    join(base, 'real/y/catalog/tools/1.0.0.json'),
    '{"schema":1,"name":"tools","version":"1.0.0","resources":[{"kind":"skill","path":"skills/tools-check"}]}',
  )

  put(
    join(base, 'real/y/catalog/tools/skills/tools-check/SKILL.md'),
    '---\nname: tools-check\ndescription: Tools fixture.\n---\n\nBody.\n',
  )

  put(
    join(base, 'links/deeper/x/direct/plans/1.0.0.json'),
    '{"schema":1,"name":"plans","version":"1.0.0","resources":[{"kind":"instructions","path":"one.md"}]}',
  )

  put(join(base, 'links/deeper/x/direct/plans/one.md'), '# Plans one\n')
  const state = join(real, '.atlas')
  put(join(state, 'atlas.json'), manifest)

  if (skills) put(join(state, 'atlas.skills.json'), skills)
  if (lock) put(join(state, 'atlas.skills.lock.json'), lock)

  return { base, real, link, state, scope: ['--scope', 'user', '--home', link] }
}

export const read = (path: string) => readFileSync(path, 'utf8')
