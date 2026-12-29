# Nowment

Nowment is a self-hosted, end-to-end encrypted journal for several people.
This page holds the words its docs, issues and tests use with one meaning.

## Language

### The move from Daybook to Nowment

**Old names**:
The `daybook` identifiers that Nowment still accepts during the transition window.
_Avoid_: legacy names, internal names

**Transition window**:
The 90 days after the production deploy of the new names, during which the old names are still accepted.
_Avoid_: grace period, deprecation period

**Data move**:
Copying a stack's database, photos and recordings from storage under the old names into storage under the new names, compared before use and reversible.
_Avoid_: migration (a migration changes the database schema), upgrade
