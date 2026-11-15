# Pull Request Guidelines

When creating a pull request, please follow the commit message convention for the pull request title. This convention helps in providing a clear and standardized way to communicate the nature of the changes.

## PR Title Format

The pull request title should follow the format:

```md
<type>(<branch>): <message> [#issue_number]
```

- `<type>`: Type of the change. Use one of the following:

  - `feat`: A new feature or enhancement to existing functionality.
  - `fix`: A bug fix or correction of an issue.
  - `docs`: Documentation updates (e.g., README, comments).
  - `style`: Code style changes (e.g., formatting, indentation).
  - `refactor`: Code refactoring or restructuring without changing functionality.
  - `perf`: Performance improvements.
  - `test`: Adding or modifying tests.
  - `chore`: Routine tasks, maintenance, or tooling changes.

- `<branch>`: Branch where the changes are made, e.g., `feat/history-search`. Follow the [branch naming guidelines](BRANCH_NAMING_GUIDELINES.md).

- `<message>`: A short, clear, and concise description of the changes.

- `[#issue_number]` (optional): If the pull request is related to a GitHub issue, include the issue number.

## Examples

- `feat(feat/history-search): Add clipboard history search [#1]`
- `fix(fix/clipboard-capture): Ignore stale capture results [#123]`
- `docs(docs/readme): Update installation instructions`
- `style(style/formatting): Format code according to style guide`

Please adhere to this naming convention to maintain consistency and clarity.

## Review Details

Describe the user-visible behavior and link the relevant issue. For a release tracking issue, use `Refs #1` until every release acceptance criterion is complete.

Record automated checks and, for runtime changes, the tested distribution, GNOME Shell version, and session type. Include relevant enable/disable, lock/unlock, clipboard, preferences, and accessibility results. Mark checks that could not be run as pending. Use synthetic clipboard text in screenshots and logs.
