# Scope, ownership and agent delivery

Projects select applicable architecture, dependency constraints, exact checks and review requirements. Contributors choose personal workflow preferences, available models and selected reusable skills. Project and user declarations are resolved independently. An explicit task model selection takes precedence over personal choice, followed by project defaults. Report review diversity or independence requirements the available setup cannot meet.

Atlas keeps root instruction entrypoints under author control. Generated project guidance occupies a managed section in root `AGENTS.md`. Project rules are authored under `.atlas/rules/`, and user guidance is managed separately in the selected hosts’ global files. A missing Claude entrypoint gets an `@AGENTS.md` bridge on initialization. Skill installs, instructions and agent host settings are separate operations. Skill installation copies resources and records ownership. Runtime activation remains a host behavior to verify in a fresh session.

Review and proof are distinct from orchestration. A role names a responsibility and a handoff. Model routing selects a model for that role. The change, evidence, and unmet requirements form the completed review record.

Workflow packs and MCP operations should reuse the resolver and planner shared by project and user profiles. A tool that explains a selection can be read-only. Installation, executable hooks and host reconfiguration require selection and explicit scope. Keep task context and organization-private material out of public pack artifacts.
