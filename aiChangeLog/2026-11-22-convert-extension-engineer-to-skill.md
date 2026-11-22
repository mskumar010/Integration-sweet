# Change Log: 2026-11-22 - Convert Extension Engineer Rule to Skill

## Assumptions
- The user requested converting `extension-engineer` from an always-on rule (`.agents/rules/extension-engineer.md`) into a modular Antigravity skill.
- Target path for the skill is `.agents/skills/extension-engineer/SKILL.md`.
- Converting requires creating `.agents/skills/extension-engineer/SKILL.md` with appropriate skill YAML frontmatter (`name`, `description`) and removing the duplicate `always_on` rule from `.agents/rules/extension-engineer.md`.

## Planned Steps
1. Create `aiChangeLog/2026-11-22-convert-extension-engineer-to-skill.md`.
2. Write `.agents/skills/extension-engineer/SKILL.md` preserving all constraints, objectives, authorities, verification rules, and output contract.
3. Remove `.agents/rules/extension-engineer.md` to avoid redundant prompt injection.
4. Verify directory structure.
