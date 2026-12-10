# Design

## Context

`app/welcome.tsx` offers cloud connection beside local vault creation, while `app/page.tsx` uses the passphrase to derive a local key. `lib/vault.ts` retains a wrapped key and tab-scoped wrapping secret for session resume. Existing vaults and session behavior must remain compatible.

## Goals / Non-Goals

Clarify the two credentials, improve entry across screen sizes and reduce inadvertent passphrase exposure. No cryptographic migration, change to session lifetime, or claim of full security audit.

## Decisions

Use existing React, motion and accessible controls. Consider Cult UI segmented navigation and Kokonut UI inline status as interaction references; avoid adding a dependency without license and accessibility review. Show connection state and explain that Google does not replace the vault passphrase. Reset visibility on submission and when the flow changes; preserve password-manager support and never log values. Provide readable errors, responsive stacking and reduced-motion alternatives.

## Risks / Trade-offs

An unclear transition could prevent access to existing vaults. Test create, local unlock, cloud connect and existing recovery flows with fictional data. Roll back UI assets without migrating stored data.
