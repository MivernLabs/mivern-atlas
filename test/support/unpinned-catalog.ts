import { join } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import {
  fixture,
  localSkill,
  instructions,
  interruptRemoval,
  selectProjectHosts,
  success,
} from './skills.ts'

export function unpinnedCatalog(interruption?: 'afterWrite' | 'afterRemove') {
  const cwd = fixture()
  const catalog = join(localSkill(cwd), 'catalog')
  mkdirSync(join(catalog, 'notes/skills/notes-check'), { recursive: true })

  writeFileSync(
    join(catalog, 'notes/1.0.0.json'),
    '{"schema":1,"name":"notes","version":"1.0.0","resources":[{"kind":"skill","path":"skills/notes-check"}]}',
  )

  writeFileSync(
    join(catalog, 'notes/skills/notes-check/SKILL.md'),
    instructions.replace('name: review-check', 'name: notes-check'),
  )

  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  const lock = join(cwd, 'atlas.skills.lock.json')
  const older = readFileSync(lock)
  const copy = join(cwd, '.agents/skills/review-check')
  const manifest = JSON.parse(readFileSync(join(cwd, 'atlas.json'), 'utf8'))

  writeFileSync(
    join(cwd, 'atlas.json'),
    JSON.stringify({
      ...manifest,
      sources: { team: './.agents/skills/review-check/catalog' },
    }),
  )

  const selections = join(cwd, 'atlas.skills.json')
  const beforeAdd = readFileSync(selections)
  success(cwd, 'skill', 'add', 'team/notes@1.0.0', '--host', 'codex')
  const withNotes = readFileSync(selections)
  const notesPin = JSON.parse(readFileSync(lock, 'utf8')).skills['notes-check']

  if (interruption) {
    writeFileSync(selections, beforeAdd)
    writeFileSync(lock, older)

    interruptRemoval(cwd, interruption)

    const state = JSON.parse(withNotes.toString())
    delete state.skills['review-check']
    writeFileSync(selections, JSON.stringify(state))
  } else {
    writeFileSync(lock, older)
    selectProjectHosts(cwd, ['claude'])
  }

  return { cwd, copy, notesPin }
}

export const sourceAdvice =
  'This folder may hold the source of the selected skill "notes-check". Leave it in place. Rerun atlas skill add with the same source and hosts to restore its pin, then run atlas sync.'

export function editState(
  cwd: string,
  file: string,
  edit: (state: {
    skills: Record<string, { request: string }>
    sources: Record<string, string>
  }) => void,
) {
  const path = join(cwd, file)
  const state = JSON.parse(readFileSync(path, 'utf8'))
  edit(state)
  writeFileSync(path, JSON.stringify(state))
}
