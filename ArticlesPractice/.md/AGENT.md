# AGENTS.md

This project uses Agent Skills for guided development workflows.

## Available Skills

All 24 production-grade skills are in the `./skills/` directory:

- **Define Phase**: interview-me, idea-refine, spec-driven-development
- **Plan Phase**: planning-and-task-breakdown
- **Build Phase**: incremental-implementation, test-driven-development, frontend-ui-engineering, api-and-interface-design, context-engineering, source-driven-development, doubt-driven-development
- **Verify Phase**: browser-testing-with-devtools, debugging-and-error-recovery
- **Review Phase**: code-review-and-quality, code-simplification, security-and-hardening, performance-optimization
- **Ship Phase**: git-workflow-and-versioning, ci-cd-and-automation, deprecation-and-migration, documentation-and-adrs, observability-and-instrumentation, shipping-and-launch

## How to Use

When working on this project, follow the skill workflows:

1. **New feature?** → Use `spec-driven-development` first
2. **Planning?** → Use `planning-and-task-breakdown`
3. **Implementing?** → Use `incremental-implementation` + `test-driven-development`
4. **Testing?** → Use `browser-testing-with-devtools` or `debugging-and-error-recovery`
5. **Code review?** → Use `code-review-and-quality`
6. **Ready to ship?** → Use `shipping-and-launch`

Refer to each skill's SKILL.md file for detailed instructions.