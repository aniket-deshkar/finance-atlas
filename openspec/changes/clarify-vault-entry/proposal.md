# Proposal

## Why

The welcome screen combines Google connection and a local encryption passphrase without explaining their different roles. The visible passphrase toggle also remains active after an unsuccessful submission. These are usability and shoulder-surfing risks, not evidence of a breach.

## What Changes

- Clarify creation, unlocking, Google connection and recovery without changing encryption or account authorization.
- Improve responsive layout, accessible feedback and passphrase visibility behavior.
- Use restrained interaction ideas from Cult UI and Kokonut UI with existing dependencies; respect reduced motion.

## Capabilities

### New Capabilities
- `vault-entry`: Clear, accessible and privacy-aware workspace entry.

### Modified Capabilities

## Impact

Welcome UI, styles and browser tests. No API, vault format, credentials, data migration or Android changes. Broader workspace redesign remains separate.
