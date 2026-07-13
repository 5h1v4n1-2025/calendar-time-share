# Contributing to Calendar Time Share

Thank you for helping improve Calendar Time Share.

## Development workflow

1. Fork and clone the repository.
2. Follow the OAuth and local installation instructions in `README.md`.
3. Create a focused branch for the change.
4. Keep the extension's single purpose: turning calendar availability into email-ready text.
5. Test Google authorization, calendar rendering, drag selection, time-zone formatting, and email synchronization.
6. Run the validation commands documented in `README.md`.
7. Open a pull request describing the behavior change and manual test coverage.

## Code guidelines

- Keep the project dependency-free unless a dependency provides substantial value.
- Use Manifest V3-compatible Chrome APIs.
- Request only the minimum permissions necessary.
- Never commit OAuth client secrets, access tokens, refresh tokens, credentials, or private calendar/email content.
- Do not add remote executable code, tracking, advertising, or data transmission without explicit discussion and matching privacy disclosures.
- Preserve daylight-saving correctness by using IANA time zones and `Intl.DateTimeFormat`.
- Keep Gmail and Outlook integration limited to the visible compose editor.

## Issues and feature requests

Include reproduction steps, Chrome version, extension version, and any diagnostic message shown by the extension. Remove personal calendar and email information from screenshots and logs before posting.
