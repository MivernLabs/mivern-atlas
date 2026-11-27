---
name: restructure-repository
description: Restructure an existing repository or package into the layout its packs define, by auditing it, agreeing a target tree and moving code in small verified steps.
---

# Restructure a repository

1. Read the layout rules of the selected packs and the stack's conventions. Note anything that ties code to paths: autoloading, package `exports`, path aliases, Packwerk.
2. Audit and report numbers: files over the budget, flat folders with shared prefixes, grab-bag folders, files with several concepts, and imports that reach into another domain's internals.
3. Propose the target tree as an old-path to new-path map, including how each large file splits by responsibility. Get the owner's approval before moving anything.
4. Move one domain per step with `git mv`. Update imports, namespaces and exports. Keep table names in Rails. Run the targeted tests after each step.
5. Keep moves and behavior changes in separate commits.
6. Leave no re-export shims or aliases, unless a published API needs them. In that case, mark them deprecated with a removal version.
7. Finish by checking the budgets again, updating docs that mention moved paths, and reporting the tree before and after.
