type Environment = Record<string, string | undefined>

// The parent's environment with overrides applied, for a child process.
// Windows reads variable names without regard to case, and a runner can
// spell PATH as Path. A child that receives both spellings can read the
// parent's value, so on Windows this drops each inherited variable that an
// override names in another case.
export function childEnvironment(overrides: Environment): Environment {
  const key = (name: string) =>
    process.platform === 'win32' ? name.toUpperCase() : name

  const home =
    overrides.HOME ??
    overrides.USERPROFILE ??
    process.env.HOME ??
    process.env.USERPROFILE

  const env = {
    HOME: home,
    USERPROFILE: home,
    ...overrides,
  }

  const overridden = new Set(Object.keys(env).map(key))

  const inherited = Object.entries(process.env).filter(
    ([name]) => !overridden.has(key(name)),
  )

  return { ...Object.fromEntries(inherited), ...env }
}

export function githubFixtureEnvironment(
  home: string,
  overrides: Environment = {},
): Environment {
  return childEnvironment({
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: home,
    GH_CONFIG_DIR: home,
    GH_TOKEN: '',
    GITHUB_TOKEN: '',
    PATH: '',
    ...overrides,
  })
}
