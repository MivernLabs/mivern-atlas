---
name: react-route-slice
description: Add or restructure a React route, page, hook or component in a project organized by artifact type, such as pages, components, hooks and lib.
---

# Give each part of a route one responsibility

Trace the route from the router to its page, the hook that owns its data and the components it renders. Put each responsibility in the directory that owns that artifact type. The page composes the route. A hook owns stateful behavior and the selected query library's lifecycle. Components render props. `lib` holds query documents, clients and pure transformations.

Read [route-slice.md](references/route-slice.md) before adding a route or moving logic between a page, hook and component. It shows one list route end to end and which layers to leave out. Follow the project's existing router, query library and component library.

Reuse the existing directories and do not add feature folders beside them. A hook that only forwards a query call adds no boundary. Keep that call in the hook that orchestrates the page.
